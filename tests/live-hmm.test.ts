import { hmmLocalProgress } from '../apps/mobile/src/matching/hmm-progress.ts';
import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readdirSync, unlinkSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import proj4 from 'proj4';
import { buildGraph, canonicalJson } from '../packages/graph-codec/src/index.ts';
import type { ImportInput, Point } from '../packages/graph-codec/src/types.ts';
import { sha256Text } from '../packages/graph-codec/src/sha256.ts';
import type { MatcherBundle } from '../packages/graph-codec/src/matcher-bundle.ts';
import { rollingCodec } from '../packages/offline-matcher/src/checkpoint-codec.ts';
import type { RollingCheckpoint, RollingOptions } from '../packages/offline-matcher/src/rolling.ts';
import type { ReviewedPathCoverage } from '../packages/offline-matcher/src/coverage-relevance.ts';
import { SqlWalkStore } from '../apps/mobile/src/matching/sql-walk-store.ts';
import { SqlLifecycleStore } from '../apps/mobile/src/matching/sql-lifecycle-store.ts';
import { GpsStore } from '../apps/mobile/src/gps/store.ts';
import { LiveHmmMatcher } from '../apps/mobile/src/matching/live-hmm.ts';
import { TrackingController } from '../apps/mobile/src/tracking-controller.ts';
import { SqliteTestDriver } from './support/sqlite-driver.ts';
import type { IncomingFix } from '../apps/mobile/src/matching/project-fix.ts';
const p = proj4('EPSG:4326', '+proj=utm +zone=32 +ellps=GRS80 +units=m +no_defs'),
  origin = p.forward([9.386339, 0.432076]) as [number, number];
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
        geometry: [origin, [origin[0] + 300, origin[1]]] as Point[],
        startKind: 'boundary',
        endKind: 'boundary',
      },
    ],
  });
  const fingerprint = sha256Text(canonicalJson(graph));
  const bundle: MatcherBundle = {
    schemaVersion: 1,
    status: 'reviewed-local-matcher-not-published',
    graphFingerprint: fingerprint,
    boundarySha256: 'a'.repeat(64),
    reviewedOn: '2026-11-21',
    requiredChunkIds: graph.chunks.map((c) => c.id),
    graph,
  };
  const policy: ReviewedPathCoverage = {
    schemaVersion: 1,
    policyId: 'synthetic-direct',
    graphFingerprint: fingerprint,
    reviewedOn: '2026-11-21',
    authority: 'user-reviewed-adjacent-path-roadway-relevance',
    associations: [],
  };
  return { bundle, policy };
}
const point = (x: number, timestamp: number): IncomingFix => {
  const [longitude, latitude] = p.inverse([origin[0] + x, origin[1]]);
  return { longitude, latitude, timestamp, accuracy: 3, mocked: false };
};
async function fixture(t: TestContext, options: Partial<RollingOptions> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'pathmark-live-hmm-'));
  const driver = new SqliteTestDriver(path.join(dir, 'walk.sqlite'));
  t.after(() => {
    driver.connection.close();
    for (const file of readdirSync(dir)) unlinkSync(path.join(dir, file));
    rmdirSync(dir);
  });
  const { bundle, policy } = setup(),
    store = new SqlWalkStore<RollingCheckpoint>(
      driver,
      bundle,
      rollingCodec(bundle.graph, policy, options),
    );
  await store.initialize();
  const values = { now: 10000, running: false };
  const calls: { type: string; tail: string | null }[] = [];
  const lifecycle = new SqlLifecycleStore(driver);
  await lifecycle.initialize();
  const controller = new TrackingController(
    store,
    {
      now: () => values.now,
      isRunning: async () => values.running,
      start: async () => {
        values.running = true;
        calls.push({ type: 'start', tail: null });
      },
      stop: async () => {
        const state = await store.readWalk();
        calls.push({ type: 'stop', tail: state.checkpoint?.tailState ?? null });
        assert.equal(state.checkpoint?.sealed, true);
        values.running = false;
      },
    },
    lifecycle,
  );
  const live = new LiveHmmMatcher(store, bundle, policy, () => values.now, options);
  return { dir, driver, bundle, policy, store, values, controller, live, calls };
}
async function walk(f: Awaited<ReturnType<typeof fixture>>, count = 101) {
  for (let n = 0; n < count; n++) {
    f.values.now = 10000 + n * 2000;
    await f.live.ingest([point(n * 3, f.values.now)]);
  }
}
test('rolling checkpoint/counters commit together; SDK Stop precedes tail reconciliation and counters freeze', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  await walk(f);
  const before = await f.store.readWalk();
  assert.ok(before.checkpoint!.confirmedChunkIds.length > 0);
  assert.ok(before.checkpoint!.confirmedChunkIds.length < 20);
  const status = await f.controller.stopTracking();
  assert.equal(status.providerActive, false);
  assert.equal(f.calls.at(-1)!.tail, 'pending');
  const sealed = await f.store.readWalk();
  f.values.now += 2000;
  await f.live.ingest([point(299, f.values.now)]);
  assert.equal((await f.store.read()).fixCount, 101);
  await f.live.finalizeStopped(status.sessionId);
  const final = await f.store.readWalk();
  assert.equal(final.checkpoint!.tailState, 'complete');
  assert.equal(final.checkpoint!.confirmedChunkIds.length, 20);
  assert.equal(final.state.fixCount, sealed.state.fixCount);
  assert.equal(final.state.lastFixAtMs, sealed.state.lastFixAtMs);
});
test('a cold Stop writes the barrier and unregisters without loading a map or decoding a checkpoint', async (t) => {
  const f = await fixture(t);
  const gps = new GpsStore(f.driver);
  await f.controller.startTracking((state) =>
    gps.begin(state.sessionId, true, {
      graphFingerprint: f.bundle.graphFingerprint,
      matcherProfile: 'rolling-roadway-hmm-v1',
      buildRevision: 'unversioned-local',
      sampling: { profile: 'synthetic', timeInterval: 2000, distanceInterval: 2 },
    }),
  );
  await walk(f, 5);
  const before = await f.store.readWalk();
  f.driver.connection
    .prepare('UPDATE matcher_walks SET body=? WHERE walk_id=?')
    .run('not-json', before.state.sessionId);
  const lifecycle = new SqlLifecycleStore(f.driver);
  await lifecycle.initialize();
  let graphReads = 0;
  const unavailable = async () => {
    graphReads++;
    throw new Error('Missing map packet');
  };
  const recovered = new TrackingController(
    { read: unavailable, update: unavailable },
    {
      now: () => f.values.now,
      isRunning: async () => f.values.running,
      start: async () => assert.fail('Never restart on Stop'),
      stop: async () => {
        assert.equal((await lifecycle.read()).phase, 'stopping');
        assert.equal((await gps.list())[0].sealed, true);
        f.values.running = false;
      },
    },
    lifecycle,
  );
  const status = await recovered.stopTracking();
  assert.equal(status.phase, 'stopped');
  assert.equal(status.providerActive, false);
  assert.equal(status.fixCount, before.state.fixCount);
  assert.equal(graphReads, 0);
  assert.equal(
    f.driver.connection
      .prepare('SELECT body FROM matcher_walks WHERE walk_id=?')
      .get(status.sessionId)?.body,
    'not-json',
  );
  await assert.rejects(f.store.readWalk(), SyntaxError);
});

