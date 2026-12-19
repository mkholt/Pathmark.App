import type { RoadwayOverlay } from '../../../packages/maps/src/overlay.ts';

// A small, aspect-correct boundary silhouette, not a tile or a coverage snapshot.
// Cache by immutable overlay object; authorization happens before callers reach this function.
const previews = new WeakMap<RoadwayOverlay, string>();
export function areaPreview(overlay: RoadwayOverlay) {
  const cached = previews.get(overlay);
  if (cached) return cached;
  const rings = overlay.boundary.features[0].geometry.coordinates;
  const outer = rings[0];
  const west = Math.min(...outer.map(([x]) => x));
  const east = Math.max(...outer.map(([x]) => x));
  const south = Math.min(...outer.map(([, y]) => y));
  const north = Math.max(...outer.map(([, y]) => y));
  const lonScale = Math.cos((((south + north) / 2) * Math.PI) / 180);
  const width = (east - west) * lonScale;
  const height = north - south;
  const scale = 84 / Math.max(width, height);
  const path = rings
    .map(
      (ring) =>
        'M' +
        ring
          .slice(0, -1)
          .map(
            ([x, y]) =>
              `${Math.round(50 + ((x - west) * lonScale - width / 2) * scale)},${Math.round(50 + (north - y - height / 2) * scale)}`,
          )
          .join('L') +
        'Z',
    )
    .join('');
  previews.set(overlay, path);
  return path;
}
