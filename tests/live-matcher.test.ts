import { sha256 } from '../tools/artifact.ts';
import { replayPhoneEvents } from '../tools/replay/phone.ts';
import { GpsStore } from '../apps/mobile/src/gps/store.ts';
import { gpsEvent } from '../apps/mobile/src/gps/model.ts';
import { localProgress } from '../apps/mobile/src/matching/local-progress.ts';
import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdtempSync, readdirSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import proj4 from 'proj4';
import { buildGraph, canonicalJson } from '../packages/graph-codec/src/index.ts';
import type { ImportInput } from '../packages/graph-codec/src/types.ts';
import { pointAt } from '../packages/graph-codec/src/geometry.ts';
import type { MatcherBundle } from '../packages/graph-codec/src/matcher-bundle.ts';
import { SqlWalkStore } from '../apps/mobile/src/matching/sql-walk-store.ts';
import type { SqlConnection, SqlDatabase } from '../apps/mobile/src/matching/sql-walk-store.ts';
import { LiveMatcher } from '../apps/mobile/src/matching/live-matcher.ts';
import { projectFix } from '../apps/mobile/src/matching/project-fix.ts';
import type { IncomingFix } from '../apps/mobile/src/matching/project-fix.ts';
import { TrackingController } from '../apps/mobile/src/tracking-controller.ts';
import { legacyCodec } from '../packages/offline-matcher/src/checkpoint-codec.ts';

const projection = proj4('EPSG:4326', '+proj=utm +zone=32 +ellps=GRS80 +units=m +no_defs');
const origin = projection.forward([9.386339, 0.432076]);
function bundle(required = true): MatcherBundle {
  const input = JSON.parse(
    readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
  ) as ImportInput;
  input.edges = [
    {
      ...input.edges[0],
      from: 'a',
      to: 'b',
      startKind: 'boundary',
      endKind: 'boundary',
      geometry: [
        [origin[0], origin[1]],
        [origin[0] + 120, origin[1]],
      ],
      required,
    },
  ];
  return {
    schemaVersion: 1,
    status: 'reviewed-local-matcher-not-published',
    reviewedOn: '2026-10-23',
    graphFingerprint: 'a'.repeat(64),
    boundarySha256: 'b'.repeat(64),
    requiredChunkIds: required ? [1, 2, 3, 4, 5, 6, 7, 8] : [],
    graph: buildGraph(input),
  };
}
function fix(x: number, timestamp = 10000 + (x / 15) * 5000): IncomingFix {
  const [longitude, latitude] = projection.inverse([origin[0] + x, origin[1]]);
  return { timestamp, longitude, latitude, accuracy: 5, mocked: false };
}
class SqliteDriver implements SqlDatabase {
  connection: DatabaseSync;
  failMatcherWrite = false;
  failDiagnosticsWrite = false;
  readonly filename: string;
  constructor(filename: string) {
    this.filename = filename;
    this.connection = new DatabaseSync(filename);
  }
  private adapter(connection: DatabaseSync): SqlConnection {
    return {
      execAsync: async (sql) => {
        connection.exec(sql);
      },
      getFirstAsync: async <T>(sql: string, ...params: (string | number)[]) =>
        (connection.prepare(sql).get(...params) as T | undefined) ?? null,
      runAsync: async (sql, ...params) => {
        if (this.failMatcherWrite && sql.startsWith('UPDATE matcher_walks SET body=?'))
          throw new Error('injected matcher-write failure');
        if (this.failDiagnosticsWrite && sql.startsWith('UPDATE matcher_diagnostics SET body=?'))
          throw new Error('injected diagnostics-write failure');
        return { changes: Number(connection.prepare(sql).run(...params).changes) };
      },
    };
  }
  execAsync(sql: string) {
    return this.adapter(this.connection).execAsync(sql);
  }
  getFirstAsync<T>(sql: string, ...params: (string | number)[]) {
    return this.adapter(this.connection).getFirstAsync<T>(sql, ...params);
  }
  runAsync(sql: string, ...params: (string | number)[]) {
    return this.adapter(this.connection).runAsync(sql, ...params);
  }
  async withExclusiveTransactionAsync(
    action: (connection: SqlConnection) => Promise<void>,
  ): Promise<void> {
    const tx = new DatabaseSync(this.filename);
    tx.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; BEGIN;');
    try {
      await action(this.adapter(tx));
      tx.exec('COMMIT');
    } catch (error) {
      tx.exec('ROLLBACK');
      throw error;
    } finally {
      tx.close();
    }
  }
}
const referenceStore = (driver: SqlDatabase, data: MatcherBundle) =>
  new SqlWalkStore(driver, data, legacyCodec(data.graph, data.graphFingerprint));
