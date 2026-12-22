import assert from 'node:assert/strict';
import test from 'node:test';
import { samplePacket } from '../apps/api/tests/map-fixture.ts';
import {
  routeRoadways,
  roadwayLength,
  selectedMapRoute,
} from '../apps/mobile/src/maps/route-roadways.ts';

test('route maps include only selected sections and fit all their points with nondegenerate camera bounds', () => {
  const { overlay } = samplePacket;
  const feature = overlay.pieces.features[0];
  const id = feature.properties.chunkId;
  const route = routeRoadways(overlay, [id]);
  assert.ok(route);
  assert.deepEqual(route.pieces.features, [feature]);
  assert.notDeepEqual(route.bounds, overlay.bounds);
  const [west, south, east, north] = route.bounds;
  assert.ok(west < east && south < north);
  assert.ok(
    feature.geometry.coordinates.every(
      ([lng, lat]) => lng >= west && lng <= east && lat >= south && lat <= north,
    ),
  );
  assert.equal(route.requiredLengthM, feature.properties.lengthM);
  assert.equal(
    roadwayLength(route.pieces, samplePacket.matcher.requiredChunkIds),
    route.requiredLengthM,
  );
  assert.equal(roadwayLength(route.pieces, [overlay.pieces.features[1].properties.chunkId]), 0);
  assert.equal(routeRoadways(overlay, []), null);
  assert.equal(routeRoadways(overlay, [id, id]), null);
  assert.equal(routeRoadways(overlay, [id, 999_999]), null);
});

test('route selections do not carry over silently to a different plan revision', () => {
  const route = { name: 'Route 1', chunkIds: [1] };
  const plan = { revision: 'plan-a', routes: [route] };
  assert.deepEqual(selectedMapRoute(plan, { revision: 'plan-a', index: 0 }), route);
  assert.equal(selectedMapRoute(plan, { revision: 'plan-b', index: 0 }), undefined);
  assert.equal(selectedMapRoute(plan, { revision: 'plan-a', index: 1 }), undefined);
  assert.equal(selectedMapRoute(undefined, { revision: 'plan-a', index: 0 }), undefined);
  assert.equal(selectedMapRoute(plan), undefined);
});
