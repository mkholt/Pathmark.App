import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clipPhysicalEdges,
  splitLineAtBoundary,
  decodeBoundary,
  polygonPosition,
} from '../tools/import/boundary-clipping.ts';
import { buildGraph, canonicalJson } from '../packages/graph-codec/src/index.ts';
import { length } from '../packages/graph-codec/src/geometry.ts';
import type { PhysicalEdge, Point } from '../packages/graph-codec/src/types.ts';
const rectangle: Point[] = [
  [0, 0],
  [30, 0],
  [30, 30],
  [0, 30],
];
function edge(geometry: Point[], key = 'osm-way:1/piece:0000', required = true): PhysicalEdge {
  return {
    key,
    from: key + '-from',
    to: key + '-to',
    geometry,
    required,
    forwardAllowed: true,
    backwardAllowed: true,
    startKind: 'dead-end',
    endKind: 'dead-end',
  };
}
function graph(edges: PhysicalEdge[]) {
  return buildGraph({
    schemaVersion: 1,
    metricSrid: 25832,
    source: {
      kind: 'synthetic',
      timestamp: '2026-10-18T00:00:00Z',
      sha256: '0'.repeat(64),
      license: 'CC0 synthetic tests',
      attribution: 'Synthetic',
    },
    boundaryReview: 'synthetic',
    edges,
  });
}
test('Clipping splits crossing edges, preserves outside context and marks cut endpoints as boundary', () => {
  const result = clipPhysicalEdges(
    [
      edge([
        [-10, 10],
        [40, 10],
      ]),
    ],
    rectangle,
  );
  assert.deepEqual(
    result.edges.map((e) => e.required),
    [false, true, false],
  );
  assert.deepEqual(
    result.edges.map((e) => length(e.geometry)),
    [10, 30, 10],
  );
  assert.equal(result.edges[0].to, result.edges[1].from);
  assert.equal(result.edges[1].to, result.edges[2].from);
  assert.equal(result.edges[1].startKind, 'boundary');
  assert.equal(result.edges[1].endKind, 'boundary');
  assert.equal(result.report.includedCandidateLengthM, 30);
  assert.equal(result.report.excludedCandidateLengthM, 20);
  assert.ok(
    graph(result.edges)
      .chunks.filter((c) => c.required)
      .every((c) => c.terminalAt === null),
  );
});
test('Leaving and re-entering a concave polygon produces separate required spans with real outside connectivity', () => {
  const polygon: Point[] = [
    [0, 0],
    [40, 0],
    [40, 30],
    [30, 30],
    [30, 10],
    [10, 10],
    [10, 30],
    [0, 30],
  ];
  const result = clipPhysicalEdges(
    [
      edge([
        [-5, 20],
        [45, 20],
      ]),
    ],
    polygon,
  );
  assert.deepEqual(
    result.edges.map((e) => e.required),
    [false, true, false, true, false],
  );
  assert.deepEqual(
    result.edges.map((e) => length(e.geometry)),
    [5, 10, 20, 10, 5],
  );
  assert.equal(result.report.includedCandidateLengthM, 20);
  assert.equal(result.report.lengthConservationErrorM, 0);
  for (let i = 1; i < result.edges.length; i++)
    assert.equal(result.edges[i - 1].to, result.edges[i].from);
});
test('Short inside remainder remains distinct and a physical inside dead end retains its terminal flag', () => {
  const result = clipPhysicalEdges(
    [
      edge([
        [-10, 10],
        [8, 10],
      ]),
    ],
    rectangle,
  );
  const inside = result.edges.find((e) => e.required)!;
  assert.equal(length(inside.geometry), 8);
  assert.equal(inside.startKind, 'boundary');
  assert.equal(inside.endKind, 'dead-end');
  const chunks = graph(result.edges).chunks.filter((c) => c.required);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].terminalAt, 'end');
});
test('Boundary overlaps and point tangencies never invent positive inside coverage', () => {
  const overlap = clipPhysicalEdges(
    [
      edge([
        [-5, 0],
        [35, 0],
      ]),
    ],
    rectangle,
  );
  assert.ok(overlap.edges.every((e) => !e.required));
  assert.equal(overlap.report.boundaryCoincidentCandidateLengthM, 30);
  const touch = splitLineAtBoundary(
    [
      [-10, 10],
      [10, -10],
    ],
    rectangle,
  );
  assert.ok(touch.every((s) => s.position === 'outside'));
  assert.ok(touch.every((s) => s.endM > s.startM));
  assert.equal(polygonPosition([0, 10], rectangle), 'boundary');
});
test('Coordinate-coincident crossings on separate roads remain disconnected', () => {
  const result = clipPhysicalEdges(
    [
      edge([
        [-10, 10],
        [40, 10],
      ]),
      edge(
        [
          [-10, 10],
          [40, 10],
        ],
        'osm-way:2/piece:0000',
      ),
    ],
    rectangle,
  );
  assert.notEqual(result.edges[0].to, result.edges[3].to);
  assert.equal(new Set(result.edges.flatMap((e) => [e.from, e.to])).size, 8);
});
test('Boundary clipping is deterministic and conserves bent-edge lengths', () => {
  const source = [
    edge([
      [-10, 10],
      [10, 10],
      [10, 40],
    ]),
  ];
  const a = clipPhysicalEdges(source, rectangle),
    b = clipPhysicalEdges(source, rectangle);
  assert.equal(canonicalJson(a), canonicalJson(b));
  assert.ok(
    Math.abs(a.edges.reduce((sum, e) => sum + length(e.geometry), 0) - length(source[0].geometry)) <
      1e-6,
  );
  assert.equal(a.report.includedCandidateLengthM, 30);
});
test('Whole excluded ways are reported and context-only roads can never become required', () => {
  const result = clipPhysicalEdges(
    [
      edge([
        [-10, -10],
        [-5, -5],
      ]),
      edge(
        [
          [5, 5],
          [15, 5],
        ],
        'osm-way:2/piece:0000',
        false,
      ),
    ],
    rectangle,
  );
  assert.deepEqual(result.report.excludedOsmWayIds, ['1']);
  assert.ok(result.edges.every((e) => !e.required));
});
test('Input boundary requires one valid closed polygon, not arbitrary draft metadata', () => {
  const feature = {
    type: 'Feature',
    properties: { reviewStatus: 'approved' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [9.38, 0.43],
          [9.39, 0.43],
          [9.39, 0.44],
          [9.38, 0.43],
        ],
      ],
    },
  };
  assert.equal(decodeBoundary(feature).properties.reviewStatus, 'draft');
  assert.throws(() =>
    decodeBoundary({
      ...feature,
      geometry: {
        ...feature.geometry,
        coordinates: [feature.geometry.coordinates[0], feature.geometry.coordinates[0]],
      },
    }),
  );
  assert.throws(() =>
    decodeBoundary({
      ...feature,
      geometry: {
        ...feature.geometry,
        coordinates: [feature.geometry.coordinates[0].slice(0, -1)],
      },
    }),
  );
});

