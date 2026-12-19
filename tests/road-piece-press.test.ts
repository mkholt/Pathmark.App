import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  pressedRoadPieceId,
  queryPressedRoadPiece,
  ROADWAY_PIECES_LAYER_ID,
} from '../apps/mobile/src/maps/road-piece-press.ts';
import { validateRoadwayOverlay } from '../packages/maps/src/overlay.ts';
const overlay = validateRoadwayOverlay(
  JSON.parse(
    readFileSync(new URL('../tests/fixtures/maps/synthetic-overlay.json', import.meta.url), 'utf8'),
  ),
);
const first = overlay.pieces.features[0].properties.chunkId;
test('installed Android serializer returns string IDs, which the old numeric-only handler discards', () => {
  const source = readFileSync(
    new URL(
      '../node_modules/@maplibre/maplibre-react-native/android/src/main/java/org/maplibre/reactnative/utils/GeoJSONUtils.kt',
      import.meta.url,
    ),
    'utf8',
  );
  assert.match(source, /map\.putString\("id", feature\.id\(\)\)/);
  const features = [{ id: String(first), properties: { chunkId: first } }];
  assert.equal(
    features.find((feature) => typeof feature.id === 'number'),
    undefined,
  );
  assert.equal(pressedRoadPieceId(features, overlay), first);
});
test('all reviewed piece IDs survive Android string transport, with numeric/property-only payloads supported', () => {
  for (const piece of overlay.pieces.features) {
    const id = piece.properties.chunkId;
    for (const feature of [
      { id },
      { id: String(id), properties: { chunkId: id } },
      { properties: { chunkId: id } },
      { id: null, properties: { chunkId: id } },
    ])
      assert.equal(pressedRoadPieceId([feature], overlay), id);
  }
});
test('unreviewed, malformed and conflicting IDs never become selection or coverage', () => {
  for (const id of [
    0,
    -1,
    1.5,
    Infinity,
    NaN,
    true,
    '',
    ' 1',
    '01',
    '1e0',
    '1.0',
    '9999999999999999999999',
    999999,
  ])
    assert.equal(pressedRoadPieceId([{ id }], overlay), null);
  assert.equal(
    pressedRoadPieceId([{ id: String(first), properties: { chunkId: first + 1 } }], overlay),
    null,
  );
  for (const features of [null, undefined, {}, [], [null, {}]])
    assert.equal(pressedRoadPieceId(features, overlay), null);
  assert.equal(
    pressedRoadPieceId([{ id: 'invalid' }, { id: String(first) }, { id: String(first) }], overlay),
    first,
  );
});
test('road selection queries only visible reviewed lines within the expanded touch box', async () => {
  const a = overlay.pieces.features[0],
    b = overlay.pieces.features.find((piece) => piece.properties.edgeId !== a.properties.edgeId)!;
  const tap = b.geometry.coordinates[0];
  const selected = await queryPressedRoadPiece(
    async (bounds, options) => {
      assert.deepEqual(bounds, [
        [64, 164],
        [136, 236],
      ]);
      assert.deepEqual(options, { layers: [ROADWAY_PIECES_LAYER_ID] });
      return [{ id: String(a.id) }, { id: String(b.id) }];
    },
    [100, 200],
    tap,
    overlay,
  );
  assert.equal(selected, b.properties.chunkId);
  assert.equal(await queryPressedRoadPiece(async () => [], [100, 200], tap, overlay), null);
  for (const point of [null, [1], { x: 1, y: 2 }, [Infinity, 2], ['1', 2]]) {
    assert.equal(
      await queryPressedRoadPiece(
        () => assert.fail('Malformed tap must not query native'),
        point,
        tap,
        overlay,
      ),
      null,
    );
  }
});

test('map-level query avoids source feature events and the selection halo stays mounted', () => {
  const source = readFileSync(
    new URL('../apps/mobile/src/components/roadway-map.tsx', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(source, /event.stopPropagation|hitbox=/);
  assert.match(source, /view\.queryRenderedFeatures\(bounds, options\)/);
  assert.match(
    source,
    /id="pathmark-selection-halo"[\s\S]*?filter=\{.*selected\?\.edgeId \?\? 0.*\}/,
  );
});