test('scheduling final tail is deferred until after provider unregistration and does not run inside Stop', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  await walk(f, 30);
  const status = await f.controller.stopTracking();
  f.live.scheduleFinalization(status);
  assert.equal((await f.store.readWalk()).checkpoint!.tailState, 'pending');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal((await f.store.readWalk()).checkpoint!.tailState, 'complete');
});
test('process/context recreation loses tentative tail but preserves mature confirmations and keeps legitimate registration active', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  await walk(f);
  const before = await f.store.readWalk();
  const newLive = new LiveHmmMatcher(f.store, f.bundle, f.policy, () => f.values.now);
  await f.controller.reconcileOnOpen();
  assert.equal(f.values.running, true);
  assert.equal(f.calls.filter((c) => c.type === 'stop').length, 0);
  const status = await f.controller.stopTracking();
  await newLive.finalizeStopped(status.sessionId);
  const after = await f.store.readWalk();
  assert.equal(after.checkpoint!.tailState, 'lost');
  assert.deepEqual(after.checkpoint!.confirmedChunkIds, before.checkpoint!.confirmedChunkIds);
});
test('transaction failure rolls checkpoint/counters back and discards speculative unconfirmed state', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  await walk(f, 20);
  const before = await f.store.readWalk();
  f.driver.failPattern = 'UPDATE matcher_walks SET body=?';
  f.values.now += 2000;
  await assert.rejects(() => f.live.ingest([point(60, f.values.now)]), /Injected/);
  assert.deepEqual(await f.store.readWalk(), before);
  f.driver.failPattern = null;
  await f.live.ingest([point(60, f.values.now)]);
  assert.equal((await f.store.read()).fixCount, before.state.fixCount + 1);
});
test('Stop/new-walk winning a callback race cannot be overwritten or inherit the older raw batch', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  const original = f.store.commitBatch.bind(f.store);
  let race = true;
  f.store.commitBatch = async (before, state, c, diagnostics) => {
    if (race) {
      race = false;
      await f.controller.stopTracking();
      f.values.now = 20000;
      await f.controller.startTracking();
    }
    return original(before, state, c, diagnostics);
  };
  f.values.now = 12000;
  await f.live.ingest([point(0, 10000), point(3, 12000)]);
  const state = await f.store.readWalk();
  assert.equal(state.state.fixCount, 0);
  assert.deepEqual(state.checkpoint!.confirmedIntervals, []);
});
test('tail-write races are guarded by sealed revision and cannot corrupt a newly started walk', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  await walk(f);
  const status = await f.controller.stopTracking();
  const before = await f.store.readWalk();
  const original = f.store.commitTail.bind(f.store);
  let raced = false;
  f.store.commitTail = async (snapshot, c) => {
    if (!raced) {
      raced = true;
      f.values.now += 5000;
      await f.controller.startTracking();
    }
    return original(snapshot, c);
  };
  await f.live.finalizeStopped(status.sessionId);
  const next = await f.store.readWalk();
  assert.notEqual(next.state.sessionId, before.state.sessionId);
  assert.equal(next.state.fixCount, 0);
  assert.deepEqual(next.checkpoint!.confirmedChunkIds, []);
});
test('policy or algorithm change archives only stopped history; a fresh walk uses new identity with no transplanted progress', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  await walk(f, 40);
  await f.controller.stopTracking();
  const before = await f.store.readWalk();
  const changed = { ...f.policy, policyId: 'next-policy' },
    store = new SqlWalkStore<RollingCheckpoint>(
      f.driver,
      f.bundle,
      rollingCodec(f.bundle.graph, changed),
    );
  await store.initialize();
  const archived = await store.readWalk();
  assert.equal(archived.archivedGraph, true);
  assert.equal(archived.checkpoint, null);
  const next = new TrackingController(store, {
    now: () => 300000,
    isRunning: async () => false,
    start: async () => {},
    stop: async () => {},
  });
  await next.startTracking();
  const current = await store.readWalk();
  assert.notEqual(current.state.sessionId, before.state.sessionId);
  assert.deepEqual(current.checkpoint!.confirmedChunkIds, []);
  assert.notEqual(current.checkpoint!.policyFingerprint, before.checkpoint!.policyFingerprint);
});
test('final tail budget failure abstains visibly, without best-route fallback; interrupted task does not finalize raw tail', async (t) => {
  const f = await fixture(t, { hmm: { maxTrajectoryWork: 1 } });
  await f.controller.startTracking();
  await walk(f, 40);
  const status = await f.controller.stopTracking();
  await f.live.finalizeStopped(status.sessionId);
  const c = (await f.store.readWalk()).checkpoint!;
  assert.equal(c.tailState, 'abstained');
  assert.deepEqual(c.confirmedChunkIds, []);
  const next = await fixture(t);
  await next.controller.startTracking();
  await walk(next, 20);
  await next.controller.taskFailed();
  assert.equal((await next.store.readWalk()).checkpoint!.tailState, 'interrupted');
});
test('checkpoint SQL bodies contain no raw fixes/lattice or unreviewed identity data', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  await walk(f, 50);
  const row = f.driver.connection.prepare('SELECT body FROM matcher_walks').get() as {
    body: string;
  };
  assert.ok(!/latitude|longitude|"x"|"y"|fixes|candidates|lattice|anchor/.test(row.body));
  const c = (await f.store.readWalk()).checkpoint!;
  assert.equal(c.algorithmVersion, 'rolling-roadway-hmm-v1');
  assert.equal(c.lastSeenTimestampMs, (await f.store.read()).lastFixAtMs);
  assert.match(c.policyFingerprint, /^[a-f0-9]{64}$/);
});