test('Physical endpoint on the polygon perimeter is a boundary cut, not a terminal requirement', () => {
  const result = clipPhysicalEdges(
    [
      edge([
        [0, 10],
        [20, 10],
      ]),
    ],
    rectangle,
  );
  assert.equal(result.edges[0].startKind, 'boundary');
  assert.equal(result.edges[0].endKind, 'dead-end');
  const chunks = graph(result.edges).chunks.filter((c) => c.required);
  assert.ok(chunks.every((c) => c.terminalAt !== 'start' && c.terminalAt !== 'both'));
});

test('A road crossing two exclusions keeps only the three included spans as requirements', () => {
  const holes: Point[][] = [
    [
      [4, 5],
      [9, 5],
      [9, 15],
      [4, 15],
    ],
    [
      [20, 5],
      [24, 5],
      [24, 15],
      [20, 15],
    ],
  ];
  const result = clipPhysicalEdges(
    [
      edge([
        [-5, 10],
        [35, 10],
      ]),
    ],
    rectangle,
    holes,
  );
  assert.deepEqual(
    result.edges.map((e) => e.required),
    [false, true, false, true, false, true, false],
  );
  assert.deepEqual(
    result.edges.map((e) => length(e.geometry)),
    [5, 4, 5, 11, 4, 6, 5],
  );
  assert.equal(result.report.includedCandidateLengthM, 21);
  assert.equal(result.report.excludedCandidateLengthM, 19);
  assert.equal(result.report.lengthConservationErrorM, 0);
  for (let i = 1; i < result.edges.length; i++)
    assert.equal(result.edges[i - 1].to, result.edges[i].from);
  assert.ok(
    graph(result.edges)
      .chunks.filter((c) => c.required)
      .every((c) => c.terminalAt === null),
  );
});

test('Roads inside or along an exclusion are context; an endpoint on its perimeter is not terminal', () => {
  const hole: Point[] = [
    [10, 5],
    [20, 5],
    [20, 15],
    [10, 15],
  ];
  const result = clipPhysicalEdges(
    [
      edge([
        [12, 10],
        [18, 10],
      ]),
      edge(
        [
          [12, 5],
          [18, 5],
        ],
        'osm-way:2/piece:0000',
      ),
      edge(
        [
          [10, 10],
          [5, 10],
        ],
        'osm-way:3/piece:0000',
      ),
    ],
    rectangle,
    [hole],
  );
  assert.deepEqual(
    result.edges.map((e) => e.required),
    [false, false, true],
  );
  assert.deepEqual(result.report.excludedOsmWayIds, ['1', '2']);
  assert.equal(result.report.boundaryCoincidentCandidateLengthM, 6);
  assert.equal(result.edges[2].startKind, 'boundary');
  assert.equal(result.edges[2].endKind, 'dead-end');
});
