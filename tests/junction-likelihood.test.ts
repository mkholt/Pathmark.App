import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGraph } from '../packages/graph-codec/src/index.ts';
import type { GraphPackage, ImportInput, Point } from '../packages/graph-codec/src/types.ts';
import { Matcher } from '../packages/matcher/src/index.ts';
const binding = { walkId: 'synthetic-junction', graphFingerprint: 'a'.repeat(64) };
function junction(mirror = false): GraphPackage {
  const input = JSON.parse(
    readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
  ) as ImportInput;
  input.edges = [
    {
      ...input.edges[0],
      key: 'incoming',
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
      ...input.edges[0],
      key: 'outgoing',
      from: 'b',
      to: 'c',
      geometry: [
        [60, 0],
        [60, mirror ? -90 : 90],
      ],
      startKind: 'junction',
      endKind: 'boundary',
    },
    {
      ...input.edges[0],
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
  return buildGraph(input);
}
const fix = (p: Point, timestampMs: number, accuracyM = 5) => ({
  x: p[0],
  y: p[1],
  timestampMs,
  accuracyM,
});
function slowCorner(mirror = false, lateral = 0): Point[] {
  const result: Point[] = [];
  for (let x = 20; x <= 60; x += 2) result.push([x, lateral]);
  for (let y = 2; y <= 84; y += 2) result.push([60 + lateral, mirror ? -y : y]);
  return result;
}
test('two-metre slow corner retains first outgoing pieces without marking an unvisited continuation', () => {
  for (const mirror of [false, true]) {
    const g = junction(mirror),
      m = new Matcher(g, binding);
    for (const [n, p] of slowCorner(mirror).entries()) m.ingest(fix(p, n * 2000));
    const ids = m.stop().confirmedChunkIds;
    const outgoing = g.edges.find((edge) => edge.key === 'outgoing')!;
    const first = g.chunks
      .filter((chunk) => chunk.edgeId === outgoing.id)
      .slice(0, 2)
      .map((chunk) => chunk.id);
    assert.ok(first.every((id) => ids.includes(id)));
    assert.ok(ids.every((id) => g.edges[g.chunks[id - 1].edgeId - 1].key !== 'unvisited'));
  }
});
interface InternalBranch {
  pathScore: number;
  stationaryPositionScore: number;
  anchor: { position: { edgeId: number; offsetM: number } };
}
interface InternalMatcher {
  hypotheses: InternalBranch[];
}
test('a held fix updates branch position likelihood once; repeated correlated fixes do not add votes or traversal', () => {
  const g = junction(),
    m = new Matcher(g, binding);
  m.ingest(fix([59, 2], 0));
  const internals = m as unknown as InternalMatcher;
  assert.ok(internals.hypotheses.length > 1);
  const initial = internals.hypotheses.map((branch) => ({
    edge: branch.anchor.position.edgeId,
    offset: branch.anchor.position.offsetM,
    score: branch.pathScore,
  }));
  m.ingest(fix([59, 2], 2000));
  const after = internals.hypotheses.map((branch) => ({
    edge: branch.anchor.position.edgeId,
    offset: branch.anchor.position.offsetM,
    score: branch.pathScore,
  }));
  assert.ok(after.some((branch, index) => branch.score !== initial[index]?.score));
  for (const stamp of [4000, 6000, 8000]) {
    m.ingest(fix([59, 2], stamp));
    assert.deepEqual(
      internals.hypotheses.map((branch) => ({
        edge: branch.anchor.position.edgeId,
        offset: branch.anchor.position.offsetM,
        score: branch.pathScore,
      })),
      after,
    );
    assert.deepEqual(m.checkpoint(binding).confirmedIntervals, []);
  }
  assert.deepEqual(m.stop().confirmedChunkIds, []);
});
test('ambiguous-junction jitter cannot generate either roadway coverage or persisted raw score state', () => {
  const m = new Matcher(junction(), binding);
  for (let n = 0; n < 100; n++) m.ingest(fix([59 + (n % 2) * 0.5, 1 + (n % 3) * 0.2], n * 2000));
  const checkpoint = m.checkpoint(binding);
  assert.deepEqual(checkpoint.confirmedChunkIds, []);
  assert.ok(
    !/stationaryPositionScore|scoreStationaryPosition|pathScore|hypotheses|"x"|"y"/.test(
      JSON.stringify(checkpoint),
    ),
  );
  assert.deepEqual(Matcher.restore(junction(), binding, checkpoint).stop().confirmedChunkIds, []);
});
test('sub-threshold GPS evidence on equal-distance parallel roads remains ambiguous, not a route vote', () => {
  const g = junction();
  const input = {
    ...g,
    edges: [
      {
        ...g.edges[0],
        key: 'parallel-a',
        from: 'a',
        to: 'b',
        geometry: [
          [0, 0],
          [120, 0],
        ] as Point[],
        startKind: 'boundary' as const,
        endKind: 'boundary' as const,
      },
      {
        ...g.edges[0],
        key: 'parallel-b',
        from: 'c',
        to: 'd',
        geometry: [
          [0, 10],
          [120, 10],
        ] as Point[],
        startKind: 'boundary' as const,
        endKind: 'boundary' as const,
      },
    ],
  };
  const graph = buildGraph(input),
    m = new Matcher(graph, binding);
  for (let n = 0; n < 25; n++) m.ingest(fix([20 + n * 2, 5], n * 2000));
  assert.deepEqual(m.stop().confirmedChunkIds, []);
});
test('long gap and Stop do not confirm an unresolved turn or transplant likelihood into restored state', () => {
  const g = junction(),
    m = new Matcher(g, binding);
  m.ingest(fix([50, 0], 0));
  m.ingest(fix([57, 0], 2000));
  m.ingest(fix([60, 2], 4000));
  const before = m.checkpoint(binding);
  const restored = Matcher.restore(g, binding, before);
  restored.ingest(fix([60, 40], 50000));
  restored.stop();
  assert.deepEqual(restored.checkpoint(binding).confirmedChunkIds, before.confirmedChunkIds);
  const sealed = m.stop();
  assert.deepEqual(sealed.confirmedChunkIds, before.confirmedChunkIds);
  assert.throws(() => m.ingest(fix([60, 10], 6000)), /stopped/);
});
