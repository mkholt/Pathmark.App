import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sha256Text } from '../packages/graph-codec/src/sha256.ts';
import {
  RollingMatcher,
  rollingIdentity,
  rollingChunkIds,
  validateRollingCheckpoint,
} from '../packages/offline-matcher/src/rolling.ts';
import { matchOffline } from '../packages/offline-matcher/src/index.ts';
import { unionIntervals } from '../packages/offline-matcher/src/intervals.ts';
import { buildGraph, canonicalJson } from '../packages/graph-codec/src/index.ts';
import type { ImportInput, Point } from '../packages/graph-codec/src/types.ts';
import type { ReviewedPathCoverage } from '../packages/offline-matcher/src/coverage-relevance.ts';
const input = JSON.parse(
  readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
) as ImportInput;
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
        [300, 0],
      ] as Point[],
      startKind: 'boundary',
      endKind: 'boundary',
    },
  ],
});
const policy: ReviewedPathCoverage = {
  schemaVersion: 1,
  policyId: 'synthetic-direct',
  graphFingerprint: sha256Text(canonicalJson(graph)),
  reviewedOn: '2026-11-21',
  authority: 'user-reviewed-adjacent-path-roadway-relevance',
  associations: [],
};
const fixes = Array.from({ length: 101 }, (_, i) => ({
  x: i * 3,
  y: 0,
  timestampMs: 10000 + i * 2000,
  accuracyM: 3,
}));
test('portable SHA-256 matches Node across empty/ASCII/Unicode/surrogate and public graph/policy vectors', () => {
  for (const text of [
    '',
    'abc',
    'Example Road 😀',
    '\ud800',
    'a'.repeat(1000),
    canonicalJson(graph),
    canonicalJson(policy),
  ])
    assert.equal(sha256Text(text), createHash('sha256').update(text).digest('hex'));
});
test('rolling HMM confirms only mature traversal before Stop and reconciles saved final window after seal', () => {
  const m = new RollingMatcher(graph, 'walk', policy);
  for (const f of fixes.slice(0, 15)) m.ingest(f);
  assert.deepEqual(m.checkpoint().confirmedChunkIds, []);
  assert.ok(m.tentativeChunkIds().length > 0, 'show a live match before any chunk matures');
  assert.deepEqual(
    RollingMatcher.restore(graph, 'walk', m.checkpoint(), policy).tentativeChunkIds(),
    [],
    'live match is not persisted',
  );
  for (const f of fixes.slice(15)) m.ingest(f);
  const before = m.checkpoint();
  assert.ok(before.confirmedChunkIds.length > 0);
  assert.ok(!before.confirmedChunkIds.includes(20));
  assert.ok(m.tentativeChunkIds().some((id) => id > Math.max(...before.confirmedChunkIds)));
  assert.ok(m.tentativeChunkIds().every((id) => !before.confirmedChunkIds.includes(id)));
  assert.throws(() => m.finalize(), /Stop/);
  m.seal();
  assert.deepEqual(m.tentativeChunkIds(), []);
  assert.equal(m.checkpoint().tailState, 'pending');
  m.finalize();
  assert.deepEqual(
    m.checkpoint().confirmedChunkIds,
    matchOffline(graph, fixes, {}, [], policy).relevanceTrajectoryConfidentChunkIds,
  );
  assert.equal(m.checkpoint().tailState, 'complete');
  assert.throws(() => m.ingest(fixes.at(-1)!), /sealed/);
  m.finalize();
  assert.equal(m.checkpoint().tailState, 'complete');
});
test('buffer is bounded and copied speculative state does not mutate its parent', () => {
  const m = new RollingMatcher(graph, 'walk', policy, { windowMs: 60000, maxFixes: 32 });
  for (const f of fixes) {
    m.ingest(f);
    assert.ok(m.stats().bufferedFixes <= 32);
    assert.ok(m.stats().bufferDurationMs <= 60000);
  }
  const before = m.checkpoint(),
    copy = m.copy();
  copy.ingest({ x: 299, y: 0, accuracyM: 3, timestampMs: 215000 });
  assert.deepEqual(m.checkpoint(), before);
});
test('restoration keeps mature intervals but cannot resurrect unconfirmed raw window; Stop lost tail is explicit', () => {
  const m = new RollingMatcher(graph, 'walk', policy);
  for (const f of fixes) m.ingest(f);
  const c = m.checkpoint();
  assert.ok(!/"x"|"y"|latitude|longitude|fixes|candidates|lattice/.test(JSON.stringify(c)));
  const restored = RollingMatcher.restore(graph, 'walk', c, policy);
  assert.deepEqual(restored.checkpoint().confirmedChunkIds, c.confirmedChunkIds);
  assert.equal(restored.stats().bufferedFixes, 0);
  assert.equal(restored.ingest(fixes.at(-1)!), 'stale');
  restored.seal();
  restored.finalize();
  assert.equal(restored.checkpoint().tailState, 'lost');
  assert.deepEqual(restored.checkpoint().confirmedChunkIds, c.confirmedChunkIds);
});
test('graph/policy/settings/walk identity, extra raw data and corrupted derived IDs are rejected', () => {
  const m = new RollingMatcher(graph, 'walk', policy);
  for (const f of fixes) m.ingest(f);
  const c = m.checkpoint();
  for (const bad of [
    { ...c, walkId: 'another' },
    { ...c, policyFingerprint: 'b'.repeat(64) },
    { ...c, settingsFingerprint: 'b'.repeat(64) },
    { ...c, confirmedChunkIds: [999] },
    { ...c, rawFixes: fixes },
  ])
    assert.throws(() => validateRollingCheckpoint(graph, m.binding, bad));
  assert.throws(
    () => RollingMatcher.restore(graph, 'walk', c, policy, { lagMs: 45000 }),
    /binding/,
  );
  const changed = { ...policy, policyId: 'new-policy' };
  assert.notEqual(rollingIdentity(graph, changed).policyFingerprint, m.binding.policyFingerprint);
});
test('gap/mock/invalid events break tentative continuity without bridging a road; fresh walk is isolated', () => {
  const m = new RollingMatcher(graph, 'walk', policy);
  for (const f of fixes.slice(0, 8)) m.ingest(f);
  m.ingest({ x: 180, y: 0, accuracyM: 3, timestampMs: 80000 });
  for (let n = 1; n <= 20; n++)
    m.ingest({ x: 180 + n * 3, y: 0, accuracyM: 3, timestampMs: 80000 + n * 2000 });
  m.seal();
  m.finalize();
  assert.ok(!m.checkpoint().confirmedIntervals.some((i) => i.startM < 100 && i.endM > 160));
  const fresh = new RollingMatcher(graph, 'next', policy);
  assert.deepEqual(fresh.checkpoint().confirmedChunkIds, []);
  const bad = new RollingMatcher(graph, 'walk', policy);
  assert.equal(bad.ingest({ x: 0, y: 0, accuracyM: 3, timestampMs: 0, mocked: true }), 'mocked');
  assert.equal(bad.stats().bufferedFixes, 0);
  assert.equal(bad.ingest({ x: NaN, y: 0, accuracyM: 3, timestampMs: 2000 }), 'invalid-fix');
  assert.equal(bad.checkpoint().lastSeenTimestampMs, 2000);
});
test('budget saturation abstains with no best-route fallback and final-tail failure is visible', () => {
  const m = new RollingMatcher(graph, 'walk', policy, { hmm: { maxTrajectoryWork: 1 } });
  for (const f of fixes.slice(0, 30)) m.ingest(f);
  assert.deepEqual(m.checkpoint().confirmedChunkIds, []);
  assert.ok(m.checkpoint().abstentions > 0);
  m.seal();
  m.finalize();
  assert.equal(m.checkpoint().tailState, 'abstained');
});
test('equal-distance parallel routes and stationary jitter never gain mature or final coverage', () => {
  const g = buildGraph({
    ...input,
    edges: [
      {
        ...input.edges[0],
        key: 'a',
        from: 'a',
        to: 'b',
        geometry: [
          [0, 0],
          [120, 0],
        ] as Point[],
        startKind: 'boundary',
        endKind: 'boundary',
      },
      {
        ...input.edges[0],
        key: 'b',
        from: 'c',
        to: 'd',
        geometry: [
          [0, 10],
          [120, 10],
        ] as Point[],
        startKind: 'boundary',
        endKind: 'boundary',
      },
    ],
  });
  const m = new RollingMatcher(g, 'walk');
  for (let n = 0; n < 41; n++)
    m.ingest({ x: n * 3, y: 5, accuracyM: 5, timestampMs: 10000 + n * 2000 });
  m.ingest({ x: 120, y: 5, accuracyM: 5, timestampMs: 130000 });
  assert.deepEqual(m.checkpoint().confirmedIntervals, []);
  assert.equal(m.stats().bufferedFixes, 1);
  m.seal();
  m.finalize();
  assert.deepEqual(m.checkpoint().confirmedChunkIds, []);
  const jitter = new RollingMatcher(graph, 'walk', policy);
  for (let n = 0; n < 100; n++)
    jitter.ingest({ x: 40 + (n % 2), y: 0, accuracyM: 5, timestampMs: 10000 + n * 2000 });
  jitter.ingest({ x: 40, y: 0, accuracyM: 5, timestampMs: 250000 });
  assert.deepEqual(jitter.checkpoint().confirmedIntervals, []);
  jitter.seal();
  jitter.finalize();
  assert.deepEqual(jitter.checkpoint().confirmedChunkIds, []);
});

