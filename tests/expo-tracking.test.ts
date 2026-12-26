import test from 'node:test';
import assert from 'node:assert/strict';
import {
  StopPersistenceError,
  stopFailureMessage,
  TrackingController,
} from '../apps/mobile/src/tracking-controller.ts';
import { emptyState, decodeState } from '../apps/mobile/src/tracking-model.ts';
import type { StateStore, TrackingPort, TrackingState } from '../apps/mobile/src/tracking-model.ts';
class MemoryStore implements StateStore {
  state = emptyState();
  fail = false;
  async read() {
    return structuredClone(this.state);
  }
  async update(change: (s: TrackingState) => TrackingState) {
    if (this.fail) throw new Error('simulated storage failure');
    this.state = change(structuredClone(this.state));
    return this.read();
  }
}
function fixture(store = new MemoryStore()) {
  const calls: string[] = [];
  const values = {
    running: false,
    now: 10000,
    failStart: false,
    failStop: false,
  };
  const port: TrackingPort = {
    now: () => values.now,
    isRunning: async () => values.running,
    start: async () => {
      calls.push('start');
      if (values.failStart) throw new Error('provider');
      values.running = true;
    },
    stop: async () => {
      calls.push('stop');
      if (values.failStop) throw new Error('provider');
      values.running = false;
    },
  };
  return { store, calls, values, controller: new TrackingController(store, port) };
}
test('Explicit Start registers background collection and permits only one session', async () => {
  const f = fixture();
  const state = await f.controller.startTracking();
  assert.equal(state.phase, 'tracking');
  assert.equal(state.providerActive, true);
  assert.deepEqual(f.calls, ['start']);
  await assert.rejects(f.controller.startTracking(), /already registered/);
});
test('Expo Stop writes the durable barrier before provider stop and does not wait for networking', async () => {
  const f = fixture();
  await f.controller.startTracking();
  const result = await f.controller.stopTracking();
  assert.equal(result.phase, 'stopped');
  assert.equal(result.providerActive, false);
  assert.equal(f.store.state.reason, 'app-stop');
  assert.ok(f.calls.includes('stop'));
});
test('Sign-out Stop unregisters an active walk and preserves an idle or interrupted walk', async () => {
  const f = fixture();
  assert.equal((await f.controller.stopTracking({ onlyIfActive: true })).phase, 'inactive');
  assert.deepEqual(f.calls, []);
  const walk = await f.controller.startTracking();
  const result = await f.controller.stopTracking({ onlyIfActive: true });
  assert.equal(result.sessionId, walk.sessionId);
  assert.equal(result.phase, 'stopped');
  assert.equal(result.reason, 'app-stop');
  assert.equal(result.providerActive, false);

  const next = await f.controller.startTracking();
  const interrupted = await f.controller.taskFailed(next.sessionId);
  assert.equal(interrupted.phase, 'interrupted');
  const calls = [...f.calls];
  assert.deepEqual(await f.controller.stopTracking({ onlyIfActive: true }), interrupted);
  assert.deepEqual(f.calls, calls);
});
test('Sign-out Stop removes orphaned registrations without finalizing an interrupted walk', async () => {
  const f = fixture();
  f.values.running = true;
  f.values.failStop = true;
  await assert.rejects(f.controller.stopTracking({ onlyIfActive: true }), /not confirmed/);
  assert.equal(f.values.running, true);
  f.values.failStop = false;
  const result = await f.controller.stopTracking({ onlyIfActive: true });
  assert.equal(result.phase, 'interrupted');
  assert.equal(result.providerActive, false);
});
test('Delayed location callbacks cannot advance counters after Stop', async () => {
  const f = fixture();
  await f.controller.startTracking();
  await f.controller.ingest([{ timestamp: 10000, accuracy: 5, mocked: false }]);
  await f.controller.stopTracking();
  f.values.now = 12000;
  await f.controller.ingest([{ timestamp: 12000, accuracy: 5, mocked: false }]);
  assert.equal(f.store.state.fixCount, 1);
  assert.equal(f.store.state.phase, 'stopped');
});

test('Start failure unregisters partial provider state', async () => {
  const f = fixture();
  f.values.failStart = true;
  await assert.rejects(f.controller.startTracking(), /could not start/);
  assert.equal(f.store.state.phase, 'interrupted');
  assert.equal(f.values.running, false);
  assert.ok(f.calls.includes('stop'));
});

