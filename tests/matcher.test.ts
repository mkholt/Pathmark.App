import { pointAt } from '../packages/graph-codec/src/geometry.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGraph } from '../packages/graph-codec/src/index.ts';
import type { GraphPackage, ImportInput } from '../packages/graph-codec/src/types.ts';
import { Matcher } from '../packages/matcher/src/index.ts';
import { routesBetween } from '../packages/matcher/src/routes.ts';
import { pendingPieces } from '../packages/contracts/src/contribution.ts';
const input = (): ImportInput =>
  JSON.parse(
    readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
  );
function straight(): GraphPackage {
  const i = input();
  i.edges = [
    {
      ...i.edges[0],
      geometry: [
        [0, 0],
        [120, 0],
      ],
      from: 'a',
      to: 'b',
      startKind: 'boundary',
      endKind: 'boundary',
    },
  ];
  return buildGraph(i);
}
function fix(x: number, y = 0, t = 0, accuracyM = 5) {
  return { x, y, accuracyM, timestampMs: t };
}
test('three-fix lag, interval union and stop discard the tentative tail', () => {
  const m = new Matcher(straight());
  assert.deepEqual(m.ingest(fix(0, 0, 0)).newChunkIds, []);
  assert.deepEqual(m.ingest(fix(15, 0, 5000)).newChunkIds, []);
  assert.deepEqual(m.ingest(fix(30, 0, 10000)).newChunkIds, [1]);
  assert.deepEqual(m.stop().confirmedChunkIds, [1]);
  assert.throws(() => m.ingest(fix(45, 0, 15000)), /stopped/);
});
test('parallel roads at equal distance abstain instead of colouring both', () => {
  const i = input();
  i.edges = i.edges.slice(0, 2);
  const g = buildGraph(i),
    m = new Matcher(g);
  for (let n = 0; n < 6; n++)
    assert.equal(m.ingest(fix(600000 + n * 15, 6250010, n * 5000)).rejection, 'ambiguous');
  assert.deepEqual(m.stop().confirmedChunkIds, []);
});
test('unambiguous parallel-road traversal leaves unvisited neighbour empty', () => {
  const i = input();
  i.edges = i.edges.slice(0, 2);
  const g = buildGraph(i),
    m = new Matcher(g);
  for (let n = 0; n < 7; n++) m.ingest(fix(600000 + n * 15, 6250000, n * 5000));
  const confirmed = m.stop().confirmedChunkIds;
  assert.ok(confirmed.length >= 4);
  assert.ok(confirmed.every((id) => g.edges[g.chunks[id - 1].edgeId - 1].key === 'main'));
});
test('stationary jitter never marks chunks', () => {
  const m = new Matcher(straight());
  for (let n = 0; n < 30; n++) m.ingest(fix(20 + (n % 2), 0, n * 3000));
  assert.deepEqual(m.stop().confirmedChunkIds, []);
});
test('stale, invalid, inaccurate and mocked fixes cannot advance progress', () => {
  const m = new Matcher(straight());
  m.ingest(fix(0, 0, 0));
  m.ingest(fix(15, 0, 5000));
  assert.equal(m.ingest(fix(100, 0, 5000)).rejection, 'stale');
  assert.equal(m.ingest(fix(100, 0, 6000, 21)).rejection, 'poor-accuracy');
  assert.deepEqual(m.ingest(fix(30, 0, 10000)).confirmedChunkIds, [1]);
  assert.equal(m.ingest({ ...fix(45, 0, 15000), mocked: true }).rejection, 'mocked');
  assert.equal(m.ingest(fix(NaN, 0, 16000)).rejection, 'invalid-fix');
});
test('GPS gap resets the anchor and cannot bridge uncovered road', () => {
  const m = new Matcher(straight());
  m.ingest(fix(0, 0, 0));
  m.ingest(fix(15, 0, 5000));
  assert.equal(m.ingest(fix(75, 0, 40000)).rejection, 'gap');
  m.ingest(fix(90, 0, 45000));
  m.ingest(fix(105, 0, 50000));
  assert.deepEqual(m.stop().confirmedChunkIds, [6]);
});
test('long inaccurate run breaks continuity, not just the next accepted gap', () => {
  const m = new Matcher(straight());
  m.ingest(fix(0, 0, 0));
  m.ingest(fix(15, 0, 5000));
  m.ingest(fix(30, 0, 20000, 100));
  m.ingest(fix(50, 0, 40000, 100));
  m.ingest(fix(75, 0, 45000));
  m.ingest(fix(90, 0, 50000));
  assert.deepEqual(m.stop().confirmedChunkIds, []);
});
test('vehicle-like transition and off-graph observations abstain', () => {
  const m = new Matcher(straight());
  m.ingest(fix(0, 0, 0));
  assert.equal(m.ingest(fix(100, 0, 1000)).rejection, 'impossible-transition');
  assert.equal(m.ingest(fix(20, 100, 5000)).rejection, 'no-candidate');
});
test('short terminal piece requires confirmed directional arrival; departure alone is not enough', () => {
  const i = input();
  i.edges = [
    {
      ...i.edges[2],
      from: 'a',
      to: 'b',
      geometry: [
        [0, 0],
        [8, 0],
      ],
    },
  ];
  const g = buildGraph(i);
  const arriving = new Matcher(g);
  arriving.ingest(fix(0, 0, 0));
  arriving.ingest(fix(8, 0, 5000));
  assert.deepEqual(arriving.ingest(fix(0, 0, 10000)).confirmedChunkIds, [1]);
  const leaving = new Matcher(g);
  leaving.ingest(fix(8, 0, 0));
  leaving.ingest(fix(0, 0, 5000));
  assert.deepEqual(leaving.ingest(fix(8, 0, 10000)).confirmedChunkIds, []);
});
test('topology respects disconnected geometric crossings and walking direction', () => {
  const i = input();
  i.edges = [
    {
      ...i.edges[0],
      geometry: [
        [0, 0],
        [30, 0],
      ],
      from: 'a',
      to: 'b',
      endKind: 'junction',
    },
    {
      ...i.edges[1],
      geometry: [
        [15, -15],
        [15, 15],
      ],
      from: 'c',
      to: 'd',
    },
  ];
  const g = buildGraph(i);
  assert.equal(
    routesBetween(g, { edgeId: 1, offsetM: 10 }, { edgeId: 2, offsetM: 10 }, 100).routes.length,
    0,
  );
  i.edges[0].backwardAllowed = false;
  const one = buildGraph(i);
  assert.equal(
    routesBetween(one, { edgeId: 1, offsetM: 20 }, { edgeId: 1, offsetM: 10 }, 100).routes.length,
    0,
  );
});
test('shared junction route spans edge IDs without a fictitious straight line', () => {
  const i = input();
  i.edges = [
    {
      ...i.edges[0],
      geometry: [
        [0, 0],
        [30, 0],
      ],
      from: 'a',
      to: 'b',
      endKind: 'junction',
    },
    {
      ...i.edges[2],
      geometry: [
        [30, 0],
        [30, 8],
      ],
      from: 'b',
      to: 'c',
    },
  ];
  const g = buildGraph(i);
  const found = routesBetween(g, { edgeId: 1, offsetM: 20 }, { edgeId: 2, offsetM: 8 }, 100);
  assert.ok(found.routes.some((r) => r.lengthM === 18 && r.intervals.length === 2));
});
test('route-search exhaustion is explicit and never supplies a partial answer', () => {
  const g = straight(),
    r = routesBetween(g, { edgeId: 1, offsetM: 0 }, { edgeId: 1, offsetM: 15 }, 100, 0);
  assert.equal(r.exhausted, true);
  assert.deepEqual(r.routes, []);
});
test('context never contributes and per-walk state never accumulates across sessions', () => {
  const i = input();
  i.edges = [
    {
      ...i.edges[0],
      geometry: [
        [0, 0],
        [120, 0],
      ],
      endKind: 'boundary',
      required: false,
    },
  ];
  const m = new Matcher(buildGraph(i));
  for (let n = 0; n < 5; n++) m.ingest(fix(n * 15, 0, n * 5000));
  assert.deepEqual(m.stop().confirmedChunkIds, []);
  const a = new Matcher(straight()),
    b = new Matcher(straight());
  a.ingest(fix(0, 0, 0));
  a.ingest(fix(15, 0, 5000));
  b.ingest(fix(15, 0, 0));
  b.ingest(fix(30, 0, 5000));
  assert.deepEqual(a.stop().confirmedChunkIds, []);
  assert.deepEqual(b.stop().confirmedChunkIds, []);
});
test('IDs-only local pending payload cannot copy coordinates or duplicate IDs', () => {
  assert.deepEqual(pendingPieces([2, 1, 2]), { schemaVersion: 1, chunkIds: [1, 2] });
  assert.throws(() => pendingPieces([-1]));
  assert.throws(() => pendingPieces([1.5]));
  assert.ok(
    !/latitude|longitude|accuracy|timestamp|"x"|"y"/.test(JSON.stringify(pendingPieces([1]))),
  );
});

