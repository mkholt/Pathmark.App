import type { FeatureCollection, LineString, Polygon } from 'geojson';
import { decodePolygon } from './boundary.ts';
export interface PieceProperties {
  chunkId: number;
  edgeId: number;
  osmWayId: string;
  roadName?: string;
  lengthM: number;
  terminalAt: 'start' | 'end' | 'both' | null;
}
export interface RoadwayOverlay {
  schemaVersion: 1;
  status: 'reviewed-geometry-not-published';
  name: string;
  reviewedOn: string;
  source: { attribution: string; license: string; sha256: string; retrievedAt: string };
  graphFingerprint: string;
  boundarySha256: string;
  requiredChunkCount: number;
  requiredLengthM: number;
  bounds: [number, number, number, number];
  pieces: FeatureCollection<LineString, PieceProperties>;
  boundary: FeatureCollection<Polygon>;
}
function coordinates(points: unknown): boolean {
  return (
    Array.isArray(points) &&
    points.length >= 2 &&
    points.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every(Number.isFinite) &&
        p[0] >= -180 &&
        p[0] <= 180 &&
        p[1] >= -90 &&
        p[1] <= 90,
    )
  );
}
export function validateRoadwayOverlay(value: unknown): RoadwayOverlay {
  if (!value || typeof value !== 'object') throw new Error('Missing roadway geometry');
  const data = value as RoadwayOverlay;
  if (
    data.schemaVersion !== 1 ||
    data.status !== 'reviewed-geometry-not-published' ||
    !data.name ||
    !/^\d{4}-\d{2}-\d{2}$/.test(data.reviewedOn) ||
    !/^[a-f0-9]{64}$/.test(data.graphFingerprint) ||
    !/^[a-f0-9]{64}$/.test(data.boundarySha256) ||
    !/^[a-f0-9]{64}$/.test(data.source?.sha256) ||
    !['ODbL-1.0', 'CC0-1.0'].includes(data.source.license)
  )
    throw new Error('Invalid reviewed geometry metadata');
  if (
    data.pieces?.type !== 'FeatureCollection' ||
    !Array.isArray(data.pieces.features) ||
    !data.pieces.features.length ||
    data.pieces.features.length > 5000 ||
    data.requiredChunkCount !== data.pieces.features.length
  )
    throw new Error('Invalid roadway piece count');
  const ids = new Set<number>();
  let length = 0;
  for (const piece of data.pieces.features) {
    const p = piece.properties;
    if (
      piece.type !== 'Feature' ||
      !Number.isSafeInteger(piece.id) ||
      Number(piece.id) < 1 ||
      ids.has(Number(piece.id)) ||
      piece.id !== p?.chunkId ||
      !Number.isSafeInteger(p.edgeId) ||
      typeof p.osmWayId !== 'string' ||
      (p.roadName !== undefined && (typeof p.roadName !== 'string' || !p.roadName.trim())) ||
      !Number.isFinite(p.lengthM) ||
      p.lengthM <= 0 ||
      p.lengthM > 15.0011 ||
      ![null, 'start', 'end', 'both'].includes(p.terminalAt) ||
      piece.geometry?.type !== 'LineString' ||
      !coordinates(piece.geometry.coordinates)
    )
      throw new Error('Invalid roadway piece geometry/ID');
    ids.add(p.chunkId);
    length += p.lengthM;
  }
  if (!Number.isFinite(data.requiredLengthM) || Math.abs(length - data.requiredLengthM) > 0.01)
    throw new Error('Roadway piece lengths do not match the reviewed total');
  if (
    !Array.isArray(data.bounds) ||
    data.bounds.length !== 4 ||
    !data.bounds.every(Number.isFinite) ||
    data.bounds[0] >= data.bounds[2] ||
    data.bounds[1] >= data.bounds[3]
  )
    throw new Error('Invalid roadway map bounds');
  for (const piece of data.pieces.features)
    for (const [lon, lat] of piece.geometry.coordinates)
      if (
        lon < data.bounds[0] - 1e-8 ||
        lon > data.bounds[2] + 1e-8 ||
        lat < data.bounds[1] - 1e-8 ||
        lat > data.bounds[3] + 1e-8
      )
        throw new Error('Roadway geometry outside manifest bounds');
  if (data.boundary?.type !== 'FeatureCollection' || data.boundary.features.length !== 1)
    throw new Error('Missing reviewed boundary');
  const polygon = data.boundary.features[0].geometry;
  if (polygon?.type !== 'Polygon') throw new Error('Invalid reviewed boundary');
  decodePolygon(polygon.coordinates);
  return data;
}
