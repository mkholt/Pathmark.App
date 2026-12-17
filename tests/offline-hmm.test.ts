import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGraph } from '../packages/graph-codec/src/index.ts';
import type { ImportInput, PhysicalEdge, Point } from '../packages/graph-codec/src/types.ts';
import { matchOffline } from '../packages/offline-matcher/src/index.ts';
import { OfflineRouter } from '../packages/offline-matcher/src/routing.ts';
import { commonIntervals, unionIntervals } from '../packages/offline-matcher/src/intervals.ts';
const base = JSON.parse(
  readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
) as ImportInput;
const edge = (
  key: string,
  from: string,
  to: string,
  geometry: Point[],
  required = true,
): PhysicalEdge => ({
  ...base.edges[0],
  key,
  from,
  to,
  geometry,
  required,
  startKind: 'junction',
  endKind: 'junction',
});
const graph = (edges: PhysicalEdge[]) => buildGraph({ ...base, edges });
const fixes = (points: Point[], accuracyM = 5, interval = 2000) =>
  points.map(([x, y], index) => ({ x, y, accuracyM, timestampMs: index * interval }));
function corner() {
  return graph([
    edge('incoming', 'a', 'b', [
      [0, 0],
      [60, 0],
    ]),
    edge('outgoing', 'b', 'c', [
      [60, 0],
      [60, 90],
    ]),
    edge('unvisited', 'b', 'd', [
      [60, 0],
      [120, 0],
    ]),
  ]);
}
test('full sequence traverses a right-angle junction continuously and leaves the unvisited continuation empty', () => {
  const g = corner(),
    points: Point[] = [];
  for (let x = 0; x <= 60; x += 3) points.push([x, 0]);
  for (let y = 3; y <= 90; y += 3) points.push([60, y]);
  const result = matchOffline(g, fixes(points));
  const visited = new Set(g.edges.filter((e) => e.key !== 'unvisited').map((e) => e.id));
  assert.equal(result.segments.length, 1);
  assert.deepEqual(result.breaks, []);
  assert.ok(result.bestRouteChunkIds.every((id) => visited.has(g.chunks[id - 1].edgeId)));
  assert.ok(result.confidentChunkIds.every((id) => visited.has(g.chunks[id - 1].edgeId)));
  const outgoing = g.edges.find((e) => e.key === 'outgoing')!;
  assert.ok(
    result.supportedChunkIds.includes(
      g.chunks.find((c) => c.edgeId === outgoing.id && c.startM === 0)!.id,
    ),
  );
  assert.ok(result.confidentChunkIds.length >= 8);
  assert.equal(result.pilotGatePassed, false);
});
test('ambiguity at one junction observation is resolved by subsequent route evidence, not a new artificial segment', () => {
  const g = corner();
  const points: Point[] = [
    [20, 0],
    [30, 0],
    [40, 0],
    [50, 0],
    [57, 1],
    [60, 0],
    [61, 4],
    [60, 10],
    [60, 20],
    [60, 30],
    [60, 40],
    [60, 50],
    [60, 60],
  ];
  const result = matchOffline(g, fixes(points, 8, 4000));
  assert.equal(result.segments.length, 1);
  assert.ok(
    result.bestIntervals.some((i) => g.edges[i.edgeId - 1].key === 'incoming' && i.endM === 60),
  );
  assert.ok(
    result.bestIntervals.some((i) => g.edges[i.edgeId - 1].key === 'outgoing' && i.startM === 0),
  );
  assert.ok(!result.confidentIntervals.some((i) => g.edges[i.edgeId - 1].key === 'unvisited'));
});
test('equal-distance parallel roads expose ambiguous best path while confident coverage abstains', () => {
  const g = graph([
    edge('parallel-a', 'a', 'b', [
      [0, 0],
      [120, 0],
    ]),
    edge('parallel-b', 'c', 'd', [
      [0, 10],
      [120, 10],
    ]),
  ]);
  const points: Point[] = Array.from({ length: 41 }, (_, index) => [index * 3, 5]);
  const result = matchOffline(g, fixes(points));
  assert.ok(result.bestRouteChunkIds.length > 0);
  assert.deepEqual(result.confidentChunkIds, []);
  assert.ok(result.unresolvedTransitions > 0);
  assert.equal(result.segments.length, 1);
});
test('later observation evidence disambiguates nearby roads without claiming both', () => {
  const g = graph([
    edge('road-a', 'a', 'b', [
      [0, 0],
      [120, 0],
    ]),
    edge('road-b', 'c', 'd', [
      [0, 12],
      [120, 12],
    ]),
  ]);
  const points: Point[] = Array.from({ length: 41 }, (_, i) => [i * 3, i < 8 ? 6 : 0]);
  const result = matchOffline(g, fixes(points));
  assert.equal(result.segments.length, 1);
  assert.ok(result.confidentChunkIds.length >= 6);
  assert.ok(
    result.confidentChunkIds.every((id) => g.edges[g.chunks[id - 1].edgeId - 1].key === 'road-a'),
  );
});
test('stationary jitter still contributes position evidence but not road traversal', () => {
  const g = graph([
    edge('road', 'a', 'b', [
      [0, 0],
      [120, 0],
    ]),
  ]);
  const points: Point[] = Array.from({ length: 100 }, (_, n) => [40 + ((n % 3) - 1), n % 2]);
  const result = matchOffline(g, fixes(points));
  assert.equal(result.segments[0].observations, 100);
  assert.deepEqual(result.supportedChunkIds, []);
  assert.deepEqual(result.confidentChunkIds, []);
});
test('roadway interval completeness does not require a separate endpoint-arrival observation or snap missed tail', () => {
  const g = graph([
    {
      ...edge('road', 'a', 'b', [
        [0, 0],
        [60, 0],
      ]),
      startKind: 'dead-end',
      endKind: 'boundary',
    },
  ]);
  const points: Point[] = [
    [30, 0],
    [24, 0],
    [18, 0],
    [12, 0],
    [6, 0],
    [1, 0],
    [6, 0],
    [12, 0],
    [18, 0],
    [24, 0],
    [30, 0],
  ];
  const result = matchOffline(g, fixes(points, 3));
  assert.ok(result.supportedChunkIds.includes(1));
  assert.ok(result.bestIntervals[0].startM >= 1 - 1e-8);
  const short = matchOffline(
    g,
    fixes(
      [
        [30, 0],
        [24, 0],
        [18, 0],
        [12, 0],
        [6, 0],
        [4, 0],
        [6, 0],
        [12, 0],
        [18, 0],
        [24, 0],
        [30, 0],
      ],
      3,
    ),
  );
  assert.ok(!short.supportedChunkIds.includes(1));
});
test('physical crossings without shared source nodes and real timing gaps are explicit route breaks', () => {
  const g = graph([
    edge('horizontal', 'a', 'b', [
      [0, 0],
      [100, 0],
    ]),
    edge('vertical', 'c', 'd', [
      [100, 0],
      [100, 100],
    ]),
  ]);
  const result = matchOffline(
    g,
    fixes(
      [
        [0, 0],
        [10, 0],
        [20, 0],
        [100, 70],
        [100, 80],
        [100, 90],
      ],
      3,
      4000,
    ),
  );
  assert.ok(result.breaks.some((b) => b.reason === 'disconnected'));
  assert.ok(result.segments.length >= 2);
  const connected = graph([
    edge('road', 'a', 'b', [
      [0, 0],
      [120, 0],
    ]),
  ]);
  const observations = fixes(
    [
      [0, 0],
      [15, 0],
      [30, 0],
      [90, 0],
      [105, 0],
      [120, 0],
    ],
    3,
    5000,
  );
  for (let n = 3; n < observations.length; n++) observations[n].timestampMs += 40000;
  const gap = matchOffline(connected, observations);
  assert.ok(gap.breaks.some((b) => b.reason === 'gap'));
  assert.ok(!gap.bestIntervals.some((i) => i.startM <= 30 && i.endM >= 90));
});
test('walking context can connect two roadway parts without becoming expected coverage', () => {
  const g = graph([
    edge('road-in', 'a', 'b', [
      [0, 0],
      [30, 0],
    ]),
    edge(
      'footpath',
      'b',
      'c',
      [
        [30, 0],
        [60, 0],
      ],
      false,
    ),
    edge('road-out', 'c', 'd', [
      [60, 0],
      [90, 0],
    ]),
  ]);
  const result = matchOffline(g, fixes(Array.from({ length: 31 }, (_, n) => [n * 3, 0])));
  assert.equal(result.segments.length, 1);
  assert.ok(result.bestIntervals.some((i) => !g.edges[i.edgeId - 1].required));
  assert.ok(result.bestRouteChunkIds.every((id) => g.chunks[id - 1].required));
  assert.ok(result.confidentChunkIds.every((id) => g.chunks[id - 1].required));
});
test('mocked, invalid and poor-accuracy observations break continuity; duplicates are not fresh votes', () => {
  const g = graph([
    edge('road', 'a', 'b', [
      [0, 0],
      [120, 0],
    ]),
  ]);
  for (const bad of [
    { ...fixes([[20, 0]])[0], timestampMs: 5000, mocked: true },
    { x: NaN, y: 0, accuracyM: 5, timestampMs: 5000 },
    { x: 20, y: 0, accuracyM: 30, timestampMs: 5000 },
  ]) {
    const observations = [
      { x: 0, y: 0, accuracyM: 5, timestampMs: 0 },
      bad,
      { x: 60, y: 0, accuracyM: 5, timestampMs: 10000 },
    ];
    const result = matchOffline(g, observations);
    assert.equal(result.segments.length, 2);
    assert.deepEqual(result.bestRouteChunkIds, []);
  }
  const stale = matchOffline(g, [
    { x: 0, y: 0, accuracyM: 5, timestampMs: 1000 },
    { x: 10, y: 0, accuracyM: 5, timestampMs: 1000 },
    { x: 15, y: 0, accuracyM: 5, timestampMs: 4000 },
  ]);
  assert.equal(stale.segments[0].observations, 2);
  assert.ok(stale.breaks.some((b) => b.reason === 'stale'));
});
test('direction constraints forbid wrong-way travel; routing does not create same-edge out-and-back', () => {
  const g = graph([
    {
      ...edge('road', 'a', 'b', [
        [0, 0],
        [120, 0],
      ]),
      backwardAllowed: false,
    },
  ]);
  const router = new OfflineRouter(g);
  assert.equal(
    router.between({ edgeId: 1, offsetM: 30 }, { edgeId: 1, offsetM: 10 }, 100).route,
    null,
  );
  const bidirectional = graph([
    edge('road', 'a', 'b', [
      [0, 0],
      [120, 0],
    ]),
  ]);
  const result = new OfflineRouter(bidirectional).between(
    { edgeId: 1, offsetM: 5 },
    { edgeId: 1, offsetM: 11 },
    40,
  );
  assert.equal(result.route?.lengthM, 6);
  assert.equal(result.tiedRoute, null);
});
test('equal-length distinct graph routes are not silently made confident', () => {
  const g = graph([
    edge('approach', 'a', 'b', [
      [-30, 0],
      [0, 0],
    ]),
    edge('upper', 'b', 'c', [
      [0, 0],
      [30, 10],
      [60, 0],
    ]),
    edge('lower', 'b', 'c', [
      [0, 0],
      [30, -10],
      [60, 0],
    ]),
    edge('departure', 'c', 'd', [
      [60, 0],
      [90, 0],
    ]),
  ]);
  const a = g.edges.find((e) => e.key === 'approach')!,
    b = g.edges.find((e) => e.key === 'departure')!;
  const result = new OfflineRouter(g).between(
    { edgeId: a.id, offsetM: 25 },
    { edgeId: b.id, offsetM: 5 },
    100,
  );
  assert.ok(result.route);
  assert.ok(result.tiedRoute);
  assert.notDeepEqual(result.route.intervals, result.tiedRoute.intervals);
});
test('budgets fail explicitly and never turn truncation into confident coverage', () => {
  const g = corner();
  assert.throws(
    () =>
      matchOffline(
        g,
        fixes([
          [0, 0],
          [3, 0],
          [6, 0],
        ]),
        { maxObservations: 2 },
      ),
    /budget/,
  );
  const capped = matchOffline(
    g,
    fixes([
      [59, 1],
      [60, 2],
      [60, 3],
    ]),
    { maxCandidates: 1 },
  );
  assert.ok(capped.breaks.some((b) => b.reason === 'candidate-budget'));
  assert.deepEqual(capped.confidentChunkIds, []);
  const exhausted = new OfflineRouter(g, 1).between(
    { edgeId: 1, offsetM: 20 },
    { edgeId: 2, offsetM: 20 },
    120,
  );
  assert.equal(exhausted.exhausted, true);
  assert.equal(exhausted.route, null);
});
test('interval consensus never unions competing roads or double counts repeated traversal', () => {
  assert.deepEqual(
    commonIntervals([[{ edgeId: 1, startM: 0, endM: 30 }], [{ edgeId: 2, startM: 0, endM: 30 }]]),
    [],
  );
  assert.deepEqual(
    commonIntervals([[{ edgeId: 1, startM: 0, endM: 30 }], [{ edgeId: 1, startM: 10, endM: 40 }]]),
    [{ edgeId: 1, startM: 10, endM: 30 }],
  );
  assert.deepEqual(
    unionIntervals([
      { edgeId: 1, startM: 30, endM: 0 },
      { edgeId: 1, startM: 10, endM: 40 },
    ]),
    [{ edgeId: 1, startM: 0, endM: 40 }],
  );
});

