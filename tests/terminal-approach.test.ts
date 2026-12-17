import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGraph } from '../packages/graph-codec/src/index.ts';
import type { ImportInput, GraphPackage, Point } from '../packages/graph-codec/src/types.ts';
import { Matcher } from '../packages/matcher/src/index.ts';
import { TerminalApproach } from '../packages/matcher/src/terminal-approach.ts';
const binding = { walkId: 'synthetic-terminal', graphFingerprint: 'a'.repeat(64) };
const fix = (x: number, y: number, timestampMs: number, accuracyM = 5) => ({
  x,
  y,
  timestampMs,
  accuracyM,
});
function graph(endpoint: 'start' | 'end' = 'start', parallelY = -20): GraphPackage {
  const input = JSON.parse(
    readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
  ) as ImportInput;
  input.edges = [
    {
      ...input.edges[0],
      key: 'roadway',
      from: 'road-a',
      to: 'road-b',
      geometry:
        endpoint === 'start'
          ? [
              [0, 0],
              [60, 0],
            ]
          : [
              [-60, 0],
              [0, 0],
            ],
      startKind: endpoint === 'start' ? 'dead-end' : 'boundary',
      endKind: endpoint === 'end' ? 'dead-end' : 'boundary',
      required: true,
    },
    {
      ...input.edges[0],
      key: 'context',
      from: 'path-c',
      to: 'path-d',
      geometry: [
        [-20, parallelY],
        [20, parallelY],
      ],
      startKind: 'context',
      endKind: 'context',
      required: false,
    },
  ];
  return buildGraph(input);
}
const approachPoints: [[number, number], ...[number, number][]] = [
  [0, -18],
  [0, -14],
  [0, -10],
  [0, -7],
  [0, -4],
  [0, -2.5],
];
function approach(matcher: Matcher) {
  for (const [n, [x, y]] of approachPoints.entries()) matcher.ingest(fix(x, y, n * 2000));
}
function departure(matcher: Matcher, sign = 1, start = 12000) {
  for (const [n, x] of [3, 6, 10, 14, 18, 22, 26].entries())
    matcher.ingest(fix(x * sign, 0, start + n * 2000));
}
function terminalId(g: GraphPackage) {
  return g.chunks.find((chunk) => chunk.required && chunk.terminalAt !== null)!.id;
}
test('coherent approach from disconnected context observes endpoint but confirms only after lagged roadway departure', () => {
  const g = graph(),
    m = new Matcher(g, binding);
  approach(m);
  assert.deepEqual(m.checkpoint(binding).confirmedChunkIds, []);
  assert.deepEqual(m.checkpoint(binding).terminalArrivals, []);
  m.ingest(fix(3, 0, 12000));
  m.ingest(fix(6, 0, 14000));
  assert.deepEqual(m.checkpoint(binding).terminalArrivals, []);
  m.ingest(fix(10, 0, 16000));
  m.ingest(fix(14, 0, 18000));
  m.ingest(fix(18, 0, 20000));
  m.ingest(fix(22, 0, 22000));
  const checkpoint = m.checkpoint(binding),
    road = g.edges.find((edge) => edge.required)!;
  assert.deepEqual(checkpoint.terminalArrivals, [{ edgeId: road.id, endpoint: 'start' }]);
  assert.ok(checkpoint.confirmedChunkIds.includes(terminalId(g)));
  assert.ok(
    checkpoint.confirmedIntervals.every((interval) => g.edges[interval.edgeId - 1].required),
  );
  assert.ok(checkpoint.confirmedIntervals.some((interval) => interval.startM === 0));
  assert.deepEqual(
    Matcher.restore(g, binding, checkpoint).stop().confirmedChunkIds,
    m.stop().confirmedChunkIds,
  );
});
test('endpoint-observation evidence supports opposite geometry direction without inventing arrival at the other end', () => {
  const g = graph('end'),
    m = new Matcher(g, binding);
  approach(m);
  departure(m, -1);
  const state = m.checkpoint(binding);
  assert.ok(state.confirmedChunkIds.includes(terminalId(g)));
  assert.deepEqual(state.terminalArrivals, [
    { edgeId: g.edges.find((edge) => edge.required)!.id, endpoint: 'end' },
  ]);
});
test('single close fix and departure alone do not claim arrival', () => {
  const g = graph();
  for (const points of [
    [[0, -2.5]],
    [[0, 0]],
    [
      [0, -4],
      [0, -2.5],
    ],
  ]) {
    const m = new Matcher(g, binding);
    for (const [n, [x, y]] of points.entries()) m.ingest(fix(x, y, n * 2000));
    departure(m);
    assert.ok(!m.stop().confirmedChunkIds.includes(terminalId(g)));
  }
});
test('tangent pass and mapped nearby parallel footpath remain non-covered', () => {
  const g = graph('start', 2);
  const m = new Matcher(g, binding);
  for (const [n, x] of [-15, -10, -7, -4, 0, 4, 7, 10, 15].entries()) m.ingest(fix(x, 2, n * 2000));
  assert.deepEqual(m.stop().confirmedChunkIds, []);
  const tracker = new TerminalApproach();
  let touch = false;
  for (const [n, x] of [-10, -7, -4, 0, 4, 7, 10].entries())
    touch ||= tracker.observe(g, fix(x, 2, n * 2000)) !== null;
  assert.equal(touch, false);
});
test('early turnback, lateral pass outside the tight endpoint radius and stationary jitter do not confirm terminal', () => {
  const g = graph();
  for (const points of [
    [
      [30, 0],
      [20, 0],
      [10, 0],
      [5, 0],
      [4, 0],
      [5, 0],
      [10, 0],
      [20, 0],
      [30, 0],
    ],
    [
      [0, -10],
      [0, -7],
      [0, -4],
      [0, 4],
      [0, 7],
      [0, 10],
    ],
    [
      [1, 0],
      [2, 0],
      [1, 0],
      [2, 0],
      [1, 0],
      [2, 0],
      [1, 0],
      [2, 0],
    ],
  ]) {
    const m = new Matcher(g, binding);
    for (const [n, [x, y]] of points.entries()) m.ingest(fix(x, y, n * 2000));
    assert.ok(!m.stop().confirmedChunkIds.includes(terminalId(g)));
  }
  const tracker = new TerminalApproach();
  for (const [n, y] of [-10, -7, -4.1].entries())
    assert.equal(tracker.observe(g, fix(0, y, n * 2000)), null);
});
test('Stop and context recreation drop unconfirmed endpoint observations; checkpoints contain no new raw fields', () => {
  const g = graph(),
    m = new Matcher(g, binding);
  approach(m);
  const state = m.checkpoint(binding);
  assert.ok(
    !/terminalTouch|terminalApproach|tangent|"x"|"y"|observations/.test(JSON.stringify(state)),
  );
  assert.deepEqual(m.stop().confirmedChunkIds, []);
  assert.deepEqual(m.checkpoint(binding).terminalArrivals, []);
  assert.throws(() => m.ingest(fix(6, 0, 14000)), /stopped/);
  const restored = Matcher.restore(g, binding, state);
  departure(restored);
  assert.ok(!restored.stop().confirmedChunkIds.includes(terminalId(g)));
});
test('gap, invalid/mocked/poor observations and bounded expiry invalidate pending terminal evidence', () => {
  const g = graph();
  for (const interruption of [
    fix(0, NaN, 11000),
    { ...fix(0, -2, 11000), mocked: true },
    fix(0, -2, 11000, 21),
    fix(0, -2, 11000, 11),
  ]) {
    const m = new Matcher(g, binding);
    approach(m);
    m.ingest(interruption);
    departure(m);
    assert.ok(!m.stop().confirmedChunkIds.includes(terminalId(g)));
  }
  for (const start of [27000, 45000]) {
    const m = new Matcher(g, binding);
    approach(m);
    departure(m, 1, start);
    assert.ok(!m.stop().confirmedChunkIds.includes(terminalId(g)));
  }
});
test('stale/duplicate close observations cannot manufacture the required approach evidence', () => {
  const g = graph(),
    m = new Matcher(g, binding);
  m.ingest(fix(0, -7, 0));
  m.ingest(fix(0, -2.5, 2000));
  for (let n = 0; n < 10; n++) assert.equal(m.ingest(fix(0, -2.5, 2000)).rejection, 'stale');
  departure(m);
  assert.ok(!m.stop().confirmedChunkIds.includes(terminalId(g)));
});
test('terminal disallowed arrival direction and exhausted candidate budget do not bypass safety', () => {
  const g = graph(),
    input = {
      ...g,
      edges: g.edges.map((edge) => ({
        ...edge,
        backwardAllowed: edge.required ? false : edge.backwardAllowed,
      })),
    };
  const one = buildGraph(input),
    tracker = new TerminalApproach();
  for (const [n, [x, y]] of approachPoints.entries())
    assert.equal(tracker.observe(one, fix(x, y, n * 2000)), null);
  const crowded = buildGraph({
    ...g,
    edges: [
      ...g.edges,
      ...Array.from({ length: 8 }, (_, n) => ({
        ...g.edges[0],
        key: 'crowded-' + n,
        from: 'crowd-' + n + 'a',
        to: 'crowd-' + n + 'b',
        geometry: [
          [-20, -10 - n],
          [20, -10 - n],
        ] as Point[],
        required: false,
        startKind: 'context' as const,
        endKind: 'context' as const,
      })),
    ],
  });
  const crowdedTracker = new TerminalApproach();
  for (const [n, [x, y]] of approachPoints.entries())
    assert.equal(crowdedTracker.observe(crowded, fix(x, y, n * 2000)), null);
});

