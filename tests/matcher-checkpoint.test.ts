import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGraph } from '../packages/graph-codec/src/index.ts';
import type { ImportInput } from '../packages/graph-codec/src/types.ts';
import { Matcher } from '../packages/matcher/src/index.ts';
import { validateMatcherCheckpoint } from '../packages/matcher/src/checkpoint.ts';
const binding = { walkId: 'synthetic-walk-1', graphFingerprint: 'a'.repeat(64) };
function graph(terminal = false, required = true) {
  const input = JSON.parse(
    readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
  ) as ImportInput;
  input.edges = [
    {
      ...input.edges[0],
      geometry: [
        [0, 0],
        [terminal ? 8 : 120, 0],
      ],
      from: 'a',
      to: 'b',
      startKind: 'boundary',
      endKind: terminal ? 'dead-end' : 'boundary',
      required,
    },
  ];
  return buildGraph(input);
}
const fix = (x: number, timestampMs: number) => ({ x, y: 0, accuracyM: 5, timestampMs });
function progressed() {
  const g = graph(),
    m = new Matcher(g, binding);
  for (let n = 0; n < 4; n++) m.ingest(fix(n * 15, n * 5000));
  return { g, m, state: m.checkpoint(binding) };
}
test('checkpoint round-trip preserves confirmations, loses tentative tail and rejects replayed fixes', () => {
  const { g, state } = progressed();
  assert.deepEqual(state.confirmedChunkIds, [1, 2]);
  const m = Matcher.restore(g, binding, JSON.parse(JSON.stringify(state)));
  assert.deepEqual(m.checkpoint(binding), state);
  assert.equal(m.ingest(fix(45, 15000)).rejection, 'stale');
  assert.equal(m.ingest(fix(15, 5000)).rejection, 'stale');
  assert.deepEqual(m.ingest(fix(90, 20000)).newChunkIds, []);
  assert.deepEqual(m.ingest(fix(105, 25000)).newChunkIds, []);
  assert.deepEqual(m.ingest(fix(120, 30000)).newChunkIds, [7]);
  assert.deepEqual(m.stop().confirmedChunkIds, [1, 2, 7]);
});
test('checkpoint data is detached and contains no raw position/candidate/tentative buffers', () => {
  const { m, state } = progressed();
  assert.deepEqual(
    Object.keys(state).sort(),
    [
      'schemaVersion',
      'algorithmVersion',
      'walkId',
      'graphFingerprint',
      'confirmedIntervals',
      'terminalArrivals',
      'confirmedChunkIds',
      'lastSeenTimestampMs',
      'sealed',
    ].sort(),
  );
  assert.ok(
    !/"(x|y|latitude|longitude|accuracyM|anchor|fix|tentative|candidates)"/.test(
      JSON.stringify(state),
    ),
  );
  state.confirmedIntervals[0].endM = 119;
  state.confirmedChunkIds.push(8);
  assert.deepEqual(m.checkpoint(binding).confirmedChunkIds, [1, 2]);
  assert.equal(m.checkpoint(binding).confirmedIntervals[0].endM, 30);
});
test('Stop seals checkpoints; restored walks reject late fixes; new walks start empty', () => {
  const { g, m } = progressed();
  m.stop();
  const state = m.checkpoint(binding);
  assert.equal(state.sealed, true);
  const restored = Matcher.restore(g, binding, state);
  assert.throws(() => restored.ingest(fix(60, 20000)), /stopped/);
  assert.deepEqual(restored.checkpoint(binding), state);
  const next = new Matcher(g, { ...binding, walkId: 'next-walk' });
  assert.deepEqual(next.checkpoint({ ...binding, walkId: 'next-walk' }).confirmedChunkIds, []);
});
test('checkpoints cannot be restored or rebound under another walk, graph or algorithm', () => {
  const { g, m, state } = progressed();
  for (const change of [{ walkId: 'next-walk' }, { graphFingerprint: 'b'.repeat(64) }]) {
    assert.throws(() => Matcher.restore(g, { ...binding, ...change }, state), /binding/);
    assert.throws(() => m.checkpoint({ ...binding, ...change }), /rebind/);
  }
  assert.throws(() => Matcher.restore(g, binding, { ...state, algorithmVersion: 'future' }));
  assert.throws(() => Matcher.restore(g, binding, { ...state, schemaVersion: 2 }));
});
test('strict checkpoint validation rejects corrupted progress and hidden raw-fix fields', () => {
  const { g, state } = progressed();
  for (const bad of [
    { ...state, confirmedChunkIds: [8] },
    { ...state, confirmedChunkIds: [1, 1, 2] },
    { ...state, anchor: { x: 1, y: 2 } },
    { ...state, lastSeenTimestampMs: null },
    { ...state, lastSeenTimestampMs: Infinity },
    { ...state, confirmedIntervals: [{ edgeId: 999, startM: 0, endM: 30 }] },
    { ...state, confirmedIntervals: [{ edgeId: 1, startM: -1, endM: 30 }] },
    { ...state, confirmedIntervals: [{ edgeId: 1, startM: 0, endM: 121 }] },
    { ...state, confirmedIntervals: [{ edgeId: 1, startM: 0, endM: 30, x: 7 }] },
    {
      ...state,
      confirmedIntervals: [
        { edgeId: 1, startM: 0, endM: 15 },
        { edgeId: 1, startM: 15, endM: 30 },
      ],
    },
    { ...state, terminalArrivals: [{ edgeId: 1, endpoint: 'end' }] },
  ])
    assert.throws(() => validateMatcherCheckpoint(g, binding, bad));
});
test('confirmed directional terminal evidence survives restoration, but departure is not arrival', () => {
  const g = graph(true),
    arriving = new Matcher(g, binding);
  arriving.ingest(fix(0, 0));
  arriving.ingest(fix(8, 5000));
  arriving.ingest(fix(0, 10000));
  const state = arriving.checkpoint(binding);
  assert.deepEqual(state.terminalArrivals, [{ edgeId: 1, endpoint: 'end' }]);
  assert.deepEqual(Matcher.restore(g, binding, state).stop().confirmedChunkIds, [1]);
  const leaving = new Matcher(g, binding);
  leaving.ingest(fix(8, 0));
  leaving.ingest(fix(0, 5000));
  leaving.ingest(fix(8, 10000));
  assert.deepEqual(leaving.checkpoint(binding).confirmedChunkIds, []);
  assert.deepEqual(leaving.checkpoint(binding).terminalArrivals, []);
  assert.throws(() => Matcher.restore(g, binding, { ...state, terminalArrivals: [] }));
});
test('context traversal is not persisted as local confirmed progress', () => {
  const g = graph(false, false),
    m = new Matcher(g, binding);
  for (let n = 0; n < 4; n++) m.ingest(fix(n * 15, n * 5000));
  assert.deepEqual(m.checkpoint(binding).confirmedIntervals, []);
  assert.deepEqual(m.checkpoint(binding).confirmedChunkIds, []);
  assert.throws(() =>
    Matcher.restore(g, binding, {
      ...m.checkpoint(binding),
      confirmedIntervals: [{ edgeId: 1, startM: 0, endM: 30 }],
    }),
  );
});
test('empty checkpoints round-trip and real gaps still abstain without erasing confirmations', () => {
  const g = graph(),
    empty = new Matcher(g, binding).checkpoint(binding);
  assert.equal(empty.lastSeenTimestampMs, null);
  assert.deepEqual(Matcher.restore(g, binding, empty).checkpoint(binding), empty);
  const { m } = progressed();
  assert.equal(m.ingest(fix(105, 60000)).rejection, 'gap');
  assert.deepEqual(m.checkpoint(binding).confirmedChunkIds, [1, 2]);
});