async function fixture(t: TestContext, data = bundle()) {
  const directory = mkdtempSync(path.join(tmpdir(), 'pathmark-live-matcher-'));
  const driver = new SqliteDriver(path.join(directory, 'walk.sqlite'));
  t.after(() => {
    driver.connection.close();
    // Only individual files under this freshly created temporary directory; no recursive delete.
    for (const name of readdirSync(directory)) unlinkSync(path.join(directory, name));
    rmdirSync(directory);
  });
  const store = referenceStore(driver, data);
  await store.initialize();
  const values = { now: 10000, running: false };
  const calls: string[] = [];
  const controller = new TrackingController(store, {
    now: () => values.now,
    isRunning: async () => values.running,
    start: async () => {
      values.running = true;
      calls.push('start');
    },
    stop: async () => {
      calls.push('stop');
      const state = await store.readWalk();
      assert.equal(state.checkpoint?.sealed, true);
      values.running = false;
    },
  });
  const live = new LiveMatcher(store, data, () => values.now);
  return { driver, store, data, values, calls, controller, live };
}
test('transient WGS84 projection agrees with the reviewed metric CRS and rejects invalid/out-of-UTM positions', () => {
  for (const x of [0, 15, 120]) {
    const projected = projectFix(fix(x));
    assert.ok(Math.abs(projected.x - origin[0] - x) < 0.000001);
    assert.ok(Math.abs(projected.y - origin[1]) < 0.000001);
    assert.equal(projected.accuracyM, 5);
    assert.equal(projected.timestampMs, fix(x).timestamp);
  }
  for (const change of [
    { longitude: NaN },
    { latitude: Infinity },
    { longitude: 181 },
    { latitude: 89 },
  ])
    assert.ok(Number.isNaN(projectFix({ ...fix(0), ...change }).x));
});
test('real SQLite batch commits counters and confirmations atomically; warm batches preserve lag', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 15000;
  await f.live.ingest([fix(0), fix(15)]);
  assert.deepEqual((await f.store.readWalk()).checkpoint?.confirmedChunkIds, []);
  f.values.now = 20000;
  await f.live.ingest([fix(30)]);
  const snapshot = await f.store.readWalk();
  assert.equal(snapshot.state.fixCount, 3);
  assert.equal(snapshot.state.goodFixCount, 3);
  assert.deepEqual(snapshot.checkpoint?.confirmedChunkIds, [1]);
  assert.equal(snapshot.checkpoint?.lastSeenTimestampMs, snapshot.state.lastFixAtMs);
  const bodies = f.driver.connection
    .prepare('SELECT body FROM matcher_walks UNION ALL SELECT body FROM diagnostic_state')
    .all();
  assert.ok(
    !/"(latitude|longitude|accuracyM|x|y|anchor|candidates|tentative)"/.test(
      JSON.stringify(bodies),
    ),
  );
});
test('new headless owner restores confirmations without bridging a lost tentative route', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 25000;
  await f.live.ingest([fix(0), fix(15), fix(30), fix(45)]);
  const secondStore = referenceStore(f.driver, f.data);
  const headless = new LiveMatcher(secondStore, f.data, () => f.values.now);
  f.values.now = 50000;
  await headless.ingest([fix(90, 40000), fix(105, 45000), fix(120, 50000)]);
  assert.deepEqual((await secondStore.readWalk()).checkpoint?.confirmedChunkIds, [1, 2, 7]);
  assert.equal((await secondStore.readWalk()).state.phase, 'tracking');
});
test('Stop seals before SDK unregistration, rejects late callbacks and preserves prior walk history', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  const first = await f.store.readWalk();
  await f.controller.stopTracking();
  f.values.now = 25000;
  await f.live.ingest([fix(45)]);
  assert.equal((await f.store.readWalk()).state.fixCount, 3);
  assert.deepEqual((await f.store.readWalk()).checkpoint?.confirmedChunkIds, [1]);
  f.values.now = 30000;
  await f.controller.startTracking();
  const next = await f.store.readWalk();
  assert.notEqual(next.state.sessionId, first.state.sessionId);
  assert.deepEqual(next.checkpoint?.confirmedChunkIds, []);
  await f.live.ingest([fix(45, 25000)]);
  assert.equal((await f.store.readWalk()).state.fixCount, 0);
  const old = f.driver.connection
    .prepare('SELECT body FROM matcher_walks WHERE walk_id=?')
    .get(first.state.sessionId) as { body: string };
  assert.equal(JSON.parse(old.body).sealed, true);
  assert.deepEqual(JSON.parse(old.body).confirmedChunkIds, [1]);
});
test('transaction failure between diagnostic and matcher writes rolls both back and discards speculative cache', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  const before = await f.store.readWalk();
  f.driver.failMatcherWrite = true;
  await assert.rejects(() => f.live.ingest([fix(0), fix(15), fix(30)]), /injected/);
  assert.deepEqual(await f.store.readWalk(), before);
  f.driver.failMatcherWrite = false;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  assert.deepEqual((await f.store.readWalk()).checkpoint?.confirmedChunkIds, [1]);
  assert.equal((await f.store.readWalk()).state.fixCount, 3);
});
test('competing callback revision invalidates stale commits; retry restores authoritative watermark', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  const original = f.store.commitBatch.bind(f.store);
  let race = true;
  f.store.commitBatch = async (before, state, checkpoint, diagnostics) => {
    if (race) {
      race = false;
      const other = new LiveMatcher(referenceStore(f.driver, f.data), f.data, () => f.values.now);
      await other.ingest([fix(0), fix(15), fix(30)]);
    }
    return original(before, state, checkpoint, diagnostics);
  };
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  const after = await f.store.readWalk();
  assert.equal(after.state.fixCount, 3);
  assert.deepEqual(after.checkpoint?.confirmedChunkIds, [1]);
  assert.equal(after.state.rejectedFixCount, 3);
});
test('Stop winning before a batch commit cannot be overwritten by callback retry', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  const original = f.store.commitBatch.bind(f.store);
  let race = true;
  f.store.commitBatch = async (before, state, checkpoint, diagnostics) => {
    if (race) {
      race = false;
      await f.controller.stopTracking();
    }
    return original(before, state, checkpoint, diagnostics);
  };
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  const after = await f.store.readWalk();
  assert.equal(after.state.phase, 'stopped');
  assert.equal(after.state.fixCount, 0);
  assert.equal(after.checkpoint?.sealed, true);
  assert.deepEqual(after.checkpoint?.confirmedChunkIds, []);
});
test('new walk winning a callback race cannot inherit the stale incoming batch', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  const original = f.store.commitBatch.bind(f.store);
  let race = true;
  f.store.commitBatch = async (before, state, checkpoint, diagnostics) => {
    if (race) {
      race = false;
      await f.controller.stopTracking();
      f.values.now = 30000;
      await f.controller.startTracking();
    }
    return original(before, state, checkpoint, diagnostics);
  };
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  const after = await f.store.readWalk();
  assert.equal(after.state.fixCount, 0);
  assert.deepEqual(after.checkpoint?.confirmedChunkIds, []);
  assert.equal(after.state.phase, 'tracking');
});
test('invalid, duplicate, future, mocked, poor-accuracy fixes and real gaps cannot invent traversal', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  f.values.now = 30000;
  await f.live.ingest([
    fix(0),
    fix(45, 40000),
    { ...fix(45, 25000), latitude: NaN },
    { ...fix(60, 30000), mocked: true },
  ]);
  let after = await f.store.readWalk();
  assert.deepEqual(after.checkpoint?.confirmedChunkIds, [1]);
  assert.equal(after.state.fixCount, 5);
  assert.equal(after.state.mockedFixCount, 1);
  assert.equal(after.state.rejectedFixCount, 2);
  f.values.now = 80000;
  await f.live.ingest([fix(60, 40000), { ...fix(75, 45000), accuracy: 40 }, fix(90, 80000)]);
  after = await f.store.readWalk();
  assert.deepEqual(after.checkpoint?.confirmedChunkIds, [1]);
  assert.equal(f.live.lastRejection, 'gap');
});
test('matching context never becomes durable progress', async (t) => {
  const f = await fixture(t, bundle(false));
  await f.controller.startTracking();
  f.values.now = 20000;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  const state = await f.store.readWalk();
  assert.deepEqual(state.checkpoint?.confirmedIntervals, []);
  assert.deepEqual(state.checkpoint?.confirmedChunkIds, []);
});
test('SQLite rejects lifecycle mutations and wrong graph binding through the batch API', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  const before = await f.store.readWalk();
  const checkpoint = before.checkpoint!;
  await assert.rejects(
    () => f.store.commitBatch(before, { ...before.state, phase: 'stopped' }, checkpoint),
    /lifecycle/,
  );
  await assert.rejects(
    () =>
      f.store.commitBatch(before, before.state, {
        ...checkpoint,
        graphFingerprint: 'b'.repeat(64),
      }),
    /binding/,
  );
  assert.equal(canonicalJson(await f.store.readWalk()), canonicalJson(before));
});
test('incompatible matcher data is not reset; explicit Stop preserves confirmations while sealing it', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  const before = await f.store.readWalk();
  f.driver.connection.prepare('UPDATE matcher_walks SET graph_fingerprint=?').run('b'.repeat(64));
  await assert.rejects(() => f.live.ingest([fix(45)]), /unavailable/);
  // Real provider stop is still attempted. It need not parse an incompatible matcher to stop.
  const calls: string[] = [];
  const controller = new TrackingController(f.store, {
    now: () => f.values.now,
    isRunning: async () => calls.length === 0,
    start: async () => {},
    stop: async () => {
      calls.push('stop');
    },
  });
  await controller.stopTracking();
  const stored = f.driver.connection.prepare('SELECT body FROM matcher_walks').get() as {
    body: string;
  };
  assert.equal(JSON.parse(stored.body).sealed, true);
  assert.deepEqual(JSON.parse(stored.body).confirmedChunkIds, before.checkpoint?.confirmedChunkIds);
});

