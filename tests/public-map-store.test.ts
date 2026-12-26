import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { PublicMapStore, ExplicitStartGate } from '../apps/mobile/src/public-map-store.ts';
import { samplePacket } from '../apps/api/tests/map-fixture.ts';
import { validateMapPacket } from '../packages/maps/src/index.ts';
import { metricProjection, areaMetricSrid } from '../packages/graph-codec/src/projection.ts';
function fixture() {
  const db = new DatabaseSync(':memory:');
  const connection = {
    execAsync: async (sql: string) => {
      db.exec(sql);
    },
    getFirstAsync: async <T>(sql: string, ...params: (string | number)[]) =>
      (db.prepare(sql).get(...params) as T) ?? null,
    runAsync: async (sql: string, ...params: (string | number)[]) => ({
      changes: Number(db.prepare(sql).run(...params).changes),
    }),
  };
  return { db, connection, store: new PublicMapStore(connection) };
}
test('selected public map packets survive a new runtime and reject changed identities', async () => {
  const f = fixture();
  try {
    await f.store.initialize();
    await f.store.select(samplePacket);
    const restored = new PublicMapStore(f.connection);
    assert.equal(
      (await restored.selected())?.descriptor.graphFingerprint,
      samplePacket.descriptor.graphFingerprint,
    );
    const changed = JSON.parse(JSON.stringify(samplePacket));
    changed.descriptor.name = 'Changed name';
    await assert.rejects(f.store.put(changed));
    const corrupted = JSON.parse(JSON.stringify(samplePacket));
    corrupted.descriptor.policyFingerprint = '0'.repeat(64);
    assert.throws(() => validateMapPacket(corrupted));
    const wrongOverlay = JSON.parse(JSON.stringify(samplePacket));
    wrongOverlay.overlay.pieces.features[0].geometry.coordinates[0][0] += 0.00001;
    assert.throws(() => validateMapPacket(wrongOverlay));
    f.db.prepare('DELETE FROM map_packets').run();
    await assert.rejects(restored.selected());
  } finally {
    f.db.close();
  }
});
test('explicit Stop cancels queued/in-flight Starts without blocking a later explicit Start', async () => {
  const gate = new ExplicitStartGate();
  let allow: () => void = () => {};
  const wait = new Promise<void>((resolve) => {
    allow = resolve;
  });
  let calls = 0;
  const pending = gate.run(async (check) => {
    await wait;
    check();
    calls++;
  });
  const queued = gate.run(async () => {
    calls++;
  });
  await Promise.resolve();
  gate.cancelPending();
  allow();
  await assert.rejects(pending);
  await assert.rejects(queued);
  assert.equal(calls, 0);
  await gate.run(async (check) => {
    check();
    calls++;
  });
  assert.equal(calls, 1);
});
test('Signing out cancels an in-flight Start and blocks new Starts until cleanup finishes', async () => {
  const gate = new ExplicitStartGate();
  let finishPreparation = () => {};
  const preparation = new Promise<void>((resolve) => {
    finishPreparation = resolve;
  });
  let finishStop = () => {};
  const stop = new Promise<void>((resolve) => {
    finishStop = resolve;
  });
  const pendingStart = gate.run(async (check) => {
    await preparation;
    check();
    assert.fail('Start must not proceed after sign-out begins');
  });
  await Promise.resolve();
  const blocked = gate.whileBlocked(async () => {
    await stop;
    throw new Error('Stop could not be confirmed');
  });
  finishPreparation();
  await assert.rejects(pendingStart, /cancelled by Stop/);
  await assert.rejects(
    gate.run(async () => assert.fail('Start must stay blocked')),
    /paused/,
  );
  finishStop();
  await assert.rejects(blocked, /Stop could not be confirmed/);
  assert.equal(await gate.run(async () => 'explicit retry'), 'explicit retry');
});

