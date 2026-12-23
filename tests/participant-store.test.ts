import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { ParticipantStore } from '../apps/mobile/src/participant-store.ts';
import type { CachedArea } from '../apps/mobile/src/participant-store.ts';
import type { SqlDatabase } from '../apps/mobile/src/matching/sql-walk-store.ts';
import { samplePacket } from '../apps/api/tests/map-fixture.ts';
const pilotGraph = samplePacket.descriptor,
  pilotBundle = samplePacket.matcher;
import { emptyState } from '../apps/mobile/src/tracking-model.ts';
import type { LocalProgress } from '../apps/mobile/src/matching/local-progress.ts';
import { emptyMatchDiagnostics } from '../apps/mobile/src/matching/diagnostics.ts';
const area: CachedArea = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Synthetic test area',
  description: '',
  isCreator: false,
  isWalker: true,
  graphId: pilotGraph.id,
  graph: pilotGraph,
  sharedChunkIds: [],
  sharedLengthM: 0,
  fetchedAt: '2026-11-29T12:00:00Z',
};
async function fixture() {
  const db = new DatabaseSync(':memory:');
  const adapter: SqlDatabase = {
    execAsync: async (sql) => {
      db.exec(sql);
    },
    getFirstAsync: async <T>(sql: string, ...params: (string | number)[]) =>
      (db.prepare(sql).get(...params) as T) ?? null,
    runAsync: async (sql, ...params) => ({
      changes: Number(db.prepare(sql).run(...params).changes),
    }),
    withExclusiveTransactionAsync: async (action) => {
      await action(adapter);
    },
  };
  const store = new ParticipantStore(adapter);
  await store.initialize();
  const status = {
    ...emptyState(),
    sessionId: 'synthetic-walk',
    phase: 'stopped' as const,
    startedAtMs: 1000,
    stoppedAtMs: 2000,
    providerActive: false,
  };
  const progress: LocalProgress = {
    walkId: status.sessionId,
    graphFingerprint: pilotGraph.graphFingerprint,
    policyFingerprint: pilotGraph.policyFingerprint,
    settingsFingerprint: pilotGraph.settingsFingerprint,
    confirmedChunkIds: pilotBundle.requiredChunkIds.slice(0, 2),
    tentativeChunkIds: [999999],
    confirmedLengthM: 30,
    requiredLengthM: pilotGraph.requiredLengthM,
    requiredChunkCount: pilotGraph.requiredChunkCount,
    sealed: true,
    tailState: 'complete',
    diagnostics: emptyMatchDiagnostics(),
  };
  return { db, adapter, store, status, progress };
}
test('offline caches and unshared walks remain original-owner scoped across sign-out', async () => {
  const f = await fixture();
  try {
    await f.store.cache('alice', area);
    assert.equal((await f.store.areas('alice')).length, 1);
    assert.deepEqual(await f.store.areas('bob'), []);
    await f.store.begin('alice', area, f.status.sessionId, 1000);
    await f.store.observe(f.status, f.progress);
    const [walk] = await f.store.walks('alice');
    assert.equal(walk.state, 'pending');
    assert.equal(walk.route, null);
    assert.deepEqual(walk.payload?.confirmedChunkIds, f.progress.confirmedChunkIds);
    const fields = Object.keys(walk.payload!).sort();
    assert.deepEqual(
      fields,
      [
        'confirmedChunkIds',
        'graphFingerprint',
        'graphId',
        'localWalkId',
        'mapId',
        'policyFingerprint',
        'settingsFingerprint',
        'startedAtMs',
        'stoppedAtMs',
      ].sort(),
    );
    assert.deepEqual(await f.store.walks('bob'), []);
    await f.store.clearAccount();
    assert.deepEqual(await f.store.areas('alice'), []);
    assert.equal((await f.store.walks('alice'))[0].state, 'pending');
    await f.store.acknowledge('bob', f.status.sessionId, {
      id: 'wrong-owner',
      receivedAt: 'synthetic',
      confirmedLengthM: 30,
    });
    assert.equal((await f.store.walks('alice'))[0].state, 'pending');
    await f.store.acknowledge('alice', f.status.sessionId, {
      id: 'server-receipt',
      receivedAt: 'synthetic',
      confirmedLengthM: 30,
    });
    assert.equal((await f.store.walks('alice'))[0].state, 'shared');
  } finally {
    f.db.close();
  }
});
test('saved walks and the area cache cannot be used by a different deployment', async () => {
  const f = await fixture();
  try {
    const original = new ParticipantStore(f.adapter, 'https://original.example.invalid');
    const other = new ParticipantStore(f.adapter, 'https://other.example.invalid');
    await f.store.begin('alice', area, 'legacy-walk', 900);
    await original.begin('alice', area, f.status.sessionId, 1000);
    // Device-local Stop can finalize the correct walk without a configured deployment.
    await f.store.observe(f.status, f.progress);
    await original.cache('alice', area);
    assert.equal(await other.area('alice', area.id), null);
    assert.deepEqual(await other.walks('alice'), []);
    assert.deepEqual(
      (await original.walks('alice')).map((walk) => walk.localId),
      [f.status.sessionId],
    );
    assert.deepEqual(
      (await f.store.walks('alice')).map((walk) => walk.localId),
      ['legacy-walk'],
    );
    await other.clearAccount();
    assert.deepEqual(await original.area('alice', area.id), area);
    await original.clearAccount();
    assert.equal(await original.area('alice', area.id), null);
    assert.equal((await original.walks('alice'))[0].state, 'pending');
  } finally {
    f.db.close();
  }
});
test('outbox waits for durable Stop and finalization and never overwrites an immutable queued snapshot', async () => {
  const f = await fixture();
  try {
    await f.store.begin('alice', area, f.status.sessionId, 1000);
    for (const [status, progress] of [
      [{ ...f.status, providerActive: true }, f.progress],
      [f.status, { ...f.progress, sealed: false }],
      [f.status, { ...f.progress, tailState: 'pending' }],
      [f.status, { ...f.progress, walkId: 'another' }],
    ] as const)
      await f.store.observe(status, progress);
    assert.equal((await f.store.walks('alice'))[0].state, 'collecting');
    assert.equal(await f.store.unfinished(f.status.sessionId), true);
    await assert.rejects(
      f.store.observe(f.status, { ...f.progress, policyFingerprint: '0'.repeat(64) }),
    );
    await f.store.observe(f.status, f.progress);
    assert.equal(await f.store.unfinished(f.status.sessionId), false);
    await f.store.observe(f.status, { ...f.progress, confirmedChunkIds: [] });
    assert.deepEqual(
      (await f.store.walks('alice'))[0].payload?.confirmedChunkIds,
      f.progress.confirmedChunkIds,
    );
  } finally {
    f.db.close();
  }
});

