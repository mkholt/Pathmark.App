import { execFile, spawn } from 'node:child_process';
import { closeSync, fsyncSync, openSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  roadIndexMetadata,
  type RoadIndexMetadata,
  type RoadNode,
  type RoadWay,
} from '../../apps/api/src/osm-road-index.ts';
import { isRecentOsmData } from '../../apps/api/src/osm-source.ts';

// Only report errors authored here, not raw Osmium or SQLite messages or OSM records.
class RoadIndexBuildError extends Error {}

function fields(line: string) {
  const [object, ...rest] = line.split(' ');
  return [object, new Map(rest.filter(Boolean).map((f) => [f[0], f.slice(1)]))] as const;
}

function numericId(value: string | undefined, type: string) {
  if (!value || value[0] !== type || !/^[nw][1-9][0-9]*$/.test(value))
    throw new RoadIndexBuildError('Invalid OSM object identifier');
  return BigInt(value.slice(1));
}

function coordinate(value: string | undefined, min: number, max: number) {
  const n = value ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < min || n > max)
    throw new RoadIndexBuildError('Invalid OSM location');
  return n;
}

// OPL escapes Unicode code points as %hex% (not UTF-8 URL escapes).
const decode = (value: string) =>
  value.replace(/%([0-9a-f]{2,6})%/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));