test('Persistence failure still attempts provider Stop', async () => {
  const f = fixture();
  await f.controller.startTracking();
  f.store.fail = true;
  await assert.rejects(f.controller.stopTracking(), (error: unknown) => {
    assert.ok(error instanceof StopPersistenceError);
    assert.equal(stopFailureMessage(error), 'Collection stopped. Final save needs a retry.');
    return true;
  });
  assert.equal(f.values.running, false);
  assert.ok(f.calls.includes('stop'));
});
test('Provider stop failure remains visibly unconfirmed and blocks a new start', async () => {
  const f = fixture();
  await f.controller.startTracking();
  f.values.failStop = true;
  await assert.rejects(f.controller.stopTracking(), /not confirmed/);
  assert.equal(f.store.state.phase, 'interrupted');
  assert.equal((await f.controller.getStatus()).providerActive, true);
  await assert.rejects(f.controller.startTracking());
});

test('Warm recovery keeps a live registered task; vanished provider interrupts without restarting', async () => {
  const f = fixture();
  await f.controller.startTracking();
  assert.equal((await f.controller.reconcileOnOpen()).phase, 'tracking');
  f.values.running = false;
  assert.equal((await f.controller.reconcileOnOpen()).phase, 'interrupted');
  assert.equal(f.calls.filter((v) => v === 'start').length, 1);
});
test('Duplicate/out-of-order/old-session timestamps do not advance sample counters', async () => {
  const f = fixture();
  await f.controller.startTracking();
  f.values.now = 12000;
  await f.controller.ingest([
    { timestamp: 9999, accuracy: 5, mocked: false },
    { timestamp: 10000, accuracy: 5, mocked: false },
    { timestamp: 10000, accuracy: 5, mocked: false },
    { timestamp: 11000, accuracy: 40, mocked: false },
    { timestamp: 12000, accuracy: 5, mocked: true },
  ]);
  assert.equal(f.store.state.fixCount, 3);
  assert.equal(f.store.state.goodFixCount, 1);
  assert.equal(f.store.state.mockedFixCount, 1);
  assert.equal(f.store.state.rejectedFixCount, 2);
});
test('State decode retains only known counters and rejects broken schema', () => {
  const data = { ...emptyState(), latitude: 56, longitude: 10, email: 'private@example.test' };
  assert.deepEqual(decodeState(JSON.stringify(data)), emptyState());
  assert.throws(() => decodeState(JSON.stringify({ ...data, schemaVersion: 1 })));
});

test('Recovery with unreadable storage still attempts SDK stop', async () => {
  const f = fixture();
  await f.controller.startTracking();
  f.store.read = async () => {
    throw new Error('broken state row');
  };
  await assert.rejects(f.controller.reconcileOnOpen(), /unreadable/);
  assert.equal(f.values.running, false);
  assert.ok(f.calls.includes('stop'));
});
test('Repeated in-app Stop is idempotent', async () => {
  const f = fixture();
  await f.controller.startTracking();
  await f.controller.stopTracking();
  const stamp = f.store.state.stoppedAtMs;
  f.values.now += 1000;
  await f.controller.stopTracking();
  assert.equal(f.store.state.phase, 'stopped');
  assert.equal(f.store.state.stoppedAtMs, stamp);
  assert.equal(f.values.running, false);
});

test('Background callbacks continue through a new JS controller without runtime-ID cancellation', async () => {
  const first = fixture();
  await first.controller.startTracking();
  const background = fixture(first.store);
  background.values.running = true;
  background.values.now = 12000;
  await background.controller.ingest([{ timestamp: 12000, accuracy: 5, mocked: false }]);
  assert.equal(first.store.state.fixCount, 1);
  assert.equal(first.store.state.phase, 'tracking');
  assert.ok(!background.calls.includes('stop'));
});
test('Reopening the app does not restart or cancel a registered active walk', async () => {
  const first = fixture();
  await first.controller.startTracking();
  const reopened = fixture(first.store);
  reopened.values.running = true;
  assert.equal((await reopened.controller.reconcileOnOpen()).phase, 'tracking');
  assert.deepEqual(reopened.calls, []);
});
test('Old persisted language/runtime fields are discarded without losing walk counters', () => {
  const current = { ...emptyState(), fixCount: 4 };
  assert.deepEqual(
    decodeState(JSON.stringify({ ...current, runtimeId: 'obsolete', language: 'da' })),
    current,
  );
});
test('Reopening after an unfinished Stop completes unregister rather than resuming', async () => {
  const f = fixture();
  await f.controller.startTracking();
  f.store.state.phase = 'stopping';
  assert.equal((await f.controller.reconcileOnOpen()).phase, 'stopped');
  assert.equal(f.values.running, false);
});