test('three equally short routes remain competing hypotheses rather than making a selected branch confident', () => {
  const g = graph([
    edge('start', 'a', 'b', [
      [-20, 0],
      [0, 0],
    ]),
    edge('arm-a', 'b', 'c', [
      [0, 0],
      [60, 0],
    ]),
    edge('arm-b', 'b', 'c', [
      [0, 0],
      [60, 0],
    ]),
    edge('arm-c', 'b', 'c', [
      [0, 0],
      [60, 0],
    ]),
    edge('finish', 'c', 'd', [
      [60, 0],
      [80, 0],
    ]),
  ]);
  const first = g.edges.find((e) => e.key === 'start')!,
    last = g.edges.find((e) => e.key === 'finish')!;
  const result = new OfflineRouter(g).between(
    { edgeId: first.id, offsetM: 15 },
    { edgeId: last.id, offsetM: 5 },
    100,
  );
  assert.equal(result.tiedRoutes.length, 2);
  assert.deepEqual(
    commonIntervals([result.route!.intervals, ...result.tiedRoutes.map((r) => r.intervals)]).filter(
      (i) => g.edges[i.edgeId - 1].key.startsWith('arm-'),
    ),
    [],
  );
});
test('offline matching is deterministic, does not mutate input observations and remains entirely outside Expo runtime imports', () => {
  const g = corner(),
    observations = fixes(
      [
        [20, 0],
        [30, 0],
        [40, 0],
        [50, 0],
        [60, 0],
        [60, 10],
        [60, 20],
        [60, 30],
        [60, 40],
        [60, 50],
      ],
      5,
      4000,
    );
  const before = JSON.stringify({ g, observations });
  assert.deepEqual(matchOffline(g, observations), matchOffline(g, observations));
  assert.equal(JSON.stringify({ g, observations }), before);
  const bootstrap = readFileSync(
    new URL('../apps/mobile/src/background-tasks.ts', import.meta.url),
    'utf8',
  );
  assert.ok(!bootstrap.includes('react'));
  const runtime = readFileSync(
    new URL('../apps/mobile/src/matching/live-hmm.ts', import.meta.url),
    'utf8',
  );
  assert.ok(runtime.includes('RollingMatcher'));
});

