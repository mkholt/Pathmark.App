import type { Coordinate } from '@pathmark/maps/boundary';
import type { RouterOutputs } from './client';

export type SnapshotExtent = NonNullable<RouterOutputs['getMapImportExtent']>;

export function inSnapshotExtent(
  [lon, lat]: Coordinate,
  [west, south, east, north]: SnapshotExtent,
) {
  return lon >= west && lon <= east && lat >= south && lat <= north;
}

export function rectangleFromCorners(a: Coordinate, b: Coordinate): Coordinate[] | null {
  const west = Math.min(a[0], b[0]);
  const east = Math.max(a[0], b[0]);
  const south = Math.min(a[1], b[1]);
  const north = Math.max(a[1], b[1]);
  return west === east || south === north
    ? null
    : [
        [west, south],
        [east, south],
        [east, north],
        [west, north],
      ];
}

// Let the editor display a saved area even when the current snapshot does not cover it.
export function areaViewportExtent(
  limit?: SnapshotExtent | null,
  boundary?: Coordinate[],
): SnapshotExtent | null {
  if (!boundary?.length || (limit && boundary.every((p) => inSnapshotExtent(p, limit))))
    return limit ?? null;
  const lons = boundary.map(([lon]) => lon);
  const lats = boundary.map(([, lat]) => lat);
  const west = Math.min(...lons),
    east = Math.max(...lons);
  const south = Math.min(...lats),
    north = Math.max(...lats);
  const pad = Math.max(east - west, north - south, 0.005);
  return [
    Math.max(-180, Math.min(west - pad, limit?.[0] ?? west)),
    Math.max(-90, Math.min(south - pad, limit?.[1] ?? south)),
    Math.min(180, Math.max(east + pad, limit?.[2] ?? east)),
    Math.min(90, Math.max(north + pad, limit?.[3] ?? north)),
  ];
}
