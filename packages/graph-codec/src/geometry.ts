import type { Point } from './types.ts';
export function distance(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
export function length(points: readonly Point[]): number {
  let result = 0;
  for (let i = 1; i < points.length; i++) result += distance(points[i - 1], points[i]);
  return result;
}
export function pointAt(points: readonly Point[], offset: number): Point {
  let remaining = offset;
  for (let i = 1; i < points.length; i++) {
    const n = distance(points[i - 1], points[i]);
    if (remaining <= n) {
      const t = Math.max(0, Math.min(1, remaining / n));
      return [
        points[i - 1][0] + t * (points[i][0] - points[i - 1][0]),
        points[i - 1][1] + t * (points[i][1] - points[i - 1][1]),
      ];
    }
    remaining -= n;
  }
  return points[points.length - 1];
}
export function sliceLine(points: readonly Point[], start: number, end: number): Point[] {
  const result: Point[] = [pointAt(points, start)];
  let offset = 0;
  for (let i = 1; i < points.length; i++) {
    offset += distance(points[i - 1], points[i]);
    if (offset > start && offset < end) result.push(points[i]);
  }
  result.push(pointAt(points, end));
  return result;
}
export function project(
  points: readonly Point[],
  p: Point,
): { offsetM: number; distanceM: number; tangent: Point } {
  let offset = 0,
    best = { offsetM: 0, distanceM: Infinity, tangent: [0, 0] as Point };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      dx = b[0] - a[0],
      dy = b[1] - a[1],
      n = Math.hypot(dx, dy);
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (n * n)));
    const d = distance(p, [a[0] + t * dx, a[1] + t * dy]);
    if (d < best.distanceM)
      best = { offsetM: offset + t * n, distanceM: d, tangent: [dx / n, dy / n] };
    offset += n;
  }
  return best;
}

export function projectCandidates(
  points: readonly Point[],
  p: Point,
): { offsetM: number; distanceM: number; tangent: Point }[] {
  let offset = 0;
  const segments: { offsetM: number; distanceM: number; tangent: Point; t: number }[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      dx = b[0] - a[0],
      dy = b[1] - a[1],
      n = Math.hypot(dx, dy);
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (n * n)));
    segments.push({
      offsetM: offset + t * n,
      distanceM: distance(p, [a[0] + t * dx, a[1] + t * dy]),
      tangent: [dx / n, dy / n],
      t,
    });
    offset += n;
  }
  const projections: { offsetM: number; distanceM: number; tangent: Point }[] = [];
  for (let i = 0; i < segments.length; i++) {
    const q = segments[i];
    // A clamped endpoint is not a local distance minimum if the adjacent segment
    // is closer. Keep interior minima and equal-distance separate road arms.
    if (
      (q.t === 0 && i > 0 && segments[i - 1].distanceM + 1e-8 < q.distanceM) ||
      (q.t === 1 && i + 1 < segments.length && segments[i + 1].distanceM + 1e-8 < q.distanceM)
    )
      continue;
    if (!projections.some((candidate) => Math.abs(candidate.offsetM - q.offsetM) < 1e-6))
      projections.push({ offsetM: q.offsetM, distanceM: q.distanceM, tangent: q.tangent });
  }
  return projections;
}