test('global metric projections select northern/southern UTM and retain the sample ETRS transform', () => {
  for (const [lon, lat, expected] of [
    [-73.98, 40.75, 32618],
    [151.2, -33.8, 32756],
    [7, 55, 25832],
  ]) {
    const srid = areaMetricSrid(lon, lat);
    assert.equal(srid, expected);
    const projection = metricProjection(srid),
      metric = projection.forward([lon, lat]),
      wgs = projection.inverse(metric);
    assert.ok(Math.abs(wgs[0] - lon) < 1e-6 && Math.abs(wgs[1] - lat) < 1e-6);
  }
});
import { SqlWalkStore } from '../apps/mobile/src/matching/sql-walk-store.ts';
import { LiveHmmMatcher } from '../apps/mobile/src/matching/live-hmm.ts';
import { TrackingController } from '../apps/mobile/src/tracking-controller.ts';
import { rollingCodec } from '../packages/offline-matcher/src/checkpoint-codec.ts';
import { createHmmProgressReader } from '../apps/mobile/src/matching/hmm-progress.ts';
import { prepareAreaDraft, convertAreaDraft } from '../apps/api/src/areas.ts';
import type { SqlDatabase } from '../apps/mobile/src/matching/sql-walk-store.ts';
import type { RollingCheckpoint } from '../packages/offline-matcher/src/rolling.ts';
test('headless matching uses the cached global CRS and restores durable confirmations', async () => {
  const f = fixture();
  let running = false,
    now = 10000;
  const adapter: SqlDatabase = {
    ...f.connection,
    withExclusiveTransactionAsync: async (action) => {
      f.db.exec('BEGIN IMMEDIATE');
      try {
        await action(f.connection);
        f.db.exec('COMMIT');
      } catch (error) {
        f.db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  try {
    const lon = -73.985,
      lat = 40.75;
    const boundary = {
      type: 'Feature' as const,
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [lon - 0.001, lat - 0.001],
            [lon + 0.001, lat - 0.001],
            [lon + 0.001, lat + 0.001],
            [lon - 0.001, lat + 0.001],
            [lon - 0.001, lat - 0.001],
          ] as [number, number][],
        ],
      },
    };
    const xml = `<osm version="0.6"><node id="1" lon="${lon - 0.002}" lat="${lat}"/><node id="2" lon="${lon + 0.002}" lat="${lat}"/><way id="100"><nd ref="1"/><nd ref="2"/><tag k="highway" v="residential"/></way></osm>`;
    const draft = prepareAreaDraft(
        'synthetic-map',
        'Global test',
        boundary,
        { xml, url: 'synthetic-osm', retrievedAt: '2026-11-30T10:00:00Z' },
        null,
      ),
      packet = convertAreaDraft(draft, 'Global test', ['100']);
    await f.store.initialize();
    await f.store.select(packet);
    const cached = (await new PublicMapStore(f.connection).selected())!;
    const store = new SqlWalkStore<RollingCheckpoint>(
      adapter,
      cached.matcher,
      rollingCodec(cached.matcher.graph, cached.policy),
    );
    await store.initialize();
    const controller = new TrackingController(store, {
      now: () => now,
      isRunning: async () => running,
      start: async () => {
        running = true;
      },
      stop: async () => {
        running = false;
      },
    });
    const state = await controller.startTracking();
    const live = new LiveHmmMatcher(store, cached.matcher, cached.policy, () => now);
    const edge = cached.matcher.graph.edges.find((e) => e.required)!,
      projection = metricProjection(cached.matcher.graph.metricSrid),
      start = edge.geometry[0],
      end = edge.geometry.at(-1)!;
    const fixes = Array.from({ length: 31 }, (_, i) => {
      const t = i / 30;
      const wgs = projection.inverse([
        start[0] + t * (end[0] - start[0]),
        start[1] + t * (end[1] - start[1]),
      ]);
      return {
        timestamp: 10000 + i * 2000,
        longitude: wgs[0],
        latitude: wgs[1],
        accuracy: 3,
        mocked: false,
      };
    });
    now = fixes.at(-1)!.timestamp;
    await live.ingest(fixes, state.sessionId);
    await controller.stopTracking();
    await live.finalizeStopped(state.sessionId);
    const restored = new SqlWalkStore<RollingCheckpoint>(
      adapter,
      cached.matcher,
      rollingCodec(cached.matcher.graph, cached.policy),
    );
    await restored.initialize();
    const progress = createHmmProgressReader(
      cached.matcher,
      cached.policy,
    )(await restored.readWalk());
    assert.equal(progress.graphFingerprint, cached.descriptor.graphFingerprint);
    assert.ok(progress.confirmedChunkIds.length > 0);
    assert.equal(progress.sealed, true);
    assert.equal(running, false);
  } finally {
    f.db.close();
  }
});