test('reviewed adjacent path is honored in mature/final rolling coverage without turning a transverse crossing into northbound travel', () => {
  const g = buildGraph({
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
        required: false,
        startKind: 'context',
        endKind: 'context',
      },
      {
        ...input.edges[0],
        key: 'unvisited',
        from: 'e',
        to: 'f',
        geometry: [
          [0, 25],
          [120, 25],
        ] as Point[],
        startKind: 'boundary',
        endKind: 'boundary',
      },
    ],
  });
  const path = g.edges.find((e) => e.key === 'path')!,
    road = g.edges.find((e) => e.key === 'road')!;
  const p: ReviewedPathCoverage = {
    schemaVersion: 1,
    policyId: 'synthetic-adjacent',
    graphFingerprint: sha256Text(canonicalJson(g)),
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
        basis: 'Synthetic explicit parallel alignment',
      },
    ],
  };
  const m = new RollingMatcher(g, 'walk', p);
  for (let n = 0; n <= 40; n++)
    m.ingest({ x: n * 3, y: 10, accuracyM: 3, timestampMs: 10000 + n * 2000 });
  m.ingest({ x: 120, y: 10, accuracyM: 3, timestampMs: 130000 });
  assert.deepEqual(
    m.checkpoint().confirmedChunkIds,
    g.chunks.filter((c) => c.edgeId === road.id).map((c) => c.id),
  );
  assert.equal(m.stats().bufferedFixes, 1);
  m.seal();
  m.finalize();
  assert.ok(m.checkpoint().confirmedChunkIds.length >= 6);
  assert.ok(m.checkpoint().confirmedChunkIds.every((id) => g.chunks[id - 1].edgeId === road.id));
  assert.ok(!m.checkpoint().confirmedIntervals.some((i) => i.edgeId === path.id));
  const crossing = new RollingMatcher(g, 'walk', p);
  for (const [n, y] of [10, 5, 0].entries())
    crossing.ingest({ x: 30, y, accuracyM: 3, timestampMs: 10000 + n * 2000 });
  crossing.seal();
  crossing.finalize();
  assert.deepEqual(crossing.checkpoint().confirmedChunkIds, []);
});