test('missing matcher row is a failure, not an empty reconstruction', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  f.driver.connection.exec('DELETE FROM matcher_walks;');
  await referenceStore(f.driver, f.data).initialize();
  assert.equal(
    f.driver.connection.prepare('SELECT count(*) AS count FROM matcher_walks').get()?.count,
    0,
  );
  await assert.rejects(() => f.store.readWalk(), /unavailable/);
});
test('directional terminal confirmation survives SQLite and a recreated callback owner', async (t) => {
  const data = bundle();
  data.graph = buildGraph({
    ...data.graph,
    edges: [
      {
        ...data.graph.edges[0],
        startKind: 'dead-end',
        endKind: 'dead-end',
        geometry: [
          [origin[0], origin[1]],
          [origin[0] + 8, origin[1]],
        ],
      },
    ],
  });
  data.requiredChunkIds = [1];
  const f = await fixture(t, data);
  await f.controller.startTracking();
  f.values.now = 20000;
  await f.live.ingest([fix(0, 10000), fix(8, 15000), fix(0, 20000)]);
  assert.deepEqual((await f.store.readWalk()).checkpoint?.confirmedChunkIds, []);
  assert.deepEqual((await f.store.readWalk()).checkpoint?.terminalArrivals, [
    { edgeId: 1, endpoint: 'end' },
  ]);
  const headless = new LiveMatcher(referenceStore(f.driver, data), data, () => f.values.now);
  f.values.now = 35000;
  await headless.ingest([fix(8, 25000), fix(0, 30000), fix(8, 35000)]);
  assert.deepEqual((await f.store.readWalk()).checkpoint?.confirmedChunkIds, [1]);
});
test('stale Stop from another controller cannot unregister a freshly started walk', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  const stale = await f.store.read();
  await f.controller.stopTracking();
  f.values.now = 30000;
  await f.controller.startTracking();
  const state = await f.store.read();
  let staleRead = true;
  const otherStore = referenceStore(f.driver, f.data);
  const read = otherStore.read.bind(otherStore);
  otherStore.read = async () => {
    if (staleRead) {
      staleRead = false;
      return stale;
    }
    return read();
  };
  const calls: string[] = [];
  const other = new TrackingController(otherStore, {
    now: () => f.values.now,
    isRunning: async () => true,
    start: async () => {},
    stop: async () => {
      calls.push('stop');
    },
  });
  await assert.rejects(other.stopTracking(), /different walk/);
  assert.deepEqual(calls, []);
  assert.equal((await f.store.read()).sessionId, state.sessionId);
  assert.equal((await f.store.read()).phase, 'tracking');
});

