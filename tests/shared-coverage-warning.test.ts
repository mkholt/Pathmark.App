import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import type { SqlConnection } from '../apps/mobile/src/matching/sql-walk-store.ts';
import { initializeLifecycle } from '../apps/mobile/src/matching/sql-lifecycle-store.ts';
import { SharedCoverageWarningStore } from '../apps/mobile/src/shared-coverage-warning-store.ts';
import { createSharedCoverageAlertPreference } from '../apps/mobile/src/shared-coverage-alert-preference.ts';
import { emptyState } from '../apps/mobile/src/tracking-model.ts';
import type { TrackingState } from '../apps/mobile/src/tracking-model.ts';

async function fixture(db: DatabaseSync) {
  const connection: SqlConnection = {
    execAsync: async (sql) => {
      db.exec(sql);
    },
    getFirstAsync: async <T>(sql: string, ...params: (string | number)[]) =>
      (db.prepare(sql).get(...params) as T) ?? null,
    runAsync: async (sql, ...params) => ({
      changes: Number(db.prepare(sql).run(...params).changes),
    }),
  };
  await initializeLifecycle(connection);
  db.exec(
    'CREATE TABLE matcher_walks(walk_id TEXT PRIMARY KEY, graph_fingerprint TEXT NOT NULL, body TEXT NOT NULL);',
  );
  const store = new SharedCoverageWarningStore(connection);
  const setPhase = (phase: TrackingState['phase'], sessionId = 'walk') =>
    connection.runAsync(
      'UPDATE diagnostic_state SET body=? WHERE id=1;',
      JSON.stringify({ ...emptyState(), phase, sessionId }),
    );
  const checkpoint = (
    confirmedChunkIds: number[],
    tentativeChunkIds: number[] = [],
    graph = 'graph',
    sealed = false,
  ) =>
    connection.runAsync(
      "INSERT OR REPLACE INTO matcher_walks VALUES ('walk',?,?);",
      graph,
      JSON.stringify({ confirmedChunkIds, tentativeChunkIds, sealed }),
    );
  await setPhase('tracking');
  return { store, reopen: () => new SharedCoverageWarningStore(connection), setPhase, checkpoint };
}

test('a partial area warns only on confirmed, graph-bound required roadway overlap', async () => {
  using db = new DatabaseSync(':memory:');
  const { store, checkpoint } = await fixture(db);
  await store.begin('walk', 'graph', [1, 2, 3], [2, 99], false);
  await checkpoint([1, 99], [2]);
  assert.equal(await store.detectAndShouldAlert('walk'), false);
  assert.equal(await store.visible('walk'), null);
  await checkpoint([1, 2], [], 'other-graph');
  await store.detectAndShouldAlert('walk');
  assert.equal(await store.visible('walk'), null);
  await checkpoint([1, 2], [], 'graph', true);
  await store.detectAndShouldAlert('walk');
  assert.equal(await store.visible('walk'), null);
  await checkpoint([1, 2]);
  assert.equal(await store.detectAndShouldAlert('walk'), false, 'phone alert is off');
  assert.equal(await store.visible('walk'), 'roadway');
  assert.equal(await store.claimPhoneAlert('walk'), null);
});

test('an already marked area warns at Start and claims at most one optional phone alert', async () => {
  using db = new DatabaseSync(':memory:');
  const { store, reopen, setPhase } = await fixture(db);
  await store.begin('walk', 'graph', [1, 2], [2, 1], true);
  await setPhase('starting');
  assert.equal(await store.detectAndShouldAlert('walk'), false);
  assert.equal(await store.visible('walk'), null);
  await setPhase('tracking');
  assert.equal(await store.detectAndShouldAlert('walk'), true);
  // A missing OS permission or unsuccessful native delivery never hides the in-app warning.
  assert.equal(await reopen().visible('walk'), 'area');
  assert.deepEqual(
    await Promise.all([store.claimPhoneAlert('walk'), reopen().claimPhoneAlert('walk')]),
    ['area', null],
  );
  assert.equal(await store.detectAndShouldAlert('walk'), false);
  assert.equal(await store.visible('walk'), 'area');
  await store.dismiss('walk');
  assert.equal(await reopen().visible('walk'), null);
  await store.detectAndShouldAlert('walk');
  assert.equal(await store.visible('walk'), null);
});

test('dismissal and Stop suppress unposted alerts and do not carry over to a new walk', async () => {
  using db = new DatabaseSync(':memory:');
  const { store, setPhase } = await fixture(db);
  await store.begin('walk', 'graph', [1], [1], true);
  assert.equal(await store.detectAndShouldAlert('walk'), true);
  await store.dismiss('walk');
  assert.equal(await store.claimPhoneAlert('walk'), null);
  await setPhase('tracking', 'new');
  await store.begin('new', 'graph', [1], [1], true);
  assert.equal(await store.detectAndShouldAlert('walk'), false);
  await store.dismiss('walk');
  assert.equal(await store.detectAndShouldAlert('new'), true);
  assert.equal(await store.visible('new'), 'area');
  await setPhase('stopping', 'new');
  assert.equal(await store.visible('new'), null);
  assert.equal(await store.claimPhoneAlert('new'), null);
  assert.equal(await store.detectAndShouldAlert('new'), false);
});

test('empty or unmarked maps never warn', async () => {
  using db = new DatabaseSync(':memory:');
  const { store, checkpoint } = await fixture(db);
  assert.equal(await store.detectAndShouldAlert('walk'), false, 'no area snapshot');
  await checkpoint([1]);
  for (const [required, shared] of [
    [[], [1]],
    [[1], []],
    [[1], [2]],
  ]) {
    await store.begin('walk', 'graph', required, shared, true);
    assert.equal(await store.detectAndShouldAlert('walk'), false);
    assert.equal(await store.visible('walk'), null);
  }
});

test('phone alerts default to on; muting one walk does not change future walks', async () => {
  const settings = createSharedCoverageAlertPreference({
    getItemAsync: async () => null,
    setItemAsync: async () => assert.fail('muting one walk must not save a device setting'),
  });
  assert.equal(await settings.isEnabled(), true);
  assert.equal(await settings.forWalk(false), true);
  assert.equal(await settings.forWalk(true), false);
  assert.equal(await settings.forWalk(false), true);
});

test('Always off survives reopening on this device and can be turned back on', async () => {
  const persisted = new Map<string, string>();
  const open = () =>
    createSharedCoverageAlertPreference({
      getItemAsync: async (key) => persisted.get(key) ?? null,
      setItemAsync: async (key, value) => {
        persisted.set(key, value);
      },
    });
  await open().setEnabled(false);
  assert.equal(await open().isEnabled(), false);
  assert.equal(await open().forWalk(false), false);
  await open().setEnabled(true);
  assert.equal(await open().forWalk(false), true);
});

test('an unreadable preference does not override a possible saved opt-out', async () => {
  const settings = createSharedCoverageAlertPreference({
    getItemAsync: async () => {
      throw new Error('Preference unavailable');
    },
    setItemAsync: async () => undefined,
  });
  await assert.rejects(settings.isEnabled());
  assert.equal(await settings.forWalk(false), false);
});