test('sampling gap closes the observed lagged tail before accepting the new fix, without bridging unobserved travel', () => {
  const first = fixes.slice(0, 31),
    second = Array.from({ length: 31 }, (_, n) => ({
      x: 180 + n * 3,
      y: 0,
      accuracyM: 3,
      timestampMs: 110000 + n * 2000,
    }));
  const m = new RollingMatcher(graph, 'walk', policy);
  for (const f of first) m.ingest(f);
  const before = m.checkpoint(),
    firstFull = matchOffline(graph, first, {}, [], policy);
  assert.ok(
    before.confirmedChunkIds.length < firstFull.relevanceTrajectoryConfidentChunkIds.length,
  );
  assert.equal(m.ingest(second[0]), 'gap');
  const closed = m.checkpoint();
  assert.deepEqual(closed.confirmedIntervals, firstFull.relevanceTrajectoryIntervals);
  assert.deepEqual(closed.confirmedChunkIds, firstFull.relevanceTrajectoryConfidentChunkIds);
  assert.equal(closed.continuityLosses, before.continuityLosses + 1);
  assert.equal(closed.tailState, 'open');
  assert.equal(closed.sealed, false);
  assert.equal(m.stats().bufferedFixes, 1);
  assert.deepEqual(m.tentativeChunkIds(), []);
  for (const f of second.slice(1)) m.ingest(f);
  m.seal();
  m.finalize();
  const expected = unionIntervals([
    ...firstFull.relevanceTrajectoryIntervals,
    ...matchOffline(graph, second, {}, [], policy).relevanceTrajectoryIntervals,
  ]);
  assert.deepEqual(m.checkpoint().confirmedIntervals, expected);
  assert.deepEqual(m.checkpoint().confirmedChunkIds, rollingChunkIds(graph, expected));
  assert.ok(m.checkpoint().confirmedIntervals.every((i) => i.endM <= 90 || i.startM >= 180));
  assert.equal(m.checkpoint().tailState, 'complete');
  const restored = RollingMatcher.restore(graph, 'walk', closed, policy);
  assert.deepEqual(restored.checkpoint().confirmedIntervals, closed.confirmedIntervals);
  assert.equal(restored.stats().bufferedFixes, 0);
  assert.ok(!/"x"|"y"|latitude|longitude|fixes|candidates|lattice/.test(JSON.stringify(closed)));
});