test('projected reviewed display endpoints agree with independently versioned matcher geometry', () => {
  const data = JSON.parse(
    readFileSync(new URL('../tests/fixtures/maps/synthetic-matcher.json', import.meta.url), 'utf8'),
  ) as MatcherBundle;
  const overlay = JSON.parse(
    readFileSync(new URL('../tests/fixtures/maps/synthetic-overlay.json', import.meta.url), 'utf8'),
  ) as {
    pieces: { features: { id: number; geometry: { coordinates: [number, number][] } }[] };
  };
  for (const piece of overlay.pieces.features) {
    const chunk = data.graph.chunks[piece.id - 1],
      edge = data.graph.edges[chunk.edgeId - 1];
    const [longitude, latitude] = piece.geometry.coordinates[0];
    const actual = projectFix({
      longitude,
      latitude,
      timestamp: 10000,
      accuracy: 5,
      mocked: false,
    });
    const expected = pointAt(edge.geometry, chunk.startM);
    assert.ok(Math.hypot(actual.x - expected[0], actual.y - expected[1]) < 0.000001);
  }
});
test('callback batch cap and out-of-order fixes preserve the authoritative replay watermark', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 600000;
  const fixes = Array.from({ length: 513 }, (_, n) => fix(0, 10000 + n * 1000));
  await f.live.ingest(fixes);
  const state = await f.store.readWalk();
  assert.equal(state.state.fixCount, 512);
  assert.equal(state.state.lastFixAtMs, 521000);
  assert.equal(state.checkpoint?.lastSeenTimestampMs, 521000);
  await f.live.ingest([fix(15, 520000), fix(0, 521000)]);
  assert.equal((await f.store.readWalk()).state.fixCount, 512);
  assert.deepEqual((await f.store.readWalk()).checkpoint?.confirmedChunkIds, []);
});

