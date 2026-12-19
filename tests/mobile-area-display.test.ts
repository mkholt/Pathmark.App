import assert from 'node:assert/strict';
import test from 'node:test';
import { areaPreview } from '../apps/api/src/area-preview.ts';
import { samplePacket } from '../apps/api/tests/map-fixture.ts';
import { previewImage } from '../apps/mobile/src/maps/preview-image.ts';
import {
  formatRoadDistance,
  roadSegment,
  segmentCoverage,
} from '../apps/mobile/src/maps/road-segment.ts';

test('area card preview is a compact inline image and keeps boundary exclusions', () => {
  const overlay = structuredClone(samplePacket.overlay);
  overlay.boundary.features[0].geometry.coordinates = [
    [
      [0, 0],
      [2, 0],
      [2, 1],
      [0, 1],
      [0, 0],
    ],
    [
      [0.5, 0.25],
      [1, 0.25],
      [1, 0.75],
      [0.5, 0.25],
    ],
  ];
  const path = areaPreview(overlay);
  assert.match(path, /^M8,71L92,71L92,29L8,29ZM\d+,\d+.*Z$/);
  const uri = previewImage(path);
  assert.ok(uri);
  assert.match(uri, /^data:image\/svg\+xml;base64,/);
  assert.ok(
    Buffer.from(uri.split(',')[1], 'base64')
      .toString('ascii')
      .includes(`d="${path}" fill-rule="evenodd"`),
  );
  assert.equal(previewImage('invalid'), null);
});

test('road inspection groups pieces by graph edge, keeping similarly named segments separate', () => {
  const base = { roadName: 'Synthetic Road', osmWayId: '100', terminalAt: null };
  const pieces = [
    { ...base, chunkId: 1, edgeId: 11, lengthM: 15 },
    { ...base, chunkId: 2, edgeId: 11, lengthM: 8 },
    { ...base, chunkId: 3, edgeId: 12, lengthM: 15 },
    { ...base, roadName: undefined, chunkId: 4, edgeId: 13, lengthM: 4 },
  ];
  const road = roadSegment(pieces, 2)!;
  assert.equal(road.name, 'Synthetic Road');
  assert.equal(formatRoadDistance(road.lengthM), '23 m');
  assert.deepEqual(
    road.pieces.map((piece) => piece.chunkId),
    [1, 2],
  );
  assert.equal(segmentCoverage(road.pieces, [], [3]), 'Not yet covered');
  assert.equal(segmentCoverage(road.pieces, [1], [1]), 'Partly covered');
  assert.equal(
    segmentCoverage(road.pieces, [1], [2]),
    'Covered on this walk and in shared coverage',
  );
  assert.equal(segmentCoverage(road.pieces, [1, 2], [2]), 'Covered on this walk');
  assert.equal(segmentCoverage(road.pieces, [], [1, 2]), 'Covered in shared coverage');
  assert.equal(roadSegment(pieces, 4)?.name, 'Unnamed road');
  assert.equal(roadSegment(pieces, 10), null);
});
