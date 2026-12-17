export type Coordinate = [number, number];
// Bounds the work of checking ring intersections and clipping every road against the boundary.
// Keep the previous worst-case budget (nine rings of 64 vertices) without limiting ring count.
export const MAX_BOUNDARY_VERTICES = 576;
export const BOUNDARY_BUDGET_MESSAGE =
  'This boundary has too many vertices. Simplify the outer boundary or an exclusion.';
export function boundaryVertexCount(rings: readonly (readonly Coordinate[])[]) {
  return rings.reduce((total, ring) => total + ring.length, 0);
}
function cross(a: Coordinate, b: Coordinate, c: Coordinate) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}
function on(a: Coordinate, b: Coordinate, p: Coordinate) {
  return (
    Math.abs(cross(a, b, p)) < 1e-14 &&
    p[0] >= Math.min(a[0], b[0]) - 1e-12 &&
    p[0] <= Math.max(a[0], b[0]) + 1e-12 &&
    p[1] >= Math.min(a[1], b[1]) - 1e-12 &&
    p[1] <= Math.max(a[1], b[1]) + 1e-12
  );
}
function intersects(a: Coordinate, b: Coordinate, c: Coordinate, d: Coordinate) {
  const x = cross(a, b, c),
    y = cross(a, b, d),
    z = cross(c, d, a),
    w = cross(c, d, b);
  return (x * y < 0 && z * w < 0) || on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b);
}
export function boundaryError(vertices: readonly Coordinate[]): string | null {
  if (vertices.length > 200) return 'Boundary limit is 200 vertices for this spike.';
  return ringError(vertices);
}
function ringError(vertices: readonly Coordinate[]): string | null {
  if (vertices.length < 3) return 'Add at least three vertices.';
  if (
    vertices.some(
      (p) => !p.every(Number.isFinite) || p[0] < -180 || p[0] > 180 || p[1] < -80 || p[1] > 84,
    )
  )
    return 'Boundary coordinates must be within supported world/UTM bounds.';
  if (new Set(vertices.map((p) => p.join(','))).size !== vertices.length)
    return 'Duplicate vertices are not allowed.';
  const area = vertices.reduce((n, a, i) => {
    const b = vertices[(i + 1) % vertices.length];
    return n + a[0] * b[1] - b[0] * a[1];
  }, 0);
  if (Math.abs(area) < 1e-10) return 'Boundary is empty or collinear.';
  for (let i = 0; i < vertices.length; i++)
    for (let j = i + 1; j < vertices.length; j++) {
      if (j === i + 1 || (i === 0 && j === vertices.length - 1)) continue;
      if (
        intersects(
          vertices[i],
          vertices[(i + 1) % vertices.length],
          vertices[j],
          vertices[(j + 1) % vertices.length],
        )
      )
        return 'Boundary intersects or touches itself.';
    }
  return null;
}
function strictlyInside(point: Coordinate, ring: readonly Coordinate[]) {
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i],
      b = ring[(i + 1) % ring.length];
    if (on(a, b, point)) return false;
    if (
      a[1] > point[1] !== b[1] > point[1] &&
      point[0] < a[0] + ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1])
    )
      inside = !inside;
  }
  return inside;
}
function ringsTouch(a: readonly Coordinate[], b: readonly Coordinate[]) {
  return a.some((p, i) =>
    b.some((q, j) => intersects(p, a[(i + 1) % a.length], q, b[(j + 1) % b.length])),
  );
}
// Editing uses open rings: the first ring is the outer boundary, the rest are exclusions.
export function areaBoundaryError(rings: readonly Coordinate[][]): string | null {
  if (!rings.length) return 'Draw the outer boundary first.';
  if (boundaryVertexCount(rings) > MAX_BOUNDARY_VERTICES) return BOUNDARY_BUDGET_MESSAGE;
  for (const [i, ring] of rings.entries()) {
    const label = i === 0 ? 'Outer boundary' : `Exclusion ${i}`;
    const issue = ringError(ring);
    if (issue) return `${label}: ${issue}`;
  }
  const [outer, ...exclusions] = rings;
  for (const [i, ring] of exclusions.entries()) {
    if (!strictlyInside(ring[0], outer) || ringsTouch(ring, outer))
      return `Exclusion ${i + 1} must be fully inside the outer boundary without touching it.`;
    for (const other of exclusions.slice(0, i)) {
      if (
        ringsTouch(ring, other) ||
        strictlyInside(ring[0], other) ||
        strictlyInside(other[0], ring)
      )
        return `Exclusion ${i + 1} cannot overlap, touch or contain another exclusion.`;
    }
  }
  return null;
}
export function boundaryFeature(
  vertices: readonly Coordinate[],
  exclusions: readonly Coordinate[][] = [],
) {
  return {
    type: 'Feature' as const,
    properties: { reviewStatus: 'draft' as const },
    geometry: {
      type: 'Polygon' as const,
      coordinates: [vertices, ...exclusions].map((ring) => [...ring, ring[0]]),
    },
  };
}
export function decodePolygon(coordinates: unknown): Coordinate[][] {
  if (!Array.isArray(coordinates) || !coordinates.length)
    throw new Error('Use an outer ring followed by any exclusion rings.');
  if (coordinates.length > Math.floor(MAX_BOUNDARY_VERTICES / 3))
    throw new Error(BOUNDARY_BUDGET_MESSAGE);
  let vertices = 0;
  const rings = coordinates.map((ring: unknown) => {
    if (!Array.isArray(ring) || ring.length < 4)
      throw new Error('Use closed rings with at least three longitude/latitude pairs.');
    vertices += ring.length - 1;
    if (vertices > MAX_BOUNDARY_VERTICES) throw new Error(BOUNDARY_BUDGET_MESSAGE);
    if (ring.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)))
      throw new Error('Use longitude/latitude pairs for each vertex.');
    const first = ring[0],
      last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1])
      throw new Error('Close each ring by repeating its first point.');
    return ring.slice(0, -1).map((p): Coordinate => [p[0], p[1]]);
  });
  const issue = areaBoundaryError(rings);
  if (issue) throw new Error(issue);
  return rings;
}
// Rewind for GeoJSON renderers without modifying the editor rings.
export function orientedBoundaryFeature(outer: Coordinate[], exclusions: Coordinate[][]) {
  const oriented = (ring: Coordinate[], ccw: boolean) => {
    const twiceArea = ring.reduce(
      (sum, point, i) => sum + cross(ring[0], point, ring[(i + 1) % ring.length]),
      0,
    );
    return twiceArea > 0 === ccw ? ring : [...ring].reverse();
  };
  return boundaryFeature(
    oriented(outer, true),
    exclusions.map((ring) => oriented(ring, false)),
  );
}
export function boundaryPreview(rings: Coordinate[][], active: number, valid: boolean) {
  return {
    boundary: {
      type: 'FeatureCollection' as const,
      features: valid ? [orientedBoundaryFeature(rings[0], rings.slice(1))] : [],
    },
    outlines: {
      type: 'FeatureCollection' as const,
      features: rings.flatMap((ring, i) =>
        ring.length < 2
          ? []
          : [
              {
                type: 'Feature' as const,
                properties: { excluded: i > 0 },
                geometry: {
                  type: 'LineString' as const,
                  coordinates: ring.length === 2 ? ring : [...ring, ring[0]],
                },
              },
            ],
      ),
    },
    points: {
      type: 'FeatureCollection' as const,
      features: (rings[active] ?? []).map((p) => ({
        type: 'Feature' as const,
        properties: {},
        geometry: { type: 'Point' as const, coordinates: p },
      })),
    },
  };
}