test('repeated sampling gaps independently close observed segments and leave both intervening holes unmarked', () => {
  const m = new RollingMatcher(graph, 'walk', policy);
  const segments = [0, 120, 240].map((x, segment) =>
    Array.from({ length: 21 }, (_, n) => ({
      x: x + n * 3,
      y: 0,
      accuracyM: 3,
      timestampMs: 10000 + segment * 80000 + n * 2000,
    })),
  );
  for (const segment of segments) for (const f of segment) m.ingest(f);
  m.seal();
  m.finalize();
  const expected = unionIntervals(
    segments.flatMap(
      (segment) => matchOffline(graph, segment, {}, [], policy).relevanceTrajectoryIntervals,
    ),
  );
  assert.deepEqual(m.checkpoint().confirmedIntervals, expected);
  assert.equal(m.checkpoint().continuityLosses, 2);
  assert.ok(
    m
      .checkpoint()
      .confirmedIntervals.every(
        (i) => i.endM <= 60 || (i.startM >= 120 && i.endM <= 180) || i.startM >= 240,
      ),
  );
});

test('invalid/mock/poor post-gap fixes and explicit interruptions never finalize the observed lagged tail', () => {
  const good = { x: 180, y: 0, accuracyM: 3, timestampMs: 110000 };
  const rejected = [
    { fix: { ...good, x: NaN }, reason: 'invalid-fix' },
    { fix: { ...good, y: Infinity }, reason: 'invalid-fix' },
    { fix: { ...good, mocked: true }, reason: 'mocked' },
    { fix: { ...good, accuracyM: 21 }, reason: 'poor-accuracy' },
    { fix: { ...good, accuracyM: NaN }, reason: 'poor-accuracy' },
    { fix: { ...good, accuracyM: 0 }, reason: 'poor-accuracy' },
    { fix: { ...good, timestampMs: NaN }, reason: 'invalid-fix' },
  ];
  for (const { fix, reason } of rejected) {
    const m = new RollingMatcher(graph, 'walk', policy);
    for (const f of fixes.slice(0, 31)) m.ingest(f);
    const before = m.checkpoint(),
      interrupted = m.copy();
    interrupted.interrupt();
    const mature = interrupted.checkpoint().confirmedIntervals;
    assert.ok(mature[0].endM < 90);
    assert.equal(m.ingest(fix), reason);
    assert.deepEqual(m.checkpoint().confirmedIntervals, mature);
    assert.equal(m.checkpoint().continuityLosses, before.continuityLosses + 1);
    assert.equal(m.stats().bufferedFixes, 0);
    m.seal();
    m.finalize();
    assert.deepEqual(m.checkpoint().confirmedIntervals, mature);
    assert.equal(m.checkpoint().tailState, 'lost');
  }
  const interrupted = new RollingMatcher(graph, 'walk', policy);
  for (const f of fixes.slice(0, 31)) interrupted.ingest(f);
  interrupted.interrupt();
  const mature = interrupted.checkpoint().confirmedIntervals;
  assert.ok(mature[0].endM < 90);
  interrupted.seal(false);
  interrupted.finalize();
  assert.deepEqual(interrupted.checkpoint().confirmedIntervals, mature);
  assert.equal(interrupted.checkpoint().tailState, 'interrupted');
});