test('nearby arms of the same unsimplified edge remain distinct ambiguous offsets', () => {
  const i = input();
  i.edges = [
    {
      ...i.edges[0],
      geometry: [
        [0, 0],
        [30, 0],
        [30, 10],
        [0, 10],
      ],
      from: 'a',
      to: 'b',
      endKind: 'boundary',
    },
  ];
  const m = new Matcher(buildGraph(i));
  assert.equal(m.ingest(fix(5, 5, 0)).rejection, 'ambiguous');
  assert.deepEqual(m.stop().confirmedChunkIds, []);
});

test('endpoint floating-point noise collapses only duplicate routes, not meaningful reversals', () => {
  const g = straight();
  const tiny = routesBetween(g, { edgeId: 1, offsetM: 2e-10 }, { edgeId: 1, offsetM: 15 }, 40);
  assert.equal(tiny.routes.length, 1);
  const real = routesBetween(g, { edgeId: 1, offsetM: 0.01 }, { edgeId: 1, offsetM: 15 }, 40);
  assert.equal(real.routes.length, 2);
});

test('synthetic dense centreline probes improve synthetic roads without marking other roads', () => {
  const graph = JSON.parse(
    readFileSync(new URL('../tests/fixtures/maps/synthetic-matcher.json', import.meta.url), 'utf8'),
  ).graph as GraphPackage;
  for (const key of ['side-road', 'parallel-road']) {
    const edge = graph.edges.find((e) => e.key === key)!,
      edgeId = edge.id,
      matcher = new Matcher(graph);
    let timestamp = 0;
    for (let offset = 0; offset < edge.lengthM; offset += 3) {
      const [x, y] = pointAt(edge.geometry, offset);
      matcher.ingest({ x, y, accuracyM: 5, timestampMs: timestamp });
      timestamp += 2000;
    }
    const confirmed = matcher.stop().confirmedChunkIds;
    assert.ok(confirmed.length >= 6);
    assert.ok(confirmed.every((id) => graph.chunks[id - 1].edgeId === edgeId));
  }
});

