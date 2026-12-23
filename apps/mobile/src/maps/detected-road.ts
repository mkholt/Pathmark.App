import type { FeatureCollection, LineString } from 'geojson';

type Coordinate = readonly [number, number];
type RoadPieces = FeatureCollection<LineString, { roadName?: string }>;

// A display-only estimate from reviewed geometry, not evidence of traversal.
// Undefined means uncertain; null means the nearby geometry has no saved road name.
export function detectedRoad(pieces: RoadPieces, [lon, lat]: Coordinate, accuracy: number) {
  if (!Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 30) return undefined;
  const scale = Math.cos((lat * Math.PI) / 180) * 111_320;
  const distances = new Map<string | undefined, number>();
  for (const piece of pieces.features) {
    const name = piece.properties.roadName?.trim() || undefined;
    const points = piece.geometry.coordinates;
    let best = distances.get(name) ?? Infinity;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      const x = (a[0] - lon) * scale,
        y = (a[1] - lat) * 111_320;
      const dx = (b[0] - a[0]) * scale,
        dy = (b[1] - a[1]) * 111_320;
      const len = dx * dx + dy * dy;
      const t = len ? Math.min(1, Math.max(0, -(x * dx + y * dy) / len)) : 0;
      best = Math.min(best, Math.hypot(x + t * dx, y + t * dy));
    }
    distances.set(name, best);
  }
  const [nearest, next] = [...distances].sort((a, b) => a[1] - b[1]);
  // Allow a sidewalk-to-centerline offset even when the reported GPS accuracy is high.
  return nearest &&
    nearest[1] <= Math.min(18, Math.max(14, accuracy + 5)) &&
    (!next || next[1] - nearest[1] > Math.max(8, accuracy))
    ? (nearest[0] ?? null)
    : undefined;
}
