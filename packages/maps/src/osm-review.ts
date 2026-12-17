import { metricProjection } from '../../graph-codec/src/projection.ts';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import proj4 from 'proj4';
import { buildGraph, canonicalJson, qaReport } from '../../graph-codec/src/index.ts';
import { sliceLine } from '../../graph-codec/src/geometry.ts';
import type { Point, PhysicalEdge } from '../../graph-codec/src/types.ts';
import { createHash } from 'node:crypto';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
import { clipPhysicalEdges, decodeBoundary } from './boundary-clipping.ts';
import type { ReviewBoundary, BoundaryClippingReport } from './boundary-clipping.ts';

proj4.defs('EPSG:25832', '+proj=utm +zone=32 +ellps=GRS80 +units=m +no_defs');
export function toMetric(p: Point): Point {
  const result = proj4('EPSG:4326', 'EPSG:25832', [...p]);
  return [result[0], result[1]];
}
export function toWgs84(p: Point): Point {
  const result = proj4('EPSG:25832', 'EPSG:4326', [...p]);
  return [result[0], result[1]];
}
interface Road {
  id: string;
  refs: string[];
  tags: Record<string, string>;
}
export interface RoadFeature {
  type: 'Feature';
  id: string;
  properties: {
    osmWayId: string;
    name: string;
    highway: string;
    selected: boolean;
    warning: string | null;
    includedLengthM: number;
    excludedLengthM: number;
  };
  geometry: { type: 'LineString'; coordinates: Point[] };
}
export interface ChunkFeature {
  type: 'Feature';
  id: number;
  properties: {
    chunkId: number;
    edgeId: number;
    osmWayId: string;
    lengthM: number;
    required: boolean;
    terminalAt: string | null;
  };
  geometry: { type: 'LineString'; coordinates: Point[] };
}
export interface ReviewPackage {
  schemaVersion: 1;
  status: 'draft-not-published';
  source: {
    kind: 'osm';
    sha256: string;
    retrievedAt: string;
    url: string;
    license: string;
    attribution: string;
  };
  metricSrid: number;
  targetName: string;
  selectedOsmWayIds: string[];
  contextPolicy: string;
  boundary: ReviewBoundary | null;
  boundarySha256: string | null;
  clipping: BoundaryClippingReport | null;
  boundaryReview: 'pending';
  accessReview: 'pending';
  warnings: string[];
  roads: { type: 'FeatureCollection'; features: RoadFeature[] };
  chunks: { type: 'FeatureCollection'; features: ChunkFeature[] };
  graphFingerprint: string;
  qa: ReturnType<typeof qaReport>;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Malformed OSM object');
  return value as Record<string, unknown>;
}
function list(value: unknown): unknown[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}
function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('OSM identifiers/tags must be strings');
  return value;
}
function tags(value: unknown): Record<string, string> {
  return Object.fromEntries(
    list(value).map((t) => {
      const item = object(t);
      return [text(item.k), text(item.v)];
    }),
  );
}
const walkable = new Set([
  'residential',
  'living_street',
  'service',
  'unclassified',
  'tertiary',
  'secondary',
  'primary',
  'footway',
  'path',
  'pedestrian',
  'steps',
  'track',
]);
export function roadEligible(t: Record<string, string>): boolean {
  // A cycleway is pedestrian matching context only when the source explicitly
  // permits walking. Do not assume jurisdiction-specific bicycle-path access.
  const footPermittedCycleway =
    t.highway === 'cycleway' && ['yes', 'designated', 'permissive'].includes(t.foot ?? '');
  if (
    (!walkable.has(t.highway) && !footPermittedCycleway) ||
    t.area === 'yes' ||
    t.construction ||
    t.proposed
  )
    return false;
  const access = t.foot ?? t.access;
  if (access && ['no', 'private', 'customers', 'permit', 'destination'].includes(access))
    return false;
  return true;
}
function pedestrianDirections(t: Record<string, string>) {
  return {
    forwardAllowed: t['oneway:foot'] !== '-1',
    backwardAllowed: t['oneway:foot'] !== 'yes' && t['oneway:foot'] !== '1',
  };
}
export function roadwayEligible(tags: Record<string, string>): boolean {
  return (
    roadEligible(tags) &&
    new Set([
      'residential',
      'living_street',
      'service',
      'unclassified',
      'tertiary',
      'secondary',
      'primary',
      'track',
    ]).has(tags.highway)
  );
}
export interface RoadSelection {
  requiredWayIds: readonly string[];
  roadwayOnly: true;
}
type OsmReviewFailure = 'source_invalid' | 'source_geometry_budget' | 'no_roadway_in_boundary';