test('a second/invalid tail write cannot bypass pending-state barrier or change confirmed intervals/watermark', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  await walk(f);
  const status = await f.controller.stopTracking();
  const before = await f.store.readWalk();
  await assert.rejects(
    () =>
      f.store.commitTail(before, {
        ...before.checkpoint!,
        tailState: 'complete',
        confirmedIntervals: [],
        confirmedChunkIds: [],
      }),
    /remove/,
  );
  await assert.rejects(
    () =>
      f.store.commitTail(before, {
        ...before.checkpoint!,
        tailState: 'complete',
        lastSeenTimestampMs: before.state.lastFixAtMs + 1,
      }),
    /watermark/,
  );
  await f.live.finalizeStopped(status.sessionId);
  const after = await f.store.readWalk();
  assert.equal(await f.store.commitTail(after, after.checkpoint!), false);
});

test('callback captured under an old walk cannot feed a new walk even with a future provider timestamp', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  const old = (await f.store.read()).sessionId;
  await f.controller.stopTracking();
  f.values.now = 20000;
  await f.controller.startTracking();
  await f.live.ingest([point(0, 21000)], old);
  assert.equal((await f.store.read()).fixCount, 0);
  assert.deepEqual((await f.store.readWalk()).checkpoint!.confirmedChunkIds, []);
});

