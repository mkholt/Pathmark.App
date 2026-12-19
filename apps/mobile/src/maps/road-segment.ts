import type { RoadwayOverlay } from '../../../../packages/maps/src/overlay.ts';

type Piece = RoadwayOverlay['pieces']['features'][number]['properties'];
export function roadSegment(pieces: readonly Piece[], tappedId: number) {
  const hit = pieces.find((piece) => piece.chunkId === tappedId);
  if (!hit) return null;
  // Graph edges already split OSM ways at junctions and review boundaries. Never merge by name
  // or OSM way ID: those can extend into a different road segment or beyond the reviewed area.
  const segment = pieces.filter((piece) => piece.edgeId === hit.edgeId);
  return {
    edgeId: hit.edgeId,
    name: hit.roadName || segment.find((piece) => piece.roadName)?.roadName || 'Unnamed road',
    pieces: segment,
    lengthM: segment.reduce((sum, piece) => sum + piece.lengthM, 0),
  };
}

export function segmentCoverage(
  pieces: readonly Piece[],
  confirmed: readonly number[],
  shared: readonly number[],
) {
  const localIds = new Set(confirmed);
  const sharedIds = new Set(shared);
  let local = 0,
    other = 0;
  for (const piece of pieces) {
    if (localIds.has(piece.chunkId)) local++;
    else if (sharedIds.has(piece.chunkId)) other++;
  }
  if (local === pieces.length) return 'Covered on this walk';
  if (other === pieces.length) return 'Covered in shared coverage';
  if (local + other === pieces.length) return 'Covered on this walk and in shared coverage';
  if (local || other) return 'Partly covered';
  return 'Not yet covered';
}

export function formatRoadDistance(meters: number) {
  if (meters <= 0) return '0 m';
  if (meters < 1) return '< 1 m';
  if (meters < 1000) return `${Math.round(meters).toLocaleString()} m`;
  return `${(meters / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} km`;
}