test('fresh server permissions cannot fall back to older access when the cache write fails', async () => {
  const { fetchAndCacheArea } = await import('../apps/mobile/src/participant-store.ts');
  const stale = { ...area, isWalker: true };
  const fresh = { ...area, isWalker: false };
  let reads = 0;
  const cache = {
    area: async () => {
      reads++;
      return stale;
    },
    cache: async () => {
      throw new Error('synthetic device write failure');
    },
  };
  await assert.rejects(
    fetchAndCacheArea(
      cache,
      'alice',
      area.id,
      async () => fresh,
      () => true,
    ),
  );
  assert.equal(reads, 0);
  const offline = await fetchAndCacheArea(
    cache,
    'alice',
    area.id,
    async () => {
      throw new Error('synthetic network outage');
    },
    () => true,
  );
  assert.equal(offline.offline, true);
  assert.equal(reads, 1);
  await assert.rejects(
    fetchAndCacheArea(
      cache,
      'alice',
      area.id,
      async () => {
        throw new Error('synthetic access denial');
      },
      () => false,
    ),
  );
  assert.equal(reads, 1);
});

test('sharing verifies the current server account and can retry one walk without transferring another', async () => {
  const { shareForOwner } = await import('../apps/mobile/src/participant-store.ts');
  const f = await fixture();
  try {
    await f.store.begin('alice', area, f.status.sessionId, 1000);
    await f.store.observe(f.status, f.progress);
    let submits = 0;
    const submit = async () => {
      submits++;
      return { id: 'synthetic-receipt', receivedAt: 'synthetic', confirmedLengthM: 30 };
    };
    await assert.rejects(
      shareForOwner(
        f.store,
        'alice',
        async () => ({ id: 'bob', name: '', isAdmin: false, csrfToken: '' }),
        submit,
      ),
    );
    assert.equal(submits, 0);
    await shareForOwner(
      f.store,
      'alice',
      async () => ({ id: 'alice', name: '', isAdmin: false, csrfToken: '' }),
      submit,
      'another-walk',
    );
    assert.equal(submits, 0);
    await shareForOwner(
      f.store,
      'alice',
      async () => ({ id: 'alice', name: '', isAdmin: false, csrfToken: '' }),
      submit,
      f.status.sessionId,
    );
    assert.equal(submits, 1);
    assert.equal((await f.store.walks('alice'))[0].state, 'shared');
  } finally {
    f.db.close();
  }
});