test('failed final-tail persistence keeps the original bounded window for retry; successful retry clears it', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  await walk(f);
  const stopped = await f.controller.stopTracking(),
    before = await f.store.readWalk();
  f.driver.failPattern = 'UPDATE matcher_walks SET body=?';
  await f.live.finalizeStopped(stopped.sessionId);
  assert.equal(f.live.metrics().finalizationFailed, true);
  assert.deepEqual(await f.store.readWalk(), before);
  f.driver.failPattern = null;
  await f.live.finalizeStopped(stopped.sessionId);
  const after = await f.store.readWalk();
  assert.equal(after.checkpoint!.tailState, 'complete');
  assert.equal(after.checkpoint!.confirmedChunkIds.length, 20);
  assert.equal(f.live.metrics().finalizationFailed, false);
  assert.equal((f.live as unknown as { cache: unknown }).cache, undefined);
  assert.equal(after.state.fixCount, before.state.fixCount);
});

test('idle HMM display does not claim a stopped walk lost its tail', async (t) => {
  const f = await fixture(t);
  const progress = hmmLocalProgress(await f.store.readWalk(), f.bundle, f.policy);
  assert.equal(progress.tailState, 'none');
  assert.deepEqual(progress.confirmedChunkIds, []);
});

test('exhausted final-tail CAS retries expose retry while keeping collection stopped', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  await walk(f);
  const stopped = await f.controller.stopTracking();
  const before = await f.store.readWalk();
  const commit = f.store.commitTail.bind(f.store);
  let attempts = 0;
  f.store.commitTail = async () => {
    attempts++;
    return false;
  };
  await f.live.finalizeStopped(stopped.sessionId);
  assert.equal(attempts, 3);
  assert.equal(f.live.metrics().finalizationFailed, true);
  assert.deepEqual(await f.store.readWalk(), before);
  assert.equal(f.values.running, false);
  f.store.commitTail = commit;
  await f.live.finalizeStopped(stopped.sessionId);
  const after = await f.store.readWalk();
  // Conflicts invalidate the speculative window; never invent its recent fixes.
  assert.equal(after.checkpoint!.tailState, 'lost');
  assert.deepEqual(after.checkpoint!.confirmedChunkIds, before.checkpoint!.confirmedChunkIds);
  assert.equal(after.state.fixCount, before.state.fixCount);
  assert.equal(f.live.metrics().finalizationFailed, false);
});

