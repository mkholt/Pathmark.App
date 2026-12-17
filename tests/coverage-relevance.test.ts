import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { validateMatcherBundle } from '../packages/graph-codec/src/matcher-bundle.ts';
import { buildGraph, canonicalJson } from '../packages/graph-codec/src/index.ts';
import type { ImportInput, Point } from '../packages/graph-codec/src/types.ts';
import { coverageRelevance } from '../packages/offline-matcher/src/coverage-relevance.ts';
import type { ReviewedPathCoverage } from '../packages/offline-matcher/src/coverage-relevance.ts';
import { matchOffline } from '../packages/offline-matcher/src/index.ts';
const input = JSON.parse(
  readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
) as ImportInput;
function setup() {
  const graph = buildGraph({
    ...input,
    edges: [
      {
        ...input.edges[0],
        key: 'road',
        from: 'a',
        to: 'b',
        geometry: [
          [0, 0],
          [120, 0],
        ] as Point[],
        startKind: 'boundary',
        endKind: 'boundary',
        required: true,
      },
      {
        ...input.edges[0],
        key: 'path',
        from: 'c',
        to: 'd',
        geometry: [
          [0, 10],
          [120, 10],
        ] as Point[],
        startKind: 'context',
        endKind: 'context',
        required: false,
      },
      {
        ...input.edges[0],
        key: 'unrelated',
        from: 'e',
        to: 'f',
        geometry: [
          [0, 25],
          [120, 25],
        ] as Point[],
        startKind: 'boundary',
        endKind: 'boundary',
        required: true,
      },
    ],
  });
  const policy: ReviewedPathCoverage = {
    schemaVersion: 1,
    policyId: 'synthetic-reviewed-path-v1',
    graphFingerprint: createHash('sha256').update(canonicalJson(graph)).digest('hex'),
    reviewedOn: '2026-11-21',
    authority: 'user-reviewed-adjacent-path-roadway-relevance',
    associations: [
      {
        id: 'path-road',
        pathEdgeKey: 'path',
        roadwayEdgeKey: 'road',
        anchors: [
          { pathOffsetM: 0, roadwayOffsetM: 0 },
          { pathOffsetM: 120, roadwayOffsetM: 120 },
        ],
        basis: 'Synthetic reviewed parallel alignment',
      },
    ],
  };
  const road = graph.edges.find((e) => e.key === 'road')!,
    path = graph.edges.find((e) => e.key === 'path')!;
  return { graph, policy, road, path };
}
const fixes = (y: number) =>
  Array.from({ length: 41 }, (_, n) => ({ x: n * 3, y, accuracyM: 3, timestampMs: n * 2000 }));