test('bounded corner hypotheses confirm shared traversal without marking an unvisited continuation', () => {
  const i = input();
  i.edges = [
    {
      ...i.edges[0],
      key: 'in',
      from: 'a',
      to: 'b',
      geometry: [
        [0, 0],
        [60, 0],
      ],
      startKind: 'boundary',
      endKind: 'junction',
    },
    {
      ...i.edges[0],
      key: 'out',
      from: 'b',
      to: 'c',
      geometry: [
        [60, 0],
        [60, 60],
      ],
      startKind: 'junction',
      endKind: 'boundary',
    },
    {
      ...i.edges[0],
      key: 'unvisited',
      from: 'b',
      to: 'd',
      geometry: [
        [60, 0],
        [120, 0],
      ],
      startKind: 'junction',
      endKind: 'boundary',
    },
  ];
  const g = buildGraph(i),
    m = new Matcher(g);
  for (const [n, [x, y]] of [
    [30, 0],
    [40, 0],
    [50, 0],
    [55, 0],
    [59, 0],
    [60, 3],
    [60, 8],
    [60, 15],
    [60, 25],
    [60, 35],
    [60, 45],
    [60, 55],
  ].entries())
    m.ingest(fix(x, y, n * 2000));
  const result = m.stop().confirmedChunkIds;
  assert.ok(result.some((id) => g.chunks[id - 1].edgeId === 1 && g.chunks[id - 1].endM === 60));
  assert.ok(result.every((id) => g.edges[g.chunks[id - 1].edgeId - 1].key !== 'unvisited'));
});
test('terminal approach tolerates at most two metres after directional confirmation, not early turnback or jitter', () => {
  const i = input();
  i.edges = [
    {
      ...i.edges[0],
      geometry: [
        [0, 0],
        [120, 0],
      ],
      from: 'a',
      to: 'b',
      startKind: 'dead-end',
      endKind: 'boundary',
    },
  ];
  const g = buildGraph(i);
  const run = (offsets: number[]) => {
    const m = new Matcher(g);
    for (const [n, x] of offsets.entries()) m.ingest(fix(x, 0, n * 2000));
    return m.stop().confirmedChunkIds;
  };
  assert.ok(run([30, 20, 10, 5, 2, 5, 10, 20, 30]).includes(1));
  assert.ok(!run([30, 20, 10, 5, 4, 5, 10, 20, 30]).includes(1));
  assert.deepEqual(run([1, 2, 1, 2, 1, 2, 1, 2]), []);
});
test('Stop and restored checkpoints discard unresolved hypotheses rather than persisting raw branch anchors', () => {
  const i = input();
  i.edges = i.edges.slice(0, 2);
  const g = buildGraph(i),
    binding = { walkId: 'ambiguous-test', graphFingerprint: 'a'.repeat(64) },
    m = new Matcher(g, binding);
  m.ingest(fix(600010, 6250010, 10000));
  m.ingest(fix(600020, 6250010, 12000));
  const checkpoint = m.checkpoint(binding);
  assert.ok(!/hypotheses|forks|anchor|"x"|"y"/.test(JSON.stringify(checkpoint)));
  assert.deepEqual(m.stop().confirmedChunkIds, []);
  assert.deepEqual(Matcher.restore(g, binding, checkpoint).stop().confirmedChunkIds, []);
});

test('single-edge forward travel does not invent endpoint reversal, but observed turnback still confirms arrival', () => {
  const i = input();
  i.edges = [
    {
      ...i.edges[0],
      geometry: [
        [0, 0],
        [120, 0],
      ],
      from: 'a',
      to: 'b',
      startKind: 'dead-end',
      endKind: 'boundary',
    },
  ];
  const g = buildGraph(i);
  const departure = new Matcher(g);
  for (const [n, x] of [5, 11, 20, 30].entries()) departure.ingest(fix(x, 0, n * 2000));
  assert.deepEqual(
    departure.checkpoint({ walkId: 'departure', graphFingerprint: 'a'.repeat(64) })
      .terminalArrivals,
    [],
  );
  assert.ok(!departure.stop().confirmedChunkIds.includes(1));
  const reversal = new Matcher(g);
  for (const [n, x] of [30, 20, 10, 5, 2, 5, 10, 20, 30].entries())
    reversal.ingest(fix(x, 0, n * 2000));
  assert.ok(reversal.stop().confirmedChunkIds.includes(1));
});