test('bounded reasons and sampling gaps persist without raw fixes and Stop freezes diagnostics', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  f.values.now = 70000;
  await f.live.ingest([fix(90, 70000)]);
  let snapshot = await f.store.readWalk();
  assert.equal(snapshot.diagnostics?.processedFixCount, 4);
  assert.equal(snapshot.diagnostics?.samplingGapCount, 1);
  assert.equal(snapshot.diagnostics?.longestSamplingGapMs, 50000);
  assert.equal(snapshot.diagnostics?.rejectionCounts.gap, 1);
  assert.ok(
    !/"(latitude|longitude|x|y|accuracy|fixes|trace)"/.test(JSON.stringify(snapshot.diagnostics)),
  );
  await f.controller.stopTracking();
  const sealed = await f.store.readWalk();
  f.values.now = 75000;
  await f.live.ingest([fix(105, 75000)]);
  snapshot = await f.store.readWalk();
  assert.deepEqual(snapshot.diagnostics, sealed.diagnostics);
});
test('diagnostic write failure rolls back counters, confirmations and diagnostics together', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  const before = await f.store.readWalk();
  f.driver.failDiagnosticsWrite = true;
  await assert.rejects(() => f.live.ingest([fix(0), fix(15), fix(30)]), /diagnostics-write/);
  assert.deepEqual(await f.store.readWalk(), before);
});
test('tentative IDs are volatile, confirmed totals are graph-based and restored owners have no preview tail', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 15000;
  await f.live.ingest([fix(0), fix(15)]);
  const pending = await f.store.readWalk();
  assert.deepEqual(f.live.tentativeChunkIds(pending), [1]);
  const other = new LiveMatcher(f.store, f.data, () => f.values.now);
  assert.deepEqual(other.tentativeChunkIds(pending), []);
  assert.ok(!JSON.stringify(pending.checkpoint).includes('tentative'));
  f.values.now = 20000;
  await f.live.ingest([fix(30)]);
  const confirmed = await f.store.readWalk();
  const display = localProgress(confirmed, f.data, f.live.tentativeChunkIds(confirmed));
  assert.deepEqual(display.confirmedChunkIds, [1]);
  assert.equal(display.confirmedLengthM, 15);
  assert.deepEqual(display.tentativeChunkIds, [2]);
  await f.controller.stopTracking();
  assert.deepEqual(localProgress(await f.store.readWalk(), f.data, [2]).tentativeChunkIds, []);
});
test('missing diagnostic rows are not reconstructed from existing confirmations', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  f.driver.connection.exec('DELETE FROM matcher_diagnostics;');
  const reloaded = referenceStore(f.driver, f.data);
  await reloaded.initialize();
  await assert.rejects(() => reloaded.readWalk(), /missing/);
});
test('recreated owner and conflicting commit diagnostics are not labelled device interruptions', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  const headless = new LiveMatcher(f.store, f.data, () => f.values.now);
  f.values.now = 25000;
  await headless.ingest([fix(45)]);
  const diagnostics = (await f.store.readWalk()).diagnostics!;
  assert.equal(diagnostics.stateRestoreCount, 1);
  assert.equal(diagnostics.samplingGapCount, 0);
});

test('new graph archives sealed history and starts empty without clearing or transplanting previous confirmations', async (t) => {
  const f = await fixture(t);
  await f.controller.startTracking();
  f.values.now = 20000;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  await f.controller.stopTracking();
  const original = await f.store.readWalk();
  const changed = { ...f.data, graphFingerprint: 'b'.repeat(64) };
  const store = referenceStore(f.driver, changed);
  await store.initialize();
  const archive = await store.readWalk();
  assert.equal(archive.archivedGraph, true);
  assert.equal(archive.checkpoint, null);
  const display = localProgress(archive, changed);
  assert.equal(display.previousGraph, true);
  assert.deepEqual(display.confirmedChunkIds, []);
  f.values.now = 30000;
  const controller = new TrackingController(store, {
    now: () => f.values.now,
    isRunning: async () => false,
    start: async () => {},
    stop: async () => {},
  });
  await controller.startTracking();
  const next = await store.readWalk();
  assert.notEqual(next.state.sessionId, original.state.sessionId);
  assert.deepEqual(next.checkpoint?.confirmedChunkIds, []);
  const old = f.driver.connection
    .prepare('SELECT body FROM matcher_walks WHERE walk_id=?')
    .get(original.state.sessionId) as { body: string };
  assert.deepEqual(JSON.parse(old.body).confirmedChunkIds, [1]);
});

