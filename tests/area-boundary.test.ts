import assert from 'node:assert/strict';
import test from 'node:test';
import {
  areaBoundaryError,
  boundaryFeature,
  decodePolygon,
  type Coordinate,
} from '../packages/maps/src/boundary.ts';

function rect(left: number, bottom: number, right: number, top: number): Coordinate[] {
  return [
    [left, bottom],
    [right, bottom],
    [right, top],
    [left, top],
  ];
}
const outer = rect(0, 0, 1, 1);
const hole = rect(0.1, 0.1, 0.3, 0.3);

test('Two disjoint exclusions validate and round-trip regardless of input winding', () => {
  const second = rect(0.4, 0.4, 0.5, 0.5).reverse();
  const feature = boundaryFeature(outer, [hole, second]);
  assert.deepEqual(decodePolygon(feature.geometry.coordinates), [outer, hole, second]);
});

test('Exclusions must stay strictly within the outer boundary including concave parts', () => {
  for (const invalid of [
    rect(0, 0.1, 0.1, 0.2),
    rect(0.9, 0.2, 1.1, 0.3),
    rect(1.1, 1.1, 1.2, 1.2),
  ])
    assert.match(areaBoundaryError([outer, invalid])!, /fully inside/);
  const concave: Coordinate[] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0.6, 1],
    [0.6, 0.4],
    [0.4, 0.4],
    [0.4, 1],
    [0, 1],
  ];
  assert.match(areaBoundaryError([concave, rect(0.2, 0.6, 0.8, 0.7)])!, /fully inside/);
});

test('Overlapping, nested, touching, incomplete and unclosed exclusions are rejected', () => {
  for (const invalid of [
    rect(0.2, 0.2, 0.4, 0.4),
    rect(0.15, 0.15, 0.2, 0.2),
    rect(0.3, 0.1, 0.4, 0.2),
  ])
    assert.match(areaBoundaryError([outer, hole, invalid])!, /overlap, touch or contain/);
  assert.match(areaBoundaryError([outer, hole.slice(0, 2)])!, /Exclusion 1.*three vertices/);
  assert.throws(
    () => decodePolygon([boundaryFeature(outer).geometry.coordinates[0], hole]),
    /Close each ring/,
  );
});

test('The vertex budget accepts many small exclusions and rejects overly complex polygons', () => {
  const exclusions = Array.from({ length: 144 }, (_, i) => {
    const x = 0.05 + (i % 12) * 0.075;
    const y = 0.05 + Math.floor(i / 12) * 0.075;
    return rect(x, y, x + 0.02, y + 0.02);
  });
  const withinBudget = boundaryFeature(outer, exclusions.slice(1));
  assert.equal(decodePolygon(withinBudget.geometry.coordinates).length, 144);
  assert.match(areaBoundaryError([outer, ...exclusions])!, /too many vertices/);
  assert.throws(
    () => decodePolygon(boundaryFeature(outer, exclusions).geometry.coordinates),
    /too many vertices/,
  );
});

test('One detailed ring can use the vertex budget rather than a separate ring cap', () => {
  const detailed: Coordinate[] = Array.from({ length: 240 }, (_, i) => {
    const angle = (2 * Math.PI * i) / 240;
    return [Math.cos(angle), Math.sin(angle)];
  });
  assert.deepEqual(decodePolygon(boundaryFeature(detailed).geometry.coordinates), [detailed]);
});
