import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  roadIndexMetadata,
  roadIndexPath,
  roadIndexQuery,
  type RoadWay,
} from './osm-road-index.ts';
import {
  OsmFetchError,
  paddedOsmBounds,
  maxOsmResponseBytes,
  isRecentOsmData,
  type OsmBounds,
  type OsmFetcher,
} from './osm-source.ts';

const maxCandidateWays = 25_000;
export type SnapshotOptions = { path: string; url?: string };

function withIndex<T>(path: string, read: (db: DatabaseSync) => T): T {
  const file = roadIndexPath(path);
  if (!statSync(file, { throwIfNoEntry: false })?.isFile())
    throw new OsmFetchError('snapshot_index_missing');
  // Every request opens a single generation. Refresh only renames closed, journal-free files.
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

function metadata(db: DatabaseSync) {
  const row = db.prepare('SELECT json FROM metadata WHERE id = 1').get();
  return roadIndexMetadata.parse(JSON.parse(String(row?.json)));
}

export function regionalSnapshotExtentReader({ path }: SnapshotOptions) {
  return async () => {
    try {
      return withIndex(path, (db) => metadata(db).extent);
    } catch {
      return null;
    }
  };
}

const escapeXml = (text: string) =>
  text.replace(
    /[&"'<>\t\r\n]/g,
    (char) =>
      ({
        '&': '&amp;',
        '"': '&quot;',
        "'": '&apos;',
        '<': '&lt;',
        '>': '&gt;',
        '\t': '&#x9;',
        '\r': '&#xD;',
        '\n': '&#xA;',
      })[char]!,
  );

function extractXml(db: DatabaseSync, requested: OsmBounds) {
  // Osmium rounds extraction bounds to the same 1e-7 degrees as its stored nodes.
  const [left, bottom, right, top] = paddedOsmBounds(requested).map(
    (value) => (Math.sign(value) * Math.round(Math.abs(value) * 1e7)) / 1e7,
  );
  const nodes = new Map<string, string>();
  const ways = new Map<string, string>();
  const open = '<osm version="0.6">';
  const close = '</osm>';
  let bytes = open.length + close.length;
  let candidates = 0;
  const count = (xml: string) => {
    bytes += Buffer.byteLength(xml);
    if (bytes > maxOsmResponseBytes) throw new OsmFetchError('source_response_too_large');
    return xml;
  };
  for (const { id, payload } of db
    .prepare(roadIndexQuery)
    .iterate(right, left, top, bottom, maxCandidateWays + 1)) {
    if (++candidates > maxCandidateWays) throw new OsmFetchError('source_response_too_large');
    const way = JSON.parse(String(payload)) as RoadWay;
    // The R-tree uses bounding boxes with outward rounding. Keep the same node test as
    // complete_ways, including boundary nodes, and retain every reference of each match.
    if (!way.nodes.some(([, x, y]) => left <= x && x <= right && bottom <= y && y <= top)) continue;
    let refs = '';
    for (const [ref, lon, lat] of way.nodes) {
      if (!nodes.has(ref)) nodes.set(ref, count(`<node id="${ref}" lon="${lon}" lat="${lat}"/>`));
      refs += `<nd ref="${ref}"/>`;
    }
    const tags = way.tags
      .map(([k, v]) => `<tag k="${escapeXml(k)}" v="${escapeXml(v)}"/>`)
      .join('');
    ways.set(String(id), count(`<way id="${id}">${refs}${tags}</way>`));
  }
  // Keep the original OSM ID order without forcing SQLite to sort all candidate payloads.
  const ordered = (items: Map<string, string>) =>
    [...items.keys()]
      .sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))
      .map((id) => items.get(id))
      .join('');
  return open + ordered(nodes) + ordered(ways) + close;
}

export function regionalSnapshotFetcher(
  { path, url }: SnapshotOptions,
  now = Date.now,
): OsmFetcher {
  if (!isAbsolute(path)) throw new Error('Configure an absolute regional snapshot path.');
  const source = url ? URL.parse(url) : null;
  if (
    url &&
    (!source ||
      source.protocol !== 'https:' ||
      source.username ||
      source.password ||
      /[?#]/.test(url) ||
      url.trim() !== url)
  )
    throw new Error(
      'Configure a public HTTPS regional snapshot URL without credentials, a query or a fragment.',
    );
  return async (requested) => {
    try {
      return withIndex(path, (db) => {
        const { dataAsOf, boxes } = metadata(db);
        const [west, south, east, north] = requested;
        if (
          boxes.length &&
          !boxes.some(([w, s, e, n]) => w <= west && s <= south && e >= east && n >= north)
        )
          throw new OsmFetchError('snapshot_outside_coverage');
        const retrievedAt = now();
        if (!isRecentOsmData(dataAsOf, retrievedAt)) throw new OsmFetchError('snapshot_stale');
        return {
          xml: extractXml(db, requested),
          url: source?.href ?? 'local-osm-snapshot',
          retrievedAt: new Date(retrievedAt).toISOString(),
          dataAsOf,
        };
      });
    } catch (error) {
      if (error instanceof OsmFetchError) throw error;
      // Query errors may include local paths; report only an operator-facing reason code.
      throw new OsmFetchError('snapshot_index_failed');
    }
  };
}