const gpsMetadata = {
  graphFingerprint: 'a'.repeat(64),
  matcherProfile: 'm0-bounded-hypotheses-v3',
  buildRevision: 'fbd0fcb-dirty',
  sampling: { profile: 'walk-dense-2s-2m-v1', timeInterval: 2000, distanceInterval: 2 },
};
const osFix = (timestamp = 10000) => ({
  timestamp,
  coords: {
    latitude: 0.432,
    longitude: 9.386,
    accuracy: 5,
    altitude: 20,
    altitudeAccuracy: 2,
    heading: 0,
    speed: 1.4,
  },
  mocked: false,
  token: 'never-copy',
});
test('GPS recording is off by default, opt-in is bound before SDK start and never carries to the next walk', async (t) => {
  const f = await fixture(t);
  const gps = new GpsStore(f.driver);
  await f.controller.startTracking();
  const first = (await f.store.read()).sessionId;
  await gps.append(first, [osFix()], 10000, 'owner1');
  assert.deepEqual(await gps.list(), []);
  await f.controller.stopTracking();
  f.values.now = 20000;
  await f.controller.startTracking(async (state) => {
    await gps.begin(state.sessionId, true, gpsMetadata);
  });
  const second = (await f.store.read()).sessionId;
  await gps.append(second, [osFix(20000)], 20000, 'owner1');
  assert.equal((await gps.list())[0].eventCount, 1);
  await f.controller.stopTracking();
  f.values.now = 30000;
  await f.controller.startTracking();
  await gps.append((await f.store.read()).sessionId, [osFix(30000)], 30000, 'owner1');
  assert.equal((await gps.list()).length, 1);
  assert.equal((await gps.list())[0].eventCount, 1);
});
test('raw capture keeps duplicates/poor accuracy/all OS events above matcher batch cap and strips unknown fields', async (t) => {
  const f = await fixture(t);
  const gps = new GpsStore(f.driver);
  await f.controller.startTracking((s) => gps.begin(s.sessionId, true, gpsMetadata));
  const id = (await f.store.read()).sessionId;
  const events = Array.from({ length: 600 }, () => osFix());
  events[3].coords.accuracy = 80;
  await gps.append(id, events, 11000, 'owner1');
  await gps.append(id, [osFix()], 12000, 'owner1');
  assert.equal((await gps.list())[0].eventCount, 601);
  assert.equal((await gps.list())[0].batchCount, 2);
  await f.controller.stopTracking();
  const lines: string[] = [];
  await gps.exportLines(id, async (line) => {
    lines.push(...line.trimEnd().split('\n'));
  });
  assert.equal(lines.length, 603);
  assert.equal(JSON.parse(lines[4]).event.coords.accuracy, 80);
  assert.equal(JSON.parse(lines[601]).batchNumber, 2);
  assert.equal(JSON.parse(lines[601]).eventIndex, 0);
  assert.ok(!lines.join('').includes('never-copy'));
  assert.equal(JSON.parse(lines.at(-1)!).complete, true);
});
test('GPS Stop seals before provider stop, late callbacks cannot add events, and export/delete do not affect confirmations', async (t) => {
  const f = await fixture(t);
  const gps = new GpsStore(f.driver);
  await f.controller.startTracking((s) => gps.begin(s.sessionId, true, gpsMetadata));
  const id = (await f.store.read()).sessionId;
  await gps.append(id, [osFix()], 10000, 'owner1');
  await assert.rejects(() => gps.exportLines(id, async () => {}), /Stop/);
  await assert.rejects(() => gps.delete(id), /Stop/);
  f.values.now = 20000;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  await f.controller.stopTracking();
  assert.equal((await gps.list())[0].sealed, true);
  await gps.append(id, [osFix(21000)], 21000, 'late-owner');
  assert.equal((await gps.list())[0].eventCount, 1);
  const before = await f.store.readWalk();
  await gps.delete(id);
  assert.deepEqual(await gps.list(), []);
  assert.deepEqual((await f.store.readWalk()).checkpoint, before.checkpoint);
});
test('GPS owner recreation preserves sequence/batches, rejects cross-walk writes and normalizes non-finite fields', async (t) => {
  const f = await fixture(t);
  const first = new GpsStore(f.driver);
  await f.controller.startTracking((s) => first.begin(s.sessionId, true, gpsMetadata));
  const id = (await f.store.read()).sessionId;
  await first.append(
    id,
    [{ ...osFix(), timestamp: NaN, coords: { ...osFix().coords, accuracy: Infinity } }],
    11000,
    'owner1',
  );
  await new GpsStore(f.driver).append(id, [osFix()], 12000, 'owner2');
  await first.append('old-walk', [osFix()], 13000, 'owner3');
  await f.controller.stopTracking();
  const lines: string[] = [];
  await first.exportLines(id, async (line) => {
    lines.push(...line.trimEnd().split('\n'));
  });
  assert.equal(JSON.parse(lines[1]).event.timestamp, null);
  assert.equal(JSON.parse(lines[1]).event.coords.accuracy, null);
  assert.equal(JSON.parse(lines[2]).owner, 'owner2');
  assert.equal(JSON.parse(lines[2]).sequence, 2);
  assert.deepEqual(gpsEvent({ ...osFix(), email: 'private@example.test' }), gpsEvent(osFix()));
});
test('reaching recording capacity keeps ordinary matching active and stops further raw capture', async (t) => {
  const f = await fixture(t);
  const gps = new GpsStore(f.driver);
  await f.controller.startTracking((s) => gps.begin(s.sessionId, true, gpsMetadata));
  const id = (await f.store.read()).sessionId;
  f.driver.connection.prepare('UPDATE gps_walks SET event_count=250000 WHERE walk_id=?').run(id);
  await gps.append(id, [osFix()], 10000, 'owner1');
  assert.equal((await gps.list())[0].captureError, true);
  assert.equal((await gps.list())[0].sealed, false);
  f.driver.connection.prepare('UPDATE gps_walks SET event_count=0 WHERE walk_id=?').run(id);
  await new GpsStore(f.driver).append(id, [osFix()], 11000, 'owner2');
  assert.equal(f.driver.connection.prepare('SELECT count(*) AS n FROM gps_events').get()?.n, 0);
  f.values.now = 20000;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  assert.equal((await f.controller.getStatus()).providerActive, true);
  assert.equal((await f.store.read()).fixCount, 3);
  await f.controller.stopTracking();
  assert.equal((await gps.list())[0].sealed, true);
});

