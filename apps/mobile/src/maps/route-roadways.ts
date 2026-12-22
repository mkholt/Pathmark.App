import type { RoadwayOverlay } from '@pathmark/maps';
import type { CachedArea } from '../participant-store.ts';

export type RouteSelection = { revision: string; index: number };

export function selectedMapRoute(plan: CachedArea['routePlan'], selection?: RouteSelection) {
  return selection && plan?.revision === selection.revision
    ? plan.routes[selection.index]
    : undefined;
}

// This is a view of reviewed geometry, never a new graph or matcher input.
export function routeRoadways(overlay: RoadwayOverlay, ids: readonly number[]) {
  const wanted = new Set(ids);
  const features = overlay.pieces.features.filter(({ properties }) =>
    wanted.has(properties.chunkId),
  );
  if (!features.length || features.length !== ids.length) return null;
  let west = Infinity,
    east = -Infinity,
    south = Infinity,
    north = -Infinity;
  for (const { geometry } of features) {
    for (const [lon, lat] of geometry.coordinates) {
      west = Math.min(west, lon);
      east = Math.max(east, lon);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
  }
  // A single short or axis-aligned section still needs a usable camera extent.
  const padX = Math.max(0, (0.0005 - (east - west)) / 2);
  const padY = Math.max(0, (0.0005 - (north - south)) / 2);
  const bounds: RoadwayOverlay['bounds'] = [west - padX, south - padY, east + padX, north + padY];
  return {
    pieces: { ...overlay.pieces, features },
    bounds,
    requiredLengthM: features.reduce((total, { properties }) => total + properties.lengthM, 0),
    requiredChunkCount: features.length,
  };
}

export function roadwayLength(pieces: RoadwayOverlay['pieces'], ids: readonly number[]) {
  const selected = new Set(ids);
  return pieces.features.reduce(
    (total, { properties }) => total + (selected.has(properties.chunkId) ? properties.lengthM : 0),
    0,
  );
}