export class OsmReviewError extends Error {
  readonly reason: OsmReviewFailure;

  constructor(reason: OsmReviewFailure, message: string) {
    super(message);
    this.reason = reason;
  }
}

export function createOsmReview(
  xml: string,
  metadata: { url: string; retrievedAt: string },
  targetName = 'Example Road',
  boundaryInput?: unknown,
  selection?: RoadSelection,
  metricSrid = 25832,
) {
  const projection = metricProjection(metricSrid);
  const toMetric = (p: Point): Point => {
    const value = projection.forward([...p]);
    return [value[0], value[1]];
  };
  const toWgs84 = (p: Point): Point => {
    const value = projection.inverse([...p]);
    return [value[0], value[1]];
  };
  if (xml.length > 20_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('Oversized or entity-bearing XML rejected');
  const valid = XMLValidator.validate(xml);
  if (valid !== true) throw new Error('Invalid OSM XML');
  if (!Number.isFinite(Date.parse(metadata.retrievedAt)))
    throw new Error('Retrieval timestamp is required');
  const data = object(
    new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
      parseAttributeValue: false,
      parseTagValue: false,
    }).parse(xml),
  );
  const osm = object(data.osm);
  const nodes = new Map<string, Point>();
  for (const value of list(osm.node)) {
    const node = object(value),
      p: Point = [Number(node.lon), Number(node.lat)];
    if (!p.every(Number.isFinite) || p[0] < -180 || p[0] > 180 || p[1] < -80 || p[1] > 84)
      throw new Error('OSM nodes outside supported world/UTM bounds');
    const id = text(node.id);
    if (nodes.has(id)) throw new Error('Duplicate OSM node identifier');
    nodes.set(id, p);
  }
  const ways: Road[] = list(osm.way)
    .map((value) => {
      const way = object(value);
      return {
        id: text(way.id),
        refs: list(way.nd).map((n) => text(object(n).ref)),
        tags: tags(way.tag),
      };
    })
    .filter((w) => w.tags.highway && w.refs.length >= 2);
  if (new Set(ways.map((w) => w.id)).size !== ways.length)
    throw new Error('Duplicate OSM way identifier');
  const requested = selection ? new Set(selection.requiredWayIds) : null;
  const selected = ways.filter((w) =>
    requested
      ? requested.has(w.id) && roadwayEligible(w.tags)
      : w.tags.highway !== 'cycleway' && w.tags.name === targetName && roadEligible(w.tags),
  );
  if (
    requested &&
    (requested.size !== selection!.requiredWayIds.length || selected.length !== requested.size)
  )
    throw new Error(
      'Explicit roadway selection contains duplicate, missing, inaccessible or non-roadway ways',
    );
  if (!selected.length) throw new Error('No eligible named roads found');
  const selectedNodes = selected.flatMap((w) =>
    w.refs.map((id) => {
      const p = nodes.get(id);
      if (!p) throw new Error('Selected OSM way references a missing node');
      return toMetric(p);
    }),
  );
  const minX = Math.min(...selectedNodes.map((p) => p[0])) - 100,
    maxX = Math.max(...selectedNodes.map((p) => p[0])) + 100;
  const minY = Math.min(...selectedNodes.map((p) => p[1])) - 100,
    maxY = Math.max(...selectedNodes.map((p) => p[1])) + 100;
  const requiredIds = new Set(selected.map((w) => w.id));
  const warnings = [
    'Candidate named-road selection only. Coordinator road/access review and an approved boundary are still required.',
    'Context contains whole walkable ways intersecting the selected-road envelope plus 100 m. Not clipped to a coverage boundary or guaranteed exactly 100 m of context.',
    'M0 API-XML adapter, not the production dated PBF/osmium pipeline. Turn restrictions, overlap/crossing QA and MVT generation are not implemented.',
  ];
  const roads = ways
    .filter((w) => {
      if (!roadEligible(w.tags)) return false;
      const points = w.refs.map((id) => nodes.get(id));
      if (points.some((p) => !p)) {
        warnings.push('Excluded incomplete context way ' + w.id);
        return false;
      }
      if (requiredIds.has(w.id)) return true;
      const projected = points.map((p) => toMetric(p!));
      return (
        Math.min(...projected.map((p) => p[0])) <= maxX &&
        Math.max(...projected.map((p) => p[0])) >= minX &&
        Math.min(...projected.map((p) => p[1])) <= maxY &&
        Math.max(...projected.map((p) => p[1])) >= minY
      );
    })
    .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  // Connectivity only from ordered OSM node identifiers; a crossing coordinate does not create a junction.
  const neighbours = new Map<string, Set<string>>(),
    occurrences = new Map<string, number>();
  for (const way of roads) {
    for (const ref of new Set(way.refs)) occurrences.set(ref, (occurrences.get(ref) ?? 0) + 1);
    for (let i = 1; i < way.refs.length; i++) {
      const a = way.refs[i - 1],
        b = way.refs[i];
      if (a === b) continue;
      if (!neighbours.has(a)) neighbours.set(a, new Set());
      if (!neighbours.has(b)) neighbours.set(b, new Set());
      neighbours.get(a)!.add(b);
      neighbours.get(b)!.add(a);
    }
  }
  const edgeList: PhysicalEdge[] = [];
  for (const way of roads) {
    let first = 0,
      piece = 0;
    for (let i = 1; i < way.refs.length; i++) {
      const ref = way.refs[i];
      if (
        i !== way.refs.length - 1 &&
        (occurrences.get(ref) ?? 0) < 2 &&
        neighbours.get(ref)?.size === 2
      )
        continue;
      const refs = way.refs.slice(first, i + 1);
      first = i;
      const geometry = refs
        .map((id) => toMetric(nodes.get(id)!))
        .filter(
          (p, index, array) =>
            index === 0 ||
            Math.hypot(p[0] - array[index - 1][0], p[1] - array[index - 1][1]) > 0.000001,
        );
      if (geometry.length < 2) continue;
      const endpointKind = (id: string): PhysicalEdge['startKind'] =>
        (neighbours.get(id)?.size ?? 0) > 1
          ? 'junction'
          : requiredIds.has(way.id)
            ? 'dead-end'
            : 'context';
      edgeList.push({
        key: 'osm-way:' + way.id + '/piece:' + String(piece++).padStart(4, '0'),
        from: refs[0],
        to: refs.at(-1)!,
        geometry,
        required: requiredIds.has(way.id),
        ...pedestrianDirections(way.tags),
        startKind: endpointKind(refs[0]),
        endKind: endpointKind(refs.at(-1)!),
      });
    }
  }
  const boundary = boundaryInput === undefined ? null : decodeBoundary(boundaryInput);
  const [outer, ...exclusions] = (boundary?.geometry.coordinates ?? []).map((ring) =>
    ring.slice(0, -1).map(toMetric),
  );
  const clipped = outer ? clipPhysicalEdges(edgeList, outer, exclusions) : null;
  if (clipped && clipped.report.includedCandidateLengthM <= 0)
    throw new OsmReviewError(
      'no_roadway_in_boundary',
      'Boundary contains no selected-road interior; review the polygon.',
    );
  if (clipped) {
    warnings[0] =
      'Boundary clipping applied to named-road candidates. Boundary and road/access approval remain pending; no publication.';
    warnings.push(
      'Only strictly interior named-road spans are required; boundary-coincident spans are context-only and need review. Outside spans remain connected context.',
    );
    if (clipped.report.boundaryCoincidentCandidateLengthM > 0)
      warnings.push(
        'Selected road geometry lies on the boundary: ' +
          clipped.report.boundaryCoincidentCandidateLengthM.toFixed(3) +
          ' m excluded from coverage.',
      );
  }
  const digest = sha256(xml);
  const graph = buildGraph({
    schemaVersion: 1,
    metricSrid,
    source: {
      kind: 'osm',
      timestamp: metadata.retrievedAt,
      sha256: digest,
      license: 'ODbL-1.0',
      attribution: '© OpenStreetMap contributors',
    },
    boundaryReview: 'pending',
    edges: clipped?.edges ?? edgeList,
  });
  const roadFeatures: RoadFeature[] = roads.map((w) => ({
    type: 'Feature',
    id: w.id,
    properties: {
      osmWayId: w.id,
      name: w.tags.name ?? '(unnamed)',
      highway: w.tags.highway,
      selected: requiredIds.has(w.id),
      includedLengthM: graph.edges
        .filter((e) => e.required && e.key.startsWith('osm-way:' + w.id + '/'))
        .reduce((sum, e) => sum + e.lengthM, 0),
      excludedLengthM: requiredIds.has(w.id)
        ? graph.edges
            .filter((e) => !e.required && e.key.startsWith('osm-way:' + w.id + '/'))
            .reduce((sum, e) => sum + e.lengthM, 0)
        : 0,
      warning:
        requiredIds.has(w.id) && w.tags.highway === 'service'
          ? 'Service road: verify public delivery access'
          : null,
    },
    geometry: { type: 'LineString', coordinates: w.refs.map((id) => nodes.get(id)!) },
  }));
  const chunkFeatures: ChunkFeature[] = graph.chunks.map((c) => {
    const edge = graph.edges[c.edgeId - 1];
    return {
      type: 'Feature',
      id: c.id,
      properties: {
        chunkId: c.id,
        edgeId: c.edgeId,
        osmWayId: edge.key.split('/')[0].slice(8),
        lengthM: c.endM - c.startM,
        required: c.required,
        terminalAt: c.terminalAt,
      },
      geometry: {
        type: 'LineString',
        coordinates: sliceLine(edge.geometry, c.startM, c.endM).map(toWgs84),
      },
    };
  });
  const review: ReviewPackage = {
    schemaVersion: 1,
    status: 'draft-not-published',
    source: {
      kind: 'osm',
      sha256: digest,
      retrievedAt: metadata.retrievedAt,
      url: metadata.url,
      license: 'ODbL-1.0',
      attribution: '© OpenStreetMap contributors',
    },
    metricSrid,
    targetName,
    selectedOsmWayIds: selected
      .map((w) => w.id)
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    contextPolicy:
      'Whole walkable ways within the selected-road envelope + 100 m; context never contributes.',
    boundary,
    boundarySha256: boundary ? sha256(canonicalJson(boundary)) : null,
    clipping: clipped?.report ?? null,
    boundaryReview: 'pending',
    accessReview: 'pending',
    warnings,
    roads: { type: 'FeatureCollection', features: roadFeatures },
    chunks: { type: 'FeatureCollection', features: chunkFeatures },
    graphFingerprint: sha256(canonicalJson(graph)),
    qa: qaReport(graph),
  };
  return { review, graph };
}

export function osmRoadwayIds(xml: string): string[] {
  if (
    xml.length > 10_000_000 ||
    /<!DOCTYPE|<!ENTITY/i.test(xml) ||
    XMLValidator.validate(xml) !== true
  )
    throw new OsmReviewError('source_invalid', 'Invalid or oversized OSM source.');
  const data = object(
    new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
      parseAttributeValue: false,
      parseTagValue: false,
    }).parse(xml),
  );
  const osm = object(data.osm),
    ways = list(osm.way);
  if (
    list(osm.node).length > 100000 ||
    ways.length > 5000 ||
    ways.reduce<number>((n, way) => n + list(object(way).nd).length, 0) > 150000
  )
    throw new OsmReviewError('source_geometry_budget', 'OSM source exceeds the geometry budget.');
  return ways
    .map((value) => object(value))
    .filter((way) => roadwayEligible(tags(way.tag)))
    .map((way) => text(way.id));
}