test('stationary repeats and unrealistically compressed approach observations do not bypass arrival confidence', () => {
  const g = graph();
  for (const samples of [
    [fix(0, -7, 0), fix(0, -2.5, 2000), fix(0, -2.5, 4000), fix(0, -2.5, 6000)],
    [fix(0, -10, 0), fix(0, -7, 100), fix(0, -2.5, 200)],
  ]) {
    const tracker = new TerminalApproach();
    for (const sample of samples) assert.equal(tracker.observe(g, sample), null);
  }
});

test('approach component itself rejects invalid input and never counts stale samples as new evidence', () => {
  const g = graph(),
    tracker = new TerminalApproach();
  tracker.observe(g, fix(0, -7, 0));
  tracker.observe(g, fix(0, -4, 2000));
  assert.equal(tracker.observe(g, fix(0, -2.5, 2000)), null);
  assert.equal(tracker.observe(g, fix(0, -2.5, 1000)), null);
  assert.notEqual(tracker.observe(g, fix(0, -2.5, 4000)), null);
  for (const invalid of [
    fix(NaN, 0, 0),
    fix(0, NaN, 0),
    fix(0, -2.5, NaN),
    fix(0, -2.5, 0, Infinity),
    fix(0, -2.5, 0, 0),
    { ...fix(0, -2.5, 0), mocked: true },
  ])
    assert.equal(tracker.observe(g, invalid), null);
});