export async function writeRoadIndex(
  path: string,
  info: RoadIndexMetadata,
  lines: AsyncIterable<string> | Iterable<string>,
) {
  const metadata = roadIndexMetadata.parse(info);
  const db = new DatabaseSync(path);
  try {
    // Location lookup is needed only while importing OPL (nodes before ways).
    // Keep it disk-backed and out of the published index. Both files are disposable until publish.
    db.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      PRAGMA temp_store = FILE;
      CREATE TEMP TABLE locations (id INTEGER PRIMARY KEY, lon REAL NOT NULL, lat REAL NOT NULL);
      CREATE TABLE metadata (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
      CREATE TABLE ways (id INTEGER PRIMARY KEY, payload TEXT NOT NULL);
      CREATE VIRTUAL TABLE way_bounds USING rtree(id, min_lon, max_lon, min_lat, max_lat);
      BEGIN;
    `);
    const location = db.prepare('INSERT INTO locations VALUES (?, ?, ?)');
    const locate = db.prepare('SELECT lon, lat FROM locations WHERE id = ?');
    const insertWay = db.prepare('INSERT INTO ways VALUES (?, ?)');
    const bounds = db.prepare('INSERT INTO way_bounds VALUES (?, ?, ?, ?, ?)');
    let ways = 0;
    for await (const line of lines) {
      if (!line) continue;
      const [object, values] = fields(line);
      if (object.startsWith('n')) {
        location.run(
          numericId(object, 'n'),
          coordinate(values.get('x'), -180, 180),
          coordinate(values.get('y'), -90, 90),
        );
        continue;
      }
      const id = numericId(object, 'w');
      const rawTags = values.get('T') || '';
      // Osmium escapes commas and equals signs inside tag keys and values.
      if (!/(?:^|,)highway=[^,]/.test(rawTags)) continue;
      const refs = values.get('N')?.split(',') ?? [];
      if (refs.length < 2) continue;
      const tags: RoadWay['tags'] = rawTags
        .split(',')
        .filter(Boolean)
        .map((tag) => {
          const equal = tag.indexOf('=');
          if (equal < 0) throw new RoadIndexBuildError('Invalid OSM tag');
          return [decode(tag.slice(0, equal)), decode(tag.slice(equal + 1))];
        });
      let left = 180,
        right = -180,
        bottom = 90,
        top = -90;
      const nodes: RoadNode[] = refs.map((ref) => {
        const nodeId = numericId(ref, 'n');
        const row = locate.get(nodeId);
        if (!row) throw new RoadIndexBuildError('Highway way has a missing node');
        const x = Number(row.lon),
          y = Number(row.lat);
        left = Math.min(left, x);
        right = Math.max(right, x);
        bottom = Math.min(bottom, y);
        top = Math.max(top, y);
        return [ref.slice(1), x, y];
      });
      insertWay.run(id, JSON.stringify({ nodes, tags } satisfies RoadWay));
      bounds.run(id, left, right, bottom, top);
      ways++;
    }
    if (!ways) throw new RoadIndexBuildError('No highway ways in snapshot');
    db.prepare('INSERT INTO metadata VALUES (1, ?)').run(JSON.stringify(metadata));
    db.exec('COMMIT; PRAGMA journal_mode = DELETE;');
    if (
      db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
      db.prepare("SELECT rtreecheck('way_bounds') AS result").get()?.result !== 'ok'
    )
      throw new RoadIndexBuildError('Road index integrity check failed');
  } finally {
    db.close();
  }
  // The disposable build uses synchronous=OFF; flush the finished file before the shell renames it.
  const fd = openSync(path, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function osmiumFailure(
  operation: string,
  code: number | string | null | undefined,
  signal?: NodeJS.Signals | null,
) {
  if (code === 'ENOENT') return new RoadIndexBuildError('Osmium is not on PATH.');
  if (signal === 'SIGKILL')
    return new RoadIndexBuildError(
      `Osmium was killed (SIGKILL) while ${operation}. Check the kernel log for an out-of-memory kill.`,
    );
  const status = signal ?? (typeof code === 'number' ? `exit ${code}` : null);
  return new RoadIndexBuildError(
    `Osmium failed while ${operation}${status ? ` (${status})` : ''}.`,
  );
}

const exec = promisify(execFile);
async function fileInfo(path: string, extended = false) {
  const operation = extended ? 'reading the snapshot extent' : 'reading the snapshot header';
  const { stdout } = await exec('osmium', [
    'fileinfo',
    '-F',
    'pbf',
    '-j',
    ...(extended ? ['-e'] : []),
    '--',
    path,
  ]).catch((error: { code?: number | string; signal?: NodeJS.Signals }) => {
    throw osmiumFailure(operation, error.code, error.signal);
  });
  try {
    return JSON.parse(stdout);
  } catch {
    throw new RoadIndexBuildError(`Osmium returned invalid JSON while ${operation}.`);
  }
}

function extentOf(boxes: RoadIndexMetadata['boxes']): RoadIndexMetadata['extent'] {
  const valid = boxes.filter(([w, s, e, n]) => w < e && s < n);
  if (!valid.length) return null;
  const extent: NonNullable<RoadIndexMetadata['extent']> = [180, 84, -180, -80];
  for (const [w, s, e, n] of valid) {
    extent[0] = Math.min(extent[0], Math.max(-180, w));
    extent[1] = Math.min(extent[1], Math.max(-80, s));
    extent[2] = Math.max(extent[2], Math.min(180, e));
    extent[3] = Math.max(extent[3], Math.min(84, n));
  }
  return extent[0] < extent[2] && extent[1] < extent[3] ? extent : null;
}

async function* snapshotLines(snapshot: string) {
  // Stream nodes and ways in file order. tags-filter with references can build a
  // large in-memory node-ID set; use the disk-backed SQLite lookup instead.
  const child = spawn(
    'osmium',
    [
      'cat',
      '--no-progress',
      '-t',
      'node',
      '-t',
      'way',
      '-F',
      'pbf',
      '-f',
      'opl,add_metadata=false',
      '-o',
      '-',
      '--',
      snapshot,
    ],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  );
  const operation = 'streaming snapshot nodes and ways';
  const status = new Promise<RoadIndexBuildError | undefined>((done) => {
    child.once('error', (error: NodeJS.ErrnoException) =>
      done(osmiumFailure(operation, error.code)),
    );
    child.once('close', (code, signal) => {
      done(code === 0 ? undefined : osmiumFailure(operation, code, signal));
    });
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  try {
    yield* lines;
    const failure = await status;
    if (failure) throw failure;
  } finally {
    lines.close();
    child.kill();
    await status;
  }
}

async function build(snapshot: string, target: string) {
  const { header } = await fileInfo(snapshot);
  const timestamp = header.option?.osmosis_replication_timestamp;
  if (!isRecentOsmData(timestamp))
    throw new RoadIndexBuildError(
      'The snapshot data timestamp is missing, more than 48 hours old, or more than 5 minutes ahead. Check the system clock and run a full refresh.',
    );
  const dataAsOf = new Date(timestamp).toISOString();
  const { boxes } = roadIndexMetadata.parse({ dataAsOf, boxes: header.boxes, extent: null });
  // A headerless PBF still gets an editor extent from the unfiltered data, as before.
  const extent = boxes.length
    ? extentOf(boxes)
    : extentOf([(await fileInfo(snapshot, true)).data.bbox]);
  await writeRoadIndex(target, { dataAsOf, boxes, extent }, snapshotLines(snapshot));
}

// This module can also be imported by tests without running the CLI.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const [snapshot, target] = process.argv.slice(2);
  try {
    if (!snapshot || !target) throw new RoadIndexBuildError('Snapshot and target are required');
    await build(resolve(snapshot), resolve(target));
  } catch (error) {
    let detail = 'Check the snapshot metadata and the staging directory permissions.';
    if (error instanceof RoadIndexBuildError) detail = error.message;
    else if (error instanceof Error && 'errcode' in error && typeof error.errcode === 'number') {
      // SQLite extended result codes keep the primary result in the low byte.
      const code = error.errcode & 255;
      if (code === 13) detail = 'The staging filesystem is out of space.';
      else if (code === 8 || code === 14)
        detail =
          'SQLite cannot open or write the staged index. Check the staging directory permissions.';
      else detail = `SQLite error ${error.errcode} while writing or validating the staged index.`;
    } else if (error instanceof Error && 'code' in error) {
      if (error.code === 'ENOSPC') detail = 'The staging filesystem is out of space.';
      if (error.code === 'EACCES' || error.code === 'EPERM')
        detail = 'The service account cannot access the staged index.';
    }
    console.error(`Could not build the regional road index. ${detail}`);
    process.exitCode = 1;
  }
}