test('motion support works at a sparse seven-second watch cadence, not just dense phone cadence', () => {
  const g = graph([
    edge('road', 'a', 'b', [
      [0, 0],
      [120, 0],
    ]),
  ]);
  const observations = fixes(
    Array.from({ length: 13 }, (_, n) => [n * 10, 0]),
    5,
    7000,
  );
  const result = matchOffline(g, observations);
  assert.equal(result.segments.length, 1);
  assert.ok(result.supportedChunkIds.length >= 6);
  assert.ok(result.confidentChunkIds.length >= 6);
  assert.throws(() => matchOffline(g, observations, { maxLatticeArcs: 1 }), /lattice/);
});

test('routing ties beyond budget fail explicitly, and movement work is bounded even during long stationary capture', () => {
  const g = graph([
    edge('start', 'a', 'b', [
      [-20, 0],
      [0, 0],
    ]),
    ...Array.from({ length: 17 }, (_, n) =>
      edge('arm-' + n, 'b', 'c', [
        [0, 0],
        [60, 0],
      ]),
    ),
    edge('finish', 'c', 'd', [
      [60, 0],
      [80, 0],
    ]),
  ]);
  const first = g.edges.find((e) => e.key === 'start')!,
    last = g.edges.find((e) => e.key === 'finish')!;
  const result = new OfflineRouter(g).between(
    { edgeId: first.id, offsetM: 15 },
    { edgeId: last.id, offsetM: 5 },
    100,
  );
  assert.equal(result.exhausted, true);
  assert.equal(result.route, null);
  assert.deepEqual(result.tiedRoutes, []);
  const simple = graph([
    edge('road', 'a', 'b', [
      [0, 0],
      [120, 0],
    ]),
  ]);
  assert.throws(
    () =>
      matchOffline(simple, fixes(Array.from({ length: 30 }, () => [40, 0])), { maxMotionPairs: 1 }),
    /movement pair budget/,
  );
});
test('vehicle-like displacement and missing geometry are not force-joined into roadway coverage', () => {
  const g = graph([
    edge('road', 'a', 'b', [
      [0, 0],
      [120, 0],
    ]),
  ]);
  const jump = matchOffline(
    g,
    fixes(
      [
        [0, 0],
        [100, 0],
      ],
      5,
      1000,
    ),
  );
  assert.ok(jump.breaks.some((b) => b.reason === 'disconnected'));
  assert.deepEqual(jump.confidentChunkIds, []);
  const missing = matchOffline(
    g,
    fixes(
      [
        [0, 0],
        [10, 0],
        [50, 100],
        [90, 0],
        [100, 0],
      ],
      5,
      2000,
    ),
  );
  assert.ok(missing.breaks.some((b) => b.reason === 'no-candidate'));
  assert.ok(!missing.bestIntervals.some((i) => i.startM <= 10 && i.endM >= 90));
});

