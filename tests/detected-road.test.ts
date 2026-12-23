import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FeatureCollection, LineString } from 'geojson';
import { detectedRoad } from '../apps/mobile/src/maps/detected-road.ts';

function roads(
  ...lines: [number, string?][]
): FeatureCollection<LineString, { roadName?: string }> {
  return {
    type: 'FeatureCollection',
    features: lines.map(([lat, roadName]) => ({
      type: 'Feature',
      properties: { roadName },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.001, lat],
          [0.001, lat],
        ],
      },
    })),
  };
}

test('display road can identify nearby same-name pieces but not a distant road', () => {
  const geometry = roads([0.00001, 'Example Road'], [0.00002, 'Example Road']);
  assert.equal(detectedRoad(geometry, [0, 0], 5), 'Example Road');
  assert.equal(detectedRoad(geometry, [0, 0.01], 5), undefined);
});

test('display road abstains around ambiguous alignments and will not substitute a farther name', () => {
  assert.equal(
    detectedRoad(roads([0, 'First Road'], [0.00004, 'Parallel Road']), [0, 0], 5),
    undefined,
  );
  assert.equal(detectedRoad(roads([0], [0.00008, 'Named Road']), [0, 0], 5), null);
});

test('display road allows a sidewalk offset but still rejects parallel ambiguity and poor fixes', () => {
  const geometry = roads([0.0001, 'Sidewalk Road']); // roughly 11 m from the fix
  assert.equal(detectedRoad(geometry, [0, 0], 3), 'Sidewalk Road');
  assert.equal(detectedRoad(geometry, [0, 0], 35), undefined);
  assert.equal(
    detectedRoad(roads([0.0001, 'Sidewalk Road'], [-0.00012, 'Parallel Road']), [0, 0], 3),
    undefined,
  );
  assert.equal(detectedRoad(roads([0.00018, 'Too Far Road']), [0, 0], 20), undefined);
});

test('display road distinguishes an unambiguously nearby unnamed road from no estimate', () => {
  assert.equal(detectedRoad(roads([0.0001, ' ']), [0, 0], 3), null);
  assert.equal(detectedRoad(roads(), [0, 0], 3), undefined);
});
