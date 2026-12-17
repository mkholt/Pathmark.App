import { boundaryFeature, decodePolygon, orientedBoundaryFeature } from './boundary.ts';
import type { Coordinate } from './boundary.ts';
import { distance, length, pointAt, sliceLine } from '../../graph-codec/src/geometry.ts';
import type { Point, PhysicalEdge } from '../../graph-codec/src/types.ts';

export interface ReviewBoundary {
  type: 'Feature';
  properties: { reviewStatus: 'draft' };
  geometry: { type: 'Polygon'; coordinates: Coordinate[][] };
}
export function decodeBoundary(value: unknown): ReviewBoundary {
  if (!value || typeof value !== 'object') throw new Error('Boundary must be a GeoJSON Feature');
  const feature = value as Partial<ReviewBoundary>;
  if (feature.type !== 'Feature' || feature.geometry?.type !== 'Polygon')
    throw new Error('Boundary must be a GeoJSON Polygon Feature');
  const [outer, ...exclusions] = decodePolygon(feature.geometry.coordinates);
  // Keep legacy single-ring hashes stable. New hole polygons use GeoJSON winding in saved overlays.
  return exclusions.length ? orientedBoundaryFeature(outer, exclusions) : boundaryFeature(outer);
}

export type PolygonPosition = 'inside' | 'outside' | 'boundary';
// Numerical tolerance is for intersection arithmetic only, not a GPS or coverage buffer.
const EPS_M = 0.0000001;
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const subtract = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
export function polygonPosition(point: Point, polygon: readonly Point[]): PolygonPosition {
  let inside = false;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i],
      b = polygon[(i + 1) % polygon.length],
      ab = subtract(b, a),
      ap = subtract(point, a);
    const size = Math.hypot(ab[0], ab[1]);
    if (size === 0) throw new Error('Zero-length polygon side');
    if (
      Math.abs(cross(ab, ap)) / size <= EPS_M &&
      point[0] >= Math.min(a[0], b[0]) - EPS_M &&
      point[0] <= Math.max(a[0], b[0]) + EPS_M &&
      point[1] >= Math.min(a[1], b[1]) - EPS_M &&
      point[1] <= Math.max(a[1], b[1]) + EPS_M
    )
      return 'boundary';
    if (
      a[1] > point[1] !== b[1] > point[1] &&
      point[0] < a[0] + ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1])
    )
      inside = !inside;
  }
  return inside ? 'inside' : 'outside';
}
function areaPosition(
  point: Point,
  outerRing: readonly Point[],
  exclusions: readonly (readonly Point[])[],
): PolygonPosition {
  const outer = polygonPosition(point, outerRing);
  if (outer !== 'inside') return outer;
  for (const ring of exclusions) {
    const position = polygonPosition(point, ring);
    if (position === 'boundary') return 'boundary';
    if (position === 'inside') return 'outside';
  }
  return 'inside';
}
export interface ClippedSpan {
  startM: number;
  endM: number;
  position: PolygonPosition;
}
export function splitLineAtBoundary(
  geometry: readonly Point[],
  polygon: readonly Point[],
  exclusions: readonly (readonly Point[])[] = [],
): ClippedSpan[] {
  const rings = [polygon, ...exclusions];
  if (
    geometry.length < 2 ||
    geometry.some((p) => !p.every(Number.isFinite)) ||
    rings.some((ring) => ring.length < 3 || ring.some((p) => !p.every(Number.isFinite)))
  )
    throw new Error('Finite metric line and polygon coordinates are required');
  const total = length(geometry),
    cuts = [0, total];
  let offset = 0;
  for (let i = 1; i < geometry.length; i++) {
    const a = geometry[i - 1],
      b = geometry[i],
      r = subtract(b, a),
      segmentLength = distance(a, b);
    if (segmentLength <= EPS_M)
      throw new Error('Remove zero-length primitive road segments before clipping');
    for (const ring of rings) {
      for (let j = 0; j < ring.length; j++) {
        const c = ring[j],
          d = ring[(j + 1) % ring.length],
          s = subtract(d, c),
          q = subtract(c, a);
        const sideLength = distance(c, d);
        if (sideLength <= EPS_M) throw new Error('Remove zero-length ring sides');
        const denominator = cross(r, s);
        if (Math.abs(denominator) > 1e-12 * segmentLength * sideLength) {
          const t = cross(q, s) / denominator,
            u = cross(q, r) / denominator;
          if (
            t >= -EPS_M / segmentLength &&
            t <= 1 + EPS_M / segmentLength &&
            u >= -EPS_M / sideLength &&
            u <= 1 + EPS_M / sideLength
          )
            cuts.push(offset + Math.min(1, Math.max(0, t)) * segmentLength);
        } else if (Math.abs(cross(q, r)) / segmentLength <= EPS_M) {
          // Collinear boundary overlap: keep positive spans, but do not count them as interior.
          const project = (p: Point) =>
            ((p[0] - a[0]) * r[0] + (p[1] - a[1]) * r[1]) / (segmentLength * segmentLength);
          const t1 = project(c),
            t2 = project(d),
            lo = Math.max(0, Math.min(t1, t2)),
            hi = Math.min(1, Math.max(t1, t2));
          if (hi >= lo) {
            cuts.push(offset + lo * segmentLength);
            cuts.push(offset + hi * segmentLength);
          }
        }
      }
    }
    offset += segmentLength;
  }
  cuts.sort((a, b) => a - b);
  const unique = cuts.filter((value, index) => index === 0 || value - cuts[index - 1] > EPS_M);
  // Preserve exact physical endpoints when a floating intersection falls within tolerance.
  unique[0] = 0;
  unique[unique.length - 1] = total;
  const spans: ClippedSpan[] = [];
  for (let i = 1; i < unique.length; i++) {
    const startM = unique[i - 1],
      endM = unique[i];
    if (endM <= startM) continue;
    spans.push({
      startM,
      endM,
      position: areaPosition(pointAt(geometry, (startM + endM) / 2), polygon, exclusions),
    });
  }
  if (Math.abs(spans.reduce((n, span) => n + span.endM - span.startM, 0) - total) > 0.000001)
    throw new Error('Boundary intervals do not conserve the source edge length');
  return spans;
}
export interface BoundaryClippingReport {
  policy: 'named-roads-strict-interior-v1';
  originalCandidateLengthM: number;
  includedCandidateLengthM: number;
  excludedCandidateLengthM: number;
  boundaryCoincidentCandidateLengthM: number;
  crossingNodeCount: number;
  lengthConservationErrorM: number;
  excludedOsmWayIds: string[];
  partlyIncludedOsmWayIds: string[];
}
export function clipPhysicalEdges(
  edges: readonly PhysicalEdge[],
  polygon: readonly Point[],
  exclusions: readonly (readonly Point[])[] = [],
) {
  const clipped: PhysicalEdge[] = [];
  let originalCandidateLengthM = 0,
    includedCandidateLengthM = 0,
    excludedCandidateLengthM = 0,
    boundaryCoincidentCandidateLengthM = 0,
    crossingNodeCount = 0;
  const totals = new Map<string, { inside: number; outside: number }>();
  for (const edge of edges) {
    const spans = splitLineAtBoundary(edge.geometry, polygon, exclusions),
      total = length(edge.geometry);
    const wayId = edge.key.split('/')[0].slice('osm-way:'.length);
    if (edge.required) originalCandidateLengthM += total;
    // Cut nodes are scoped to the physical edge. Coincident coordinates on disconnected roads never connect.
    const node = (index: number) =>
      index === 0
        ? edge.from
        : index === spans.length
          ? edge.to
          : 'clip:' + edge.key + '/cut:' + index;
    crossingNodeCount += Math.max(0, spans.length - 1);
    for (let i = 0; i < spans.length; i++) {
      const span = spans[i],
        spanLength = span.endM - span.startM,
        required = edge.required && span.position === 'inside';
      if (edge.required) {
        if (!totals.has(wayId)) totals.set(wayId, { inside: 0, outside: 0 });
        if (required) {
          includedCandidateLengthM += spanLength;
          totals.get(wayId)!.inside += spanLength;
        } else {
          excludedCandidateLengthM += spanLength;
          totals.get(wayId)!.outside += spanLength;
        }
        if (span.position === 'boundary') boundaryCoincidentCandidateLengthM += spanLength;
      }
      const geometry = sliceLine(edge.geometry, span.startM, span.endM);
      const measured = length(geometry);
      if (Math.abs(measured - spanLength) > 0.000001)
        throw new Error('Clipped geometry length disagrees with edge offsets');
      clipped.push({
        ...edge,
        key: edge.key + '/clip:' + String(i).padStart(4, '0'),
        from: node(i),
        to: node(i + 1),
        geometry,
        required,
        startKind:
          i === 0 && areaPosition(edge.geometry[0], polygon, exclusions) !== 'boundary'
            ? edge.startKind
            : 'boundary',
        endKind:
          i === spans.length - 1 &&
          areaPosition(edge.geometry[edge.geometry.length - 1], polygon, exclusions) !== 'boundary'
            ? edge.endKind
            : 'boundary',
      });
    }
  }
  const lengthConservationErrorM = Math.abs(
    originalCandidateLengthM - includedCandidateLengthM - excludedCandidateLengthM,
  );
  if (lengthConservationErrorM > 0.01)
    throw new Error('Included/excluded candidate lengths do not conserve the source within 1 cm');
  const sorted = (ids: string[]) => ids.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const report: BoundaryClippingReport = {
    policy: 'named-roads-strict-interior-v1',
    originalCandidateLengthM,
    includedCandidateLengthM,
    excludedCandidateLengthM,
    boundaryCoincidentCandidateLengthM,
    crossingNodeCount,
    lengthConservationErrorM,
    excludedOsmWayIds: sorted([...totals].filter(([, t]) => t.inside === 0).map(([id]) => id)),
    partlyIncludedOsmWayIds: sorted(
      [...totals].filter(([, t]) => t.inside > 0 && t.outside > 0).map(([id]) => id),
    ),
  };
  return { edges: clipped, report };
}