test('bulk sharing skips walk-specific tRPC rejections but stops on session and connection failures', async () => {
  const { shareForOwner } = await import('../apps/mobile/src/participant-store.ts');
  const { walkShareRejection } = await import('../apps/mobile/src/api/client.ts');
  const { TRPCClientError } = await import('@trpc/client');
  const f = await fixture();
  const receipt = { id: 'synthetic-receipt', receivedAt: 'synthetic', confirmedLengthM: 30 };
  const getSession = async () => ({ id: 'alice', name: '', isAdmin: false, csrfToken: '' });
  const rpc = (code: string, httpStatus: number) =>
    TRPCClientError.from({
      error: {
        message: 'synthetic',
        code: -32000,
        data: { code, httpStatus, path: 'submitCoverage' },
      },
    });
  try {
    const ids = ['revoked-walk', 'conflict-walk', 'invalid-walk', 'eligible-walk'];
    for (const localId of ids) {
      await f.store.begin('alice', area, localId, 1000 + ids.indexOf(localId));
      await f.store.observe(
        { ...f.status, sessionId: localId },
        { ...f.progress, walkId: localId },
      );
    }
    for (const error of [
      rpc('UNAUTHORIZED', 401),
      rpc('FORBIDDEN', 403),
      rpc('TOO_MANY_REQUESTS', 429),
      new Error('synthetic offline'),
    ]) {
      let attempts = 0;
      await assert.rejects(
        shareForOwner(
          f.store,
          'alice',
          getSession,
          async () => {
            attempts++;
            throw error;
          },
          undefined,
          walkShareRejection,
        ),
        (failure: unknown) => failure === error,
      );
      assert.equal(attempts, 1);
    }
    const attempted: string[] = [];
    const rejections = await shareForOwner(
      f.store,
      'alice',
      getSession,
      async (payload) => {
        attempted.push(payload.localWalkId);
        if (payload.localWalkId === ids[0]) throw rpc('NOT_FOUND', 404);
        if (payload.localWalkId === ids[1]) throw rpc('CONFLICT', 409);
        if (payload.localWalkId === ids[2]) throw rpc('BAD_REQUEST', 400);
        return receipt;
      },
      undefined,
      walkShareRejection,
    );
    assert.deepEqual(attempted, ids);
    assert.deepEqual(rejections, {
      'revoked-walk': 'unavailable',
      'conflict-walk': 'conflict',
      'invalid-walk': 'invalid',
    });
    const walks = await f.store.walks('alice');
    assert.deepEqual(
      walks.slice(0, 3).map((walk) => walk.state),
      ['pending', 'pending', 'pending'],
    );
    assert.ok(walks.slice(0, 3).every((walk) => walk.payload && !walk.receipt));
    assert.equal(walks[3].state, 'shared');
    assert.deepEqual(walks[3].receipt, receipt);
  } finally {
    f.db.close();
  }
});

test('discard removes only the original owner/server’s pending walk and finalization cannot revive it', async () => {
  const f = await fixture();
  const first = new ParticipantStore(f.adapter, 'https://first.example.invalid');
  const second = new ParticipantStore(f.adapter, 'https://second.example.invalid');
  const id = f.status.sessionId;
  try {
    await first.begin('alice', area, id, f.status.startedAtMs);
    assert.equal(await first.discard('alice', id), false, 'cannot discard a collecting walk');
    await first.observe(f.status, f.progress);
    assert.equal(await first.discard('bob', id), false);
    assert.equal(await second.discard('alice', id), false);
    assert.equal((await first.walks('alice'))[0].state, 'pending');
    assert.equal(await first.discard('alice', id), true);
    await first.observe(f.status, f.progress);
    assert.deepEqual(await first.walks('alice'), []);
    assert.equal(await first.discard('alice', id), false);

    await first.begin('alice', area, id, f.status.startedAtMs);
    await first.observe(f.status, f.progress);
    await first.acknowledge('alice', id, {
      id: 'receipt',
      receivedAt: 'synthetic',
      confirmedLengthM: 30,
    });
    assert.equal(await first.discard('alice', id), false, 'uploaded walks cannot be discarded');
    assert.equal((await first.walks('alice'))[0].state, 'shared');
    await first.removeUploadedCopy('bob', 'receipt');
    await second.removeUploadedCopy('alice', 'receipt');
    await first.removeUploadedCopy('alice', 'wrong-receipt');
    assert.equal((await first.walks('alice'))[0].state, 'shared');
    await first.removeUploadedCopy('alice', 'receipt');
    await first.observe(f.status, f.progress);
    assert.deepEqual(await first.walks('alice'), []);
  } finally {
    f.db.close();
  }
});

test('route walks keep the starting route offline and only queue confirmed sections in it', async () => {
  const f = await fixture();
  try {
    const route = { name: 'Route 1', chunkIds: [f.progress.confirmedChunkIds[0]] };
    const routePlan = { revision: 'synthetic-plan', routes: [route] };
    await f.store.cache('alice', { ...area, routePlan });
    assert.deepEqual((await f.store.area('alice', area.id))?.routePlan, routePlan);
    await f.store.begin('alice', area, f.status.sessionId, 1000, route);
    await f.store.cache('alice', { ...area, routePlan: null });
    const reopened = new ParticipantStore(f.adapter);
    assert.deepEqual((await reopened.walks('alice'))[0].route, route);
    assert.deepEqual(await reopened.walks('bob'), []);
    await reopened.observe(f.status, f.progress);
    const [walk] = await reopened.walks('alice');
    assert.deepEqual(walk.route, route);
    assert.deepEqual(walk.payload?.confirmedChunkIds, route.chunkIds);
    assert.equal(walk.payload?.graphId, pilotGraph.id);
    assert.ok(walk.payload && !('route' in walk.payload));
  } finally {
    f.db.close();
  }
});