test('source-supported pedestrian connection removes fake terminal discontinuity without counting the cycleway', () => {
  const g = graph([
    edge(
      'cycleway-context',
      'p',
      'endpoint',
      [
        [0, -90],
        [0, 0],
      ],
      false,
    ),
    edge(
      'roadway',
      'endpoint',
      'junction',
      [
        [0, 0],
        [90, 0],
      ],
      true,
    ),
    edge(
      'unvisited',
      'junction',
      'other',
      [
        [90, 0],
        [90, 60],
      ],
      true,
    ),
  ]);
  const points: Point[] = [];
  for (let y = -84; y <= 0; y += 3) points.push([0, y]);
  for (let x = 3; x <= 84; x += 3) points.push([x, 0]);
  const result = matchOffline(g, fixes(points, 3, 2000));
  assert.equal(result.segments.length, 1);
  assert.deepEqual(result.breaks, []);
  const roadway = g.edges.find((e) => e.key === 'roadway')!,
    first = g.chunks.find((c) => c.edgeId === roadway.id && c.startM === 0)!;
  assert.ok(result.bestRouteChunkIds.includes(first.id));
  assert.ok(result.supportedChunkIds.includes(first.id));
  assert.ok(
    result.bestIntervals.some((i) => i.edgeId !== roadway.id && !g.edges[i.edgeId - 1].required),
  );
  assert.ok(
    result.bestRouteChunkIds.every((id) => g.edges[g.chunks[id - 1].edgeId - 1].key === 'roadway'),
  );
  // A geographic touch without the same source node remains disconnected: no proximity stitching.
  const disconnected = graph([
    edge(
      'cycleway-context',
      'p',
      'path-end',
      [
        [0, -90],
        [0, 0],
      ],
      false,
    ),
    edge(
      'roadway',
      'road-end',
      'junction',
      [
        [0, 0],
        [90, 0],
      ],
      true,
    ),
  ]);
  const broken = matchOffline(disconnected, fixes(points, 3, 2000));
  assert.ok(broken.breaks.some((b) => b.reason === 'disconnected'));
  assert.ok(!broken.bestIntervals.some((i) => i.edgeId === 2 && i.startM === 0 && i.endM >= 15));
});