test('sampling-gap closure commits recovered observed tails through the live SQLite service without cross-gap coverage', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  await walk(f, 31);
  const before = await f.store.readWalk();
  assert.ok(!before.checkpoint!.confirmedChunkIds.includes(6));
  f.values.now = 110000;
  await f.live.ingest([point(180, f.values.now)]);
  const closed = await f.store.readWalk();
  assert.deepEqual(closed.checkpoint!.confirmedChunkIds, [1, 2, 3, 4, 5, 6]);
  assert.equal(closed.checkpoint!.continuityLosses, 1);
  assert.equal(closed.diagnostics!.samplingGapCount, 1);
  assert.equal(closed.state.fixCount, before.state.fixCount + 1);
  assert.equal(closed.state.phase, 'tracking');
  assert.equal(closed.checkpoint!.tailState, 'open');
  for (let n = 1; n <= 30; n++) {
    f.values.now = 110000 + n * 2000;
    await f.live.ingest([point(180 + n * 3, f.values.now)]);
  }
  const stopped = await f.controller.stopTracking(),
    sealed = await f.store.readWalk();
  await f.live.finalizeStopped(stopped.sessionId);
  const after = await f.store.readWalk();
  assert.deepEqual(after.checkpoint!.confirmedChunkIds, [1, 2, 3, 4, 5, 6, 13, 14, 15, 16, 17, 18]);
  assert.equal(after.checkpoint!.tailState, 'complete');
  assert.equal(after.state.fixCount, sealed.state.fixCount);
  assert.equal(f.values.running, false);
  // Only coordinate-free checkpoints/diagnostics enter the actual SQLite body.
  assert.ok(!/latitude|longitude|"fixes"|"candidates"|"lattice"/.test(JSON.stringify(after)));
});

test('failed sampling-gap transaction cannot persist recovered speculative tail or resurrect it on retry', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  await walk(f, 31);
  const before = await f.store.readWalk();
  f.values.now = 110000;
  f.driver.failPattern = 'UPDATE matcher_walks SET body=?';
  await assert.rejects(() => f.live.ingest([point(180, f.values.now)]), /Injected/);
  assert.deepEqual(await f.store.readWalk(), before);
  f.driver.failPattern = null;
  await f.live.ingest([point(180, f.values.now)]);
  const retried = await f.store.readWalk();
  assert.deepEqual(retried.checkpoint!.confirmedIntervals, before.checkpoint!.confirmedIntervals);
  assert.ok(!retried.checkpoint!.confirmedChunkIds.includes(6));
  assert.equal(retried.state.fixCount, before.state.fixCount + 1);
  assert.equal(retried.diagnostics!.stateRestoreCount, 1);
});