test('reviewed path traversal marks only its associated roadway without changing the route or graph coverage targets', () => {
  const { graph, policy, road, path } = setup(),
    observations = fixes(10),
    direct = matchOffline(graph, observations),
    relevant = matchOffline(graph, observations, {}, [], policy);
  assert.deepEqual(
    relevant.segments.map((s) => s.positions),
    direct.segments.map((s) => s.positions),
  );
  assert.deepEqual(relevant.bestIntervals, direct.bestIntervals);
  assert.ok(relevant.bestIntervals.some((i) => i.edgeId === path.id));
  assert.deepEqual(relevant.bestRouteChunkIds, []);
  assert.ok(relevant.relevanceTrajectoryConfidentChunkIds.length >= 6);
  assert.ok(
    relevant.relevanceTrajectoryConfidentChunkIds.every(
      (id) => graph.chunks[id - 1].edgeId === road.id,
    ),
  );
  assert.ok(graph.chunks.filter((c) => c.edgeId === path.id).every((c) => !c.required));
  assert.equal(relevant.pilotGatePassed, false);
});
test('coverage mapping precedes route alternative intersection, so same alignment supports coverage whichever parallel route is taken', () => {
  const { graph, policy, road } = setup();
  const observations = fixes(5);
  const direct = matchOffline(graph, observations),
    relevant = matchOffline(graph, observations, {}, [], policy);
  assert.deepEqual(direct.trajectoryConfidentChunkIds, []);
  assert.ok(relevant.relevanceTrajectoryConfidentChunkIds.length >= 6);
  assert.ok(
    relevant.relevanceTrajectoryConfidentChunkIds.every(
      (id) => graph.chunks[id - 1].edgeId === road.id,
    ),
  );
});
test('partial path offsets map partial roadway lengths, not all corridor pieces; repeated and reverse traversal are unioned once', () => {
  const { graph, policy, path, road } = setup();
  const mapper = coverageRelevance(graph, policy);
  assert.deepEqual(mapper.mappedOnly([{ edgeId: path.id, startM: 20, endM: 40 }]), [
    { edgeId: road.id, startM: 20, endM: 40 },
  ]);
  assert.deepEqual(
    mapper.mappedOnly([
      { edgeId: path.id, startM: 40, endM: 20 },
      { edgeId: path.id, startM: 20, endM: 30 },
    ]),
    [{ edgeId: road.id, startM: 20, endM: 40 }],
  );
});
test('reversed geometry correspondence and explicit bounded subsection keep direction/extent instead of filling tail', () => {
  const { graph, policy, path, road } = setup();
  policy.associations[0].anchors = [
    { pathOffsetM: 20, roadwayOffsetM: 100 },
    { pathOffsetM: 80, roadwayOffsetM: 40 },
  ];
  const mapper = coverageRelevance(graph, policy);
  assert.deepEqual(mapper.mappedOnly([{ edgeId: path.id, startM: 0, endM: 50 }]), [
    { edgeId: road.id, startM: 70, endM: 100 },
  ]);
  assert.deepEqual(mapper.mappedOnly([{ edgeId: path.id, startM: 85, endM: 110 }]), []);
});
test('piecewise reviewed anchors interpolate within each section and preserve union from smaller GPS transitions', () => {
  const { graph, policy, path, road } = setup();
  policy.associations[0].anchors = [
    { pathOffsetM: 0, roadwayOffsetM: 0 },
    { pathOffsetM: 60, roadwayOffsetM: 30 },
    { pathOffsetM: 120, roadwayOffsetM: 120 },
  ];
  const mapper = coverageRelevance(graph, policy);
  assert.deepEqual(
    mapper.mappedOnly([
      { edgeId: path.id, startM: 0, endM: 60 },
      { edgeId: path.id, startM: 60, endM: 90 },
    ]),
    [{ edgeId: road.id, startM: 0, endM: 75 }],
  );
});
test('unassociated nearby footpath and transverse crossing do not gain longitudinal roadway coverage', () => {
  const { graph, policy, road } = setup();
  const unrelated = graph.edges.find((e) => e.key === 'unrelated')!;
  assert.deepEqual(
    coverageRelevance(graph, policy).mappedOnly([{ edgeId: unrelated.id, startM: 0, endM: 120 }]),
    [],
  );
  assert.deepEqual(coverageRelevance(graph).map([{ edgeId: road.id, startM: 0, endM: 30 }]), [
    { edgeId: road.id, startM: 0, endM: 30 },
  ]);
  const short = matchOffline(
    graph,
    [
      { x: 30, y: 10, accuracyM: 3, timestampMs: 0 },
      { x: 30, y: 5, accuracyM: 3, timestampMs: 2000 },
      { x: 30, y: 0, accuracyM: 3, timestampMs: 4000 },
    ],
    {},
    [],
    policy,
  );
  assert.deepEqual(short.relevanceTrajectoryConfidentChunkIds, []);
});
test('association does not turn stationary jitter into coverage or bridge a real gap', () => {
  const { graph, policy } = setup();
  const jitter = matchOffline(
    graph,
    Array.from({ length: 60 }, (_, n) => ({
      x: 40 + (n % 2),
      y: 10,
      accuracyM: 5,
      timestampMs: n * 2000,
    })),
    {},
    [],
    policy,
  );
  assert.deepEqual(jitter.relevanceTrajectoryConfidentChunkIds, []);
  const values = [0, 15, 30, 90, 105, 120].map((x, n) => ({
    x,
    y: 10,
    accuracyM: 3,
    timestampMs: n * 5000 + (n >= 3 ? 40000 : 0),
  }));
  const gap = matchOffline(graph, values, {}, [], policy);
  assert.ok(gap.breaks.some((b) => b.reason === 'gap'));
  assert.ok(!gap.relevanceTrajectoryIntervals.some((i) => i.startM <= 30 && i.endM >= 90));
});
test('mismatched graph, invalid edge types, overlaps, nonmonotone or out-of-bounds associations are rejected', () => {
  const { graph, policy } = setup();
  for (const mutate of [
    (p: ReviewedPathCoverage) => {
      p.graphFingerprint = 'a'.repeat(64);
    },
    (p: ReviewedPathCoverage) => {
      p.associations[0].pathEdgeKey = 'road';
    },
    (p: ReviewedPathCoverage) => {
      p.associations[0].roadwayEdgeKey = 'path';
    },
    (p: ReviewedPathCoverage) => {
      p.associations[0].anchors[1].pathOffsetM = 121;
    },
    (p: ReviewedPathCoverage) => {
      p.associations[0].anchors[1].roadwayOffsetM = 121;
    },
    (p: ReviewedPathCoverage) => {
      p.associations[0].anchors = [
        { pathOffsetM: 0, roadwayOffsetM: 0 },
        { pathOffsetM: 50, roadwayOffsetM: 60 },
        { pathOffsetM: 100, roadwayOffsetM: 50 },
      ];
    },
    (p: ReviewedPathCoverage) => {
      p.associations.push({ ...p.associations[0], id: 'overlapping' });
    },
  ]) {
    const copy = structuredClone(policy);
    mutate(copy);
    assert.throws(() => coverageRelevance(graph, copy));
  }
});
test('synthetic path policy maps only its associated roadway, not crossings or nearby roads', () => {
  const { graph } = validateMatcherBundle(
    JSON.parse(
      readFileSync(
        new URL('../tests/fixtures/maps/synthetic-matcher.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  const policy = JSON.parse(
    readFileSync(
      new URL('../tests/fixtures/maps/synthetic-path-policy.json', import.meta.url),
      'utf8',
    ),
  ) as ReviewedPathCoverage;
  const mapper = coverageRelevance(graph, policy),
    path = graph.edges.find((e) => e.key === policy.associations[0].pathEdgeKey)!;
  const target = graph.edges.find((e) => e.key === policy.associations[0].roadwayEdgeKey)!;
  const mapped = mapper.mappedOnly([{ edgeId: path.id, startM: 0, endM: path.lengthM }]);
  assert.deepEqual(mapped, [{ edgeId: target.id, startM: 0, endM: target.lengthM }]);
  const crossing = graph.edges.find((e) => e.key === 'crossing')!;
  assert.deepEqual(
    mapper.mappedOnly([{ edgeId: crossing.id, startM: 0, endM: crossing.lengthM }]),
    [],
  );
  const nearby = graph.edges.find((e) => e.key === 'parallel-road')!;
  assert.ok(!mapped.some((i) => i.edgeId === nearby.id));
});