test('a raw event write error rolls back the batch, flags the recording, and leaves the walk active', async (t) => {
  const f = await fixture(t);
  const gps = new GpsStore(f.driver);
  await f.controller.startTracking((s) => gps.begin(s.sessionId, true, gpsMetadata));
  const id = (await f.store.read()).sessionId;
  f.driver.connection.exec(`CREATE TRIGGER fail_raw_batch BEFORE INSERT ON gps_events
    WHEN NEW.event_index=1 BEGIN SELECT RAISE(ABORT,'synthetic recorder failure'); END;`);
  await gps.append(id, [osFix(), osFix()], 10000, 'owner1');
  assert.equal((await gps.list())[0].captureError, true);
  assert.equal(f.driver.connection.prepare('SELECT count(*) AS n FROM gps_events').get()?.n, 0);
  f.values.now = 20000;
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  assert.equal((await f.controller.getStatus()).providerActive, true);
  assert.equal((await f.store.read()).fixCount, 3);
  await f.controller.stopTracking();
  const lines: string[] = [];
  await gps.exportLines(id, async (line) => {
    lines.push(line);
  });
  assert.equal(JSON.parse(lines[0]).captureComplete, false);
  assert.equal(JSON.parse(lines.at(-1)!).complete, true);
});

test('SQLite export replays the exact synthetic callback stream to the same confirmations without coordinates in results', async (t) => {
  const f = await fixture(t);
  const gps = new GpsStore(f.driver);
  const metadata = { ...gpsMetadata, graphFingerprint: sha256(canonicalJson(f.data.graph)) };
  await f.controller.startTracking((s) => gps.begin(s.sessionId, true, metadata));
  const id = (await f.store.read()).sessionId;
  const raw = [fix(0), fix(15), fix(30)].map((fix) => ({
    timestamp: fix.timestamp,
    coords: {
      ...osFix().coords,
      latitude: fix.latitude,
      longitude: fix.longitude,
      accuracy: fix.accuracy,
    },
    mocked: fix.mocked,
  }));
  f.values.now = 20000;
  await gps.append(id, raw, 20000, 'owner1');
  await f.live.ingest([fix(0), fix(15), fix(30)]);
  await f.controller.stopTracking();
  const stored = (await f.store.readWalk()).checkpoint!;
  const chunks: string[] = [];
  await gps.exportLines(id, async (text) => {
    chunks.push(text);
  });
  async function* records() {
    for (const chunk of chunks) for (const line of chunk.trimEnd().split('\n')) yield line;
  }
  const simulated = await replayPhoneEvents(f.data.graph, records());
  assert.deepEqual(simulated.confirmedChunkIds, stored.confirmedChunkIds);
  assert.equal(simulated.processedFixes, 3);
  assert.equal(simulated.captureComplete, true);
});

