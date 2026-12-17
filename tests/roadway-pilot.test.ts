import test from 'node:test';
import assert from 'node:assert/strict';
import { roadwayEligible } from '../tools/import/osm-review.ts';
test('coverage eligibility is roadway-only even when a pedestrian way shares a roadway name', () => {
  for (const highway of ['footway', 'path', 'steps', 'pedestrian', 'cycleway'])
    assert.equal(roadwayEligible({ highway, name: 'Side Road' }), false);
  for (const highway of ['residential', 'living_street', 'service', 'unclassified'])
    assert.equal(roadwayEligible({ highway }), true);
  assert.equal(roadwayEligible({ highway: 'service', access: 'private' }), false);
});
