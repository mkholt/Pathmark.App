import { project } from '../../../../packages/graph-codec/src/geometry.ts';
import type { Point } from '../../../../packages/graph-codec/src/types.ts';
import type { RoadwayOverlay } from '../../../../packages/maps/src/overlay.ts';
export const ROADWAY_PIECES_LAYER_ID = 'pathmark-road-pieces';
const hitRadius = 36;

type Position = [number, number];
function isPosition(value: unknown): value is Position {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
}

/** Query the visible reviewed lines only, not the basemap, context, or selection highlight. */
export async function queryPressedRoadPiece(
  query: (bounds: [Position, Position], options: { layers: string[] }) => Promise<unknown>,
  point: unknown,
  lngLat: unknown,
  overlay: RoadwayOverlay,
): Promise<number | null> {
  if (!isPosition(point)) return null;
  const [x, y] = point;
  const features = await query(
    [
      [x - hitRadius, y - hitRadius],
      [x + hitRadius, y + hitRadius],
    ],
    { layers: [ROADWAY_PIECES_LAYER_ID] },
  );
  return pressedRoadPieceId(features, overlay, isPosition(lngLat) ? lngLat : undefined);
}

function chunkId(value: unknown): number | null {
  const id =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^[1-9]\d*$/.test(value)
        ? Number(value)
        : NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
/** Android's native bridge returns string IDs; selection remains graph-wide numeric IDs. */
export function pressedRoadPieceId(
  features: unknown,
  overlay: RoadwayOverlay,
  tap?: readonly number[],
): number | null {
  if (!Array.isArray(features)) return null;
  const known = new Set(overlay.pieces.features.map((piece) => piece.properties.chunkId));
  const hits: number[] = [];
  for (const value of features) {
    if (!value || typeof value !== 'object') continue;
    const feature = value as { id?: unknown; properties?: { chunkId?: unknown } | null };
    const id = chunkId(feature.id),
      propertyId = chunkId(feature.properties?.chunkId);
    if (feature.id !== undefined && feature.id !== null && id === null) continue;
    if (id !== null && propertyId !== null && id !== propertyId) continue;
    const selected = id ?? propertyId;
    if (selected !== null && known.has(selected) && !hits.includes(selected)) hits.push(selected);
  }
  if (
    !tap ||
    tap.length !== 2 ||
    !tap.every(Number.isFinite) ||
    tap[0] < -180 ||
    tap[0] > 180 ||
    tap[1] < -90 ||
    tap[1] > 90
  )
    return hits[0] ?? null;
  const lonScale = Math.cos((tap[1] * Math.PI) / 180) * 111320;
  const metric = (p: readonly number[]): Point => [
    (p[0] - tap[0]) * lonScale,
    (p[1] - tap[1]) * 111320,
  ];
  // Local metric distances rank only the native hitbox results; never fabricate off-road hits.
  const ranked = hits
    .map((id) => {
      const piece = overlay.pieces.features.find((feature) => feature.properties.chunkId === id)!;
      return { id, distanceM: project(piece.geometry.coordinates.map(metric), [0, 0]).distanceM };
    })
    .sort((a, b) => a.distanceM - b.distanceM || a.id - b.id);
  return ranked[0]?.id ?? null;
}