test('gap threshold stays strict/configurable and stale observations do not close a segment', () => {
  for (const maxGapMs of [30000, 45000]) {
    for (const delta of [maxGapMs, maxGapMs + 1]) {
      const m = new RollingMatcher(graph, 'walk', policy, { hmm: { maxGapMs } });
      for (const f of fixes.slice(0, 31)) m.ingest(f);
      const before = m.checkpoint();
      assert.equal(m.ingest(fixes[30]), 'stale');
      assert.deepEqual(m.checkpoint(), before);
      assert.equal(
        m.ingest({ ...fixes[30], timestampMs: fixes[30].timestampMs + delta }),
        delta > maxGapMs ? 'gap' : 'accepted',
      );
      assert.equal(m.checkpoint().continuityLosses, delta > maxGapMs ? 1 : 0);
      if (delta > maxGapMs) assert.equal(m.stats().bufferedFixes, 1);
    }
  }
});

test('sampling-gap closure retains analysis budgets and cannot confirm a singleton tail', () => {
  const saturated = new RollingMatcher(graph, 'walk', policy, { hmm: { maxTrajectoryWork: 1 } });
  for (const f of fixes.slice(0, 31)) saturated.ingest(f);
  const before = saturated.checkpoint();
  assert.equal(saturated.ingest({ x: 180, y: 0, accuracyM: 3, timestampMs: 110000 }), 'gap');
  assert.equal(saturated.checkpoint().abstentions, before.abstentions + 1);
  assert.deepEqual(saturated.checkpoint().confirmedIntervals, []);
  assert.equal(saturated.stats().bufferedFixes, 1);
  assert.equal(saturated.checkpoint().continuityLosses, 1);
  const singleton = new RollingMatcher(graph, 'walk', policy);
  singleton.ingest(fixes[0]);
  singleton.ingest({ x: 180, y: 0, accuracyM: 3, timestampMs: 110000 });
  assert.deepEqual(singleton.checkpoint().confirmedIntervals, []);
  assert.equal(singleton.stats().bufferedFixes, 1);
});

test('process loss before a sampling gap cannot recover the missing volatile tail or bridge to the new segment', () => {
  const m = new RollingMatcher(graph, 'walk', policy);
  for (const f of fixes.slice(0, 31)) m.ingest(f);
  const saved = m.checkpoint(),
    restored = RollingMatcher.restore(graph, 'walk', saved, policy);
  assert.equal(restored.ingest({ x: 180, y: 0, accuracyM: 3, timestampMs: 110000 }), 'gap');
  assert.deepEqual(restored.checkpoint().confirmedIntervals, saved.confirmedIntervals);
  assert.equal(restored.stats().bufferedFixes, 1);
  assert.equal(restored.checkpoint().continuityLosses, saved.continuityLosses + 2);
});
