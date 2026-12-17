import geojsonvt from 'geojson-vt';
import type { LegacyTile } from 'geojson-vt';
import vtpbf from 'vt-pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { FeatureCollection, Feature } from 'geojson';
import type { ReviewPackage } from '../import/osm-review.ts';
export const TILE_OPTIONS = {
  maxZoom: 18,
  indexMaxZoom: 5,
  tolerance: 0,
  extent: 4096,
  buffer: 64,
};
// Community vt-pbf declarations predate geojson-vt's v5 class API. The runtime accepts LegacyTile objects.
const encodeLayers = vtpbf.fromGeojsonVt as unknown as (
  layers: Record<string, LegacyTile>,
  options: { version: number; extent: number },
) => Uint8Array;
export const MIN_ZOOM = 14;
export const MAX_ZOOM = 18;
export function coordinateTile(lon: number, lat: number, zoom: number) {
  const size = 2 ** zoom,
    latitude = (Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI) / 180;
  return {
    x: Math.floor(((lon + 180) / 360) * size),
    y: Math.floor(((1 - Math.asinh(Math.tan(latitude)) / Math.PI) / 2) * size),
  };
}
export function createTileEncoder(review: ReviewPackage) {
  if (review.status !== 'draft-not-published' || !/^[a-f0-9]{64}$/.test(review.graphFingerprint))
    throw new Error('Valid immutable draft graph fingerprint required');
  const roads: FeatureCollection = {
    type: 'FeatureCollection',
    features: review.roads.features.map((f) => ({
      ...f,
      id: Number(f.properties.osmWayId),
      geometry: { ...f.geometry, coordinates: f.geometry.coordinates.map((p) => [p[0], p[1]]) },
    })),
  };
  const chunks: FeatureCollection = {
    type: 'FeatureCollection',
    features: review.chunks.features.map((f) => ({
      ...f,
      geometry: { ...f.geometry, coordinates: f.geometry.coordinates.map((p) => [p[0], p[1]]) },
      properties: { ...f.properties, terminalAt: f.properties.terminalAt ?? '' },
    })),
  };
  for (const collection of [roads, chunks])
    for (const f of collection.features)
      if (!Number.isSafeInteger(f.id) || Number(f.id) < 1)
        throw new Error('MVT IDs must be safe positive integers');
  const starts: FeatureCollection = {
    type: 'FeatureCollection',
    features: review.chunks.features
      .filter((f) => f.properties.required)
      .map((f) => ({
        type: 'Feature',
        id: f.id,
        properties: { chunkId: f.id },
        geometry: { type: 'Point', coordinates: [...f.geometry.coordinates[0]] },
      })),
  };
  const indices = {
    roads: new geojsonvt(roads, TILE_OPTIONS),
    chunks: new geojsonvt(chunks, TILE_OPTIONS),
    starts: new geojsonvt(starts, TILE_OPTIONS),
  };
  return (z: number, x: number, y: number): Uint8Array => {
    if (
      !Number.isInteger(z) ||
      z < MIN_ZOOM ||
      z > MAX_ZOOM ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x >= 2 ** z ||
      y >= 2 ** z
    )
      throw new Error('Invalid tile address');
    const layers: Record<string, LegacyTile> = {};
    for (const [name, index] of Object.entries(indices)) {
      const tile = index.getTile(z, x, y);
      if (tile && tile.features.length) layers[name] = tile;
    }
    return encodeLayers(layers, { version: 2, extent: TILE_OPTIONS.extent });
  };
}
export function decodeTile(bytes: Uint8Array, z: number, x: number, y: number) {
  const tile = new VectorTile(new PbfReader(bytes));
  const result: Record<string, Feature[]> = {};
  for (const [name, layer] of Object.entries(tile.layers)) {
    result[name] = [];
    for (let i = 0; i < layer.length; i++) result[name].push(layer.feature(i).toGeoJSON(x, y, z));
  }
  return result;
}
