import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { isMetricSrid, metricProjection } from '../../packages/graph-codec/src/projection.ts';
import type { Fix } from '../../packages/matcher/src/index.ts';
import type { GraphPackage } from '../../packages/graph-codec/src/types.ts';
import { canonicalJson } from '../../packages/graph-codec/src/index.ts';
import { sha256 } from '../artifact.ts';
const list = (value: unknown): unknown[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid GPX structure');
  return value as Record<string, unknown>;
}
export function prepareAdultGpx(xml: string, graph: GraphPackage, assumedAccuracyM: number) {
  if (
    xml.length > 10_000_000 ||
    /<!DOCTYPE|<!ENTITY/i.test(xml) ||
    XMLValidator.validate(xml) !== true
  )
    throw new Error('Invalid or oversized GPX XML');
  if (!isMetricSrid(graph.metricSrid) || graph.source.kind !== 'osm')
    throw new Error('Adult field GPX requires the reviewed metric OSM graph');
  if (!Number.isFinite(assumedAccuracyM) || assumedAccuracyM < 1 || assumedAccuracyM > 20)
    throw new Error(
      'Specify an assumed horizontal accuracy between 1 and 20 m; GPX does not establish measured accuracy',
    );
  const projection = metricProjection(graph.metricSrid);
  const parsed = object(
    new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
      parseAttributeValue: false,
      parseTagValue: false,
      removeNSPrefix: true,
    }).parse(xml),
  );
  const gpx = object(parsed.gpx);
  const segments: Fix[][] = [];
  let count = 0;
  for (const track of list(gpx.trk))
    for (const segment of list(object(track).trkseg)) {
      const fixes: Fix[] = [];
      let last = -Infinity;
      for (const point of list(object(segment).trkpt)) {
        if (++count > 100000) throw new Error('GPX contains too many points');
        const p = object(point);
        if (typeof p.lat !== 'string' || typeof p.lon !== 'string' || typeof p.time !== 'string')
          throw new Error('GPX points need coordinates and UTC/offset timestamps');
        const latitude = Number(p.lat),
          longitude = Number(p.lon);
        const timestampMs = /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(p.time)
          ? Date.parse(p.time)
          : NaN;
        if (
          !Number.isFinite(latitude) ||
          !Number.isFinite(longitude) ||
          latitude < -80 ||
          latitude > 84 ||
          longitude < -180 ||
          longitude > 180 ||
          !Number.isFinite(timestampMs) ||
          timestampMs <= last
        )
          throw new Error(
            'GPX coordinates are outside supported bounds or timestamps are not increasing',
          );
        last = timestampMs;
        const [x, y] = projection.forward([longitude, latitude]);
        fixes.push({ x, y, timestampMs, accuracyM: assumedAccuracyM, mocked: false });
      }
      if (fixes.length) segments.push(fixes);
    }
  if (!segments.length) throw new Error('GPX has no timestamped track segments');
  return {
    schemaVersion: 1,
    kind: 'consented-adult-gpx-reference',
    graphFingerprint: sha256(canonicalJson(graph)),
    accuracyMethod: 'operator-specified-assumption-not-measured',
    assumedAccuracyM,
    groundTruth: 'not-established-review-actual-route-independently',
    segments,
  };
}