test('terminal approach survives ordinary callback batching and seals as IDs/intervals in SQLite, not raw endpoint evidence', async (t) => {
  const data = bundle();
  data.graph = buildGraph({
    ...data.graph,
    edges: [
      {
        ...data.graph.edges[0],
        key: 'roadway',
        from: 'road-a',
        to: 'road-b',
        geometry: [
          [origin[0], origin[1]],
          [origin[0] + 60, origin[1]],
        ],
        startKind: 'dead-end',
        endKind: 'boundary',
      },
      {
        ...data.graph.edges[0],
        key: 'context',
        from: 'path-c',
        to: 'path-d',
        geometry: [
          [origin[0] - 20, origin[1] - 20],
          [origin[0] + 20, origin[1] - 20],
        ],
        startKind: 'context',
        endKind: 'context',
        required: false,
      },
    ],
  });
  data.requiredChunkIds = data.graph.chunks.filter((c) => c.required).map((c) => c.id);
  const f = await fixture(t, data);
  await f.controller.startTracking();
  const point = (x: number, y: number, timestamp: number): IncomingFix => {
    const [longitude, latitude] = projection.inverse([origin[0] + x, origin[1] + y]);
    return { timestamp, longitude, latitude, accuracy: 5, mocked: false };
  };
  for (const [n, y] of [-18, -14, -10, -7, -4, -2.5].entries()) {
    f.values.now = 10000 + n * 2000;
    await f.live.ingest([point(0, y, f.values.now)]);
  }
  let snapshot = await f.store.readWalk();
  assert.deepEqual(snapshot.checkpoint?.terminalArrivals, []);
  assert.ok(
    !/terminalTouch|terminalApproach|tangent|latitude|longitude|"x"|"y"/.test(
      JSON.stringify(snapshot.checkpoint),
    ),
  );
  for (const [n, x] of [3, 6, 10, 14, 18, 22, 26].entries()) {
    f.values.now = 22000 + n * 2000;
    await f.live.ingest([point(x, 0, f.values.now)]);
  }
  snapshot = await f.store.readWalk();
  const edge = data.graph.edges.find((edge) => edge.required)!;
  assert.deepEqual(snapshot.checkpoint?.terminalArrivals, [{ edgeId: edge.id, endpoint: 'start' }]);
  assert.ok(
    snapshot.checkpoint?.confirmedChunkIds.includes(
      data.graph.chunks.find((c) => c.terminalAt === 'start')!.id,
    ),
  );
  await f.controller.stopTracking();
  const sealed = await f.store.readWalk();
  f.values.now += 2000;
  await f.live.ingest([point(30, 0, f.values.now)]);
  assert.deepEqual((await f.store.readWalk()).checkpoint, sealed.checkpoint);
});
test('recreated callback owner does not recover unconfirmed terminal approach from a checkpoint', async (t) => {
  const data = bundle();
  data.graph = buildGraph({
    ...data.graph,
    edges: [{ ...data.graph.edges[0], startKind: 'dead-end', endKind: 'boundary' }],
  });
  const f = await fixture(t, data);
  await f.controller.startTracking();
  const point = (y: number, timestamp: number): IncomingFix => {
    const [longitude, latitude] = projection.inverse([origin[0], origin[1] + y]);
    return { timestamp, longitude, latitude, accuracy: 5, mocked: false };
  };
  for (const [n, y] of [-10, -7, -4, -2.5].entries()) {
    f.values.now = 10000 + n * 2000;
    await f.live.ingest([point(y, f.values.now)]);
  }
  const state = await f.store.readWalk();
  assert.deepEqual(state.checkpoint?.terminalArrivals, []);
  const background = new LiveMatcher(f.store, data, () => f.values.now);
  for (const [n, x] of [3, 6, 10, 14, 18, 22, 26].entries()) {
    f.values.now = 18000 + n * 2000;
    await background.ingest([fix(x, f.values.now)]);
  }
  assert.deepEqual((await f.store.readWalk()).checkpoint?.terminalArrivals, []);
  assert.ok(
    !(await f.store.readWalk()).checkpoint?.confirmedChunkIds.includes(
      data.graph.chunks.find((c) => c.terminalAt === 'start')!.id,
    ),
  );
});

test('warm one-fix callbacks retain slow-junction evidence in SQLite without confirming an unvisited branch or serializing scores', async (t) => {
  const data = bundle();
  data.graph = buildGraph({
    ...data.graph,
    edges: [
      {
        ...data.graph.edges[0],
        key: 'incoming',
        from: 'a',
        to: 'b',
        geometry: [
          [origin[0], origin[1]],
          [origin[0] + 60, origin[1]],
        ],
        startKind: 'boundary',
        endKind: 'junction',
      },
      {
        ...data.graph.edges[0],
        key: 'outgoing',
        from: 'b',
        to: 'c',
        geometry: [
          [origin[0] + 60, origin[1]],
          [origin[0] + 60, origin[1] + 90],
        ],
        startKind: 'junction',
        endKind: 'boundary',
      },
      {
        ...data.graph.edges[0],
        key: 'unvisited',
        from: 'b',
        to: 'd',
        geometry: [
          [origin[0] + 60, origin[1]],
          [origin[0] + 120, origin[1]],
        ],
        startKind: 'junction',
        endKind: 'boundary',
      },
    ],
  });
  data.requiredChunkIds = data.graph.chunks.map((chunk) => chunk.id);
  const f = await fixture(t, data);
  await f.controller.startTracking();
  const positions: [number, number][] = [];
  for (let x = 20; x <= 60; x += 2) positions.push([x, 0]);
  for (let y = 2; y <= 84; y += 2) positions.push([60, y]);
  for (const [n, [x, y]] of positions.entries()) {
    const [longitude, latitude] = projection.inverse([origin[0] + x, origin[1] + y]);
    f.values.now = 10000 + n * 2000;
    await f.live.ingest([
      { timestamp: f.values.now, longitude, latitude, accuracy: 5, mocked: false },
    ]);
    const snapshot = await f.store.readWalk();
    assert.ok(
      !/stationaryPositionScore|scoreStationaryPosition|pathScore|hypotheses|latitude|longitude/.test(
        JSON.stringify(snapshot.checkpoint),
      ),
    );
  }
  const state = await f.store.readWalk(),
    ids = state.checkpoint!.confirmedChunkIds;
  const out = data.graph.edges.find((edge) => edge.key === 'outgoing')!;
  assert.ok(
    data.graph.chunks
      .filter((chunk) => chunk.edgeId === out.id)
      .slice(0, 2)
      .every((chunk) => ids.includes(chunk.id)),
  );
  assert.ok(
    ids.every((id) => data.graph.edges[data.graph.chunks[id - 1].edgeId - 1].key !== 'unvisited'),
  );
  await f.controller.stopTracking();
  assert.deepEqual((await f.store.readWalk()).checkpoint!.confirmedChunkIds, ids);
});
