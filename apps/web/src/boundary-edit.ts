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