test('confirmed partial intervals survive restoration and combine only with newly confirmed traversal', () => {
  const g = graph(),
    m = new Matcher(g, binding);
  m.ingest(fix(0, 0));
  m.ingest(fix(8, 5000));
  m.ingest(fix(16, 10000));
  const state = m.checkpoint(binding);
  assert.deepEqual(state.confirmedChunkIds, []);
  assert.deepEqual(state.confirmedIntervals, [{ edgeId: 1, startM: 0, endM: 8 }]);
  const restored = Matcher.restore(g, binding, state);
  restored.ingest(fix(8, 15000));
  restored.ingest(fix(15, 20000));
  assert.deepEqual(restored.ingest(fix(22, 25000)).newChunkIds, [1]);
  assert.deepEqual(restored.checkpoint(binding).confirmedIntervals, [
    { edgeId: 1, startM: 0, endM: 15 },
  ]);
});
test('isolated terminal piece retains one arrival across restoration and still requires the other', () => {
  const g = graph(true);
  g.edges[0].startKind = 'dead-end';
  g.chunks[0].terminalAt = 'both';
  const m = new Matcher(g, binding);
  m.ingest(fix(0, 0));
  m.ingest(fix(8, 5000));
  m.ingest(fix(0, 10000));
  const state = m.checkpoint(binding);
  assert.deepEqual(state.confirmedChunkIds, []);
  assert.deepEqual(state.terminalArrivals, [{ edgeId: 1, endpoint: 'end' }]);
  const restored = Matcher.restore(g, binding, state);
  restored.ingest(fix(8, 15000));
  restored.ingest(fix(0, 20000));
  assert.deepEqual(restored.ingest(fix(8, 25000)).newChunkIds, [1]);
  assert.deepEqual(restored.checkpoint(binding).terminalArrivals, [
    { edgeId: 1, endpoint: 'end' },
    { edgeId: 1, endpoint: 'start' },
  ]);
});
