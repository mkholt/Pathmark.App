import test from 'node:test';
import assert from 'node:assert/strict';
import { createOsmReview } from '../tools/import/osm-review.ts';
import { coordinateTile, createTileEncoder, decodeTile } from '../tools/tiles/mvt.ts';
import type { Point } from '../packages/graph-codec/src/types.ts';
const source =
  '<osm><node id="1" lon="9.386" lat="0.432"/><node id="2" lon="9.387" lat="0.432"/><way id="20"><nd ref="1"/><nd ref="2"/><tag k="highway" v="residential"/><tag k="name" v="Example Road"/></way></osm>';
const review = () =>
  createOsmReview(source, { url: 'synthetic test geometry', retrievedAt: '2026-10-18T00:00:00Z' })
    .review;
test('Actual encoded MVT preserves numeric chunk IDs and keeps coverage state out of geometry', () => {
  const data = review(),
    encode = createTileEncoder(data),
    seen = new Set<number>();
  for (const f of data.chunks.features) {
    const c = f.geometry.coordinates[0],
      tile = coordinateTile(c[0], c[1], 18);
    const decoded = decodeTile(encode(18, tile.x, tile.y), 18, tile.x, tile.y);
    for (const feature of decoded.chunks ?? []) {
      assert.equal(feature.id, feature.properties?.chunkId);
      assert.equal(typeof feature.id, 'number');
      assert.ok(!('covered' in (feature.properties ?? {})));
      seen.add(Number(feature.id));
    }
  }
  assert.equal(seen.size, data.chunks.features.length);
});
test('A road piece split across adjacent tiles retains the same MVT ID in both fragments', () => {
  const data = review();
  const z = 18,
    n = 2 ** z,
    tile = coordinateTile(9.386, 0.432, z),
    border = ((tile.x + 1) / n) * 360 - 180;
  const points: Point[] = [
    [border - 0.00012, 0.432],
    [border + 0.00012, 0.432],
  ];
  data.chunks.features = [
    {
      type: 'Feature',
      id: 77,
      properties: {
        chunkId: 77,
        edgeId: 1,
        osmWayId: '20',
        lengthM: 15,
        required: true,
        terminalAt: null,
      },
      geometry: { type: 'LineString', coordinates: points },
    },
  ];
  const encode = createTileEncoder(data);
  const a = decodeTile(encode(z, tile.x, tile.y), z, tile.x, tile.y),
    b = decodeTile(encode(z, tile.x + 1, tile.y), z, tile.x + 1, tile.y);
  assert.ok(a.chunks.some((f) => f.id === 77));
  assert.ok(b.chunks.some((f) => f.id === 77));
});
test('Tile generation is byte deterministic and rejects invalid addresses', () => {
  const data = review(),
    encode = createTileEncoder(data),
    tile = coordinateTile(9.386, 0.432, 18);
  assert.deepEqual(encode(18, tile.x, tile.y), encode(18, tile.x, tile.y));
  assert.throws(() => encode(19, 0, 0));
  assert.throws(() => encode(18, -1, 0));
  assert.throws(() => encode(18, 2 ** 18, 0));
});
