import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateRoadwayOverlay } from '../packages/maps/src/overlay.ts';
import { makeMapPacket } from '../packages/maps/src/index.ts';
import type { RoadwayOverlay } from '../packages/maps/src/overlay.ts';
import {
  OPENFREEMAP_STYLE,
  BLANK_MAP_STYLE,
  BASEMAP_ATTRIBUTION,
} from '../packages/map-config/src/index.ts';
const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const overlay = (): RoadwayOverlay =>
  validateRoadwayOverlay(JSON.parse(read('tests/fixtures/maps/synthetic-overlay.json')));
test('Map test geometry is explicitly synthetic and packet validation binds graph and overlay', () => {
  const data = overlay();
  const graph = JSON.parse(read('tests/fixtures/maps/synthetic-matcher.json'));
  const policy = JSON.parse(read('tests/fixtures/maps/synthetic-path-policy.json'));
  const packet = makeMapPacket('synthetic-test-map-v1', data.name, graph, policy, data);
  assert.equal(packet.descriptor.status, 'reviewed-pilot-not-production');
  assert.equal(packet.matcher.graph.source.kind, 'synthetic');
  assert.equal(data.source.license, 'CC0-1.0');
  assert.ok(packet.matcher.graph.edges.some((edge) => !edge.required));
  assert.throws(() =>
    makeMapPacket('synthetic-test-map-v1', data.name, graph, policy, {
      ...data,
      source: { ...data.source, license: 'ODbL-1.0' },
    }),
  );
});
test('Overlay validator rejects broken IDs, totals, invalid geometry and metadata', () => {
  for (const change of [
    (d: RoadwayOverlay) => {
      d.pieces.features[0].id = 99999;
    },
    (d: RoadwayOverlay) => {
      d.requiredLengthM += 2;
    },
    (d: RoadwayOverlay) => {
      d.pieces.features[0].geometry.coordinates[0] = [Infinity, 0];
    },
    (d: RoadwayOverlay) => {
      d.graphFingerprint = 'wrong';
    },
    (d: RoadwayOverlay) => {
      d.boundary.features[0].geometry.coordinates[0].pop();
    },
  ]) {
    const data = structuredClone(overlay());
    change(data);
    assert.throws(() => validateRoadwayOverlay(data));
  }
});
test('OpenFreeMap configuration has correct official style and visible licence attribution', () => {
  assert.equal(OPENFREEMAP_STYLE, 'https://tiles.openfreemap.org/styles/liberty');
  assert.deepEqual(
    BASEMAP_ATTRIBUTION.map((a) => a.label),
    ['OpenFreeMap', '© OpenMapTiles', '© OpenStreetMap contributors'],
  );
  assert.deepEqual(BLANK_MAP_STYLE.sources, {});
});
test('Basemap failure is isolated from tracking and retains cached overlay', () => {
  const map = read('apps/mobile/src/components/roadway-map.tsx');
  assert.match(map, /onDidFailLoadingMap/);
  assert.match(map, /setOnline\(false\)/);
  assert.match(map, /GeoJSONSource/);
  assert.match(map, /pathmark-reviewed-pieces/);
  assert.doesNotMatch(map, /from ['"].*tracking|startLocationUpdatesAsync|stopTracking/);
  for (const path of [
    'apps/mobile/src/tracking.ts',
    'apps/mobile/src/background-tasks.ts',
    'apps/mobile/src/tracking-controller.ts',
  ])
    assert.doesNotMatch(read(path), /OPENFREEMAP|mapLoaded|basemap|RoadwayMap/);
});
test('Web MVT overlay and native GeoJSON inspection use IDs without claiming completed coverage', () => {
  const mobile = read('apps/mobile/src/components/roadway-map.tsx');
  assert.match(mobile, /productPiecePaint\(confirmed, sharedIds\)/);
  assert.match(mobile, /event.nativeEvent.features/);
  const web = read('apps/review/src/app.tsx');
  assert.match(web, /OPENFREEMAP_STYLE/);
  assert.match(web, /'source-layer': 'chunks'/);
});