test('requesting HMM avoiding witnesses does not change best route or confidence, and validates explicit budgets/selections', () => {
  const graph = corner(),
    observations = fixes(
      [
        [20, 0],
        [30, 0],
        [40, 0],
        [50, 0],
        [60, 0],
        [60, 10],
        [60, 20],
        [60, 30],
        [60, 40],
        [60, 50],
      ],
      5,
      4000,
    );
  const before = matchOffline(graph, observations),
    outgoing = graph.edges.find((e) => e.key === 'outgoing')!;
  const piece = graph.chunks.find((c) => c.edgeId === outgoing.id && c.startM === 0)!;
  const after = matchOffline(graph, observations, {}, [piece.id]);
  for (const key of [
    'bestRouteChunkIds',
    'supportedChunkIds',
    'confidentChunkIds',
    'trajectoryConfidentChunkIds',
    'bestIntervals',
    'trajectoryConfidentIntervals',
    'breaks',
  ] as const)
    assert.deepEqual(after[key], before[key]);
  assert.equal(after.segments[0].avoidingWitnesses.length, 1);
  assert.equal(before.segments[0].avoidingWitnesses.length, 0);
  assert.throws(() => matchOffline(graph, observations, {}, [piece.id, piece.id]), /selection/);
  assert.throws(() => matchOffline(graph, observations, {}, [999]), /selection/);
  assert.throws(
    () => matchOffline(graph, observations, { maxWitnessWork: 1 }, [piece.id]),
    /witness budget/,
  );
});
