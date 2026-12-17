import { samplePacket } from './map-fixture.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer, sessionCookie } from '../src/server.ts';
import { Store } from '../src/store.ts';
import { approvedTestAccount, testIdentity } from './test-accounts.ts';
const pilotGraph = samplePacket.descriptor,
  pilotBundle = samplePacket.matcher;
import { createMobileApi } from '../../mobile/src/api/client.ts';
import { apiOrigin } from '../../mobile/src/site.ts';
import { appRouter, type Context } from '../src/router.ts';
const context = (store: Store, user: Context['user']): Context => ({
  store,
  user,
  transport: 'bearer',
  csrf: null,
  webOrigin: 'https://synthetic.invalid',
  clearSession: () => {},
});
function fixture() {
  const store = new Store();
  store.registerGraph(samplePacket, true);
  const creator = approvedTestAccount(store, 'synthetic-creator', 'Creator');
  const walker = approvedTestAccount(store, 'synthetic-walker', 'Walker');
  const outsider = approvedTestAccount(store, 'synthetic-outsider', 'Other');
  return {
    store,
    creator,
    walker,
    outsider,
    c: appRouter.createCaller(context(store, creator)),
    w: appRouter.createCaller(context(store, walker)),
    o: appRouter.createCaller(context(store, outsider)),
  };
}
const payload = (mapId: string) => ({
  mapId,
  graphId: pilotGraph.id,
  graphFingerprint: pilotGraph.graphFingerprint,
  policyFingerprint: pilotGraph.policyFingerprint,
  settingsFingerprint: pilotGraph.settingsFingerprint,
  localWalkId: 'synthetic-walk-1',
  startedAtMs: 1000,
  stoppedAtMs: 2000,
  confirmedChunkIds: pilotBundle.requiredChunkIds.slice(0, 2),
});
test('reviewed graph assignment is explicit and creator/walker permissions remain independent', async () => {
  const f = fixture();
  try {
    const map = await f.c.createMap({ name: 'Synthetic area' });
    assert.equal((await f.c.getArea({ id: map.id })).graph, null);
    await assert.rejects(f.o.assignMapGraph({ id: map.id, graphId: pilotGraph.id }));
    await f.c.assignMapGraph({ id: map.id, graphId: pilotGraph.id });
    await assert.rejects(f.o.getArea({ id: map.id }));
    await assert.rejects(f.c.submitCoverage(payload(map.id)));
    await f.w.joinMap({ token: (await f.c.createInvite({ id: map.id })).token });
    assert.equal(
      (await f.w.getArea({ id: map.id })).graph?.graphFingerprint,
      pilotGraph.graphFingerprint,
    );
    await assert.rejects(f.w.assignMapGraph({ id: map.id, graphId: pilotGraph.id }));
  } finally {
    f.store.close();
  }
});
test('sharing is immutable/idempotent, scoped to the graph, and never accepts raw GPS or context targets', async () => {
  const f = fixture();
  try {
    const map = await f.w.createMap({
      name: 'Synthetic test area',
      graphId: pilotGraph.id,
      joinAsWalker: true,
    });
    const input = payload(map.id);
    const receipt = await f.w.submitCoverage(input);
    assert.deepEqual(
      await f.w.submitCoverage({
        ...input,
        confirmedChunkIds: [...input.confirmedChunkIds].reverse(),
      }),
      receipt,
    );
    assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM coverage_walks').get()?.n, 1);
    assert.deepEqual((await f.w.getArea({ id: map.id })).sharedChunkIds, input.confirmedChunkIds);
    await assert.rejects(f.w.submitCoverage({ ...input, confirmedChunkIds: [] }));
    const contextId = pilotBundle.graph.chunks.find((c) => !c.required)!.id;
    for (const invalid of [
      { ...input, localWalkId: 'new', confirmedChunkIds: [contextId] },
      { ...input, localWalkId: 'new', confirmedChunkIds: [999999] },
      {
        ...input,
        localWalkId: 'new',
        confirmedChunkIds: [input.confirmedChunkIds[0], input.confirmedChunkIds[0]],
      },
      { ...input, localWalkId: 'new', graphFingerprint: '0'.repeat(64) },
      { ...input, localWalkId: 'new', policyFingerprint: '0'.repeat(64) },
      { ...input, localWalkId: 'new', settingsFingerprint: '0'.repeat(64) },
      { ...input, localWalkId: 'new', latitude: 1 },
      { ...input, localWalkId: 'new', rawEvents: [] },
      { ...input, localWalkId: 'new', stoppedAtMs: 999 },
    ])
      await assert.rejects(f.w.submitCoverage(invalid));
    const second = await f.w.createMap({
      name: 'Independent area',
      graphId: pilotGraph.id,
      joinAsWalker: true,
    });
    await assert.rejects(f.w.submitCoverage({ ...input, mapId: second.id }));
    assert.deepEqual((await f.w.getArea({ id: second.id })).sharedChunkIds, []);
    assert.equal((await f.w.listCoverageWalks()).length, 1);
    assert.deepEqual(await f.c.listCoverageWalks(), []);
  } finally {
    f.store.close();
  }
});
test('native tRPC wire transport verifies Google identity and never sends a token in URLs or cookies', async () => {
  const f = fixture();
  const session = f.store.newSession(f.creator.id);
  const app = await createServer({
    store: f.store,
    webOrigin: 'https://synthetic.invalid',
    verifyIdentity: async (token) => {
      if (token !== 'synthetic-provider-token') throw new Error('Invalid test credential');
      return testIdentity('synthetic-walker', 'Walker');
    },
  });
  let expired = 0;
  let token = 'synthetic-provider-token';
  const api = createMobileApi(
    'https://synthetic.invalid',
    async () => token,
    () => {
      expired++;
    },
    async (url, init) => {
      assert.ok(!String(url).includes(token));
      assert.equal(init?.credentials, 'omit');
      assert.equal(init?.redirect, 'error');
      const headers = Object.fromEntries(new Headers(init?.headers));
      assert.equal(headers.authorization, `Bearer ${token}`);
      assert.equal(headers.origin, undefined);
      assert.equal(headers.cookie, undefined);
      const response = await app.inject({
        url: new URL(String(url)).pathname + new URL(String(url)).search,
        method: init?.method === 'POST' ? 'POST' : 'GET',
        headers,
        payload: init?.body as string | undefined,
      });
      return new Response(response.body, {
        status: response.statusCode,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  );
  try {
    assert.equal((await api.getSession.query()).id, f.walker.id);
    const map = await api.createMap.mutate({
      name: 'Native synthetic area',
      graphId: pilotGraph.id,
      joinAsWalker: true,
    });
    await api.submitCoverage.mutate(payload(map.id));
    assert.equal((await api.getArea.query({ id: map.id })).sharedChunkIds.length, 2);
    const browser = await app.inject({
      url: '/api/trpc/getSession',
      headers: { authorization: `Bearer ${token}`, origin: 'https://synthetic.invalid' },
    });
    assert.equal(browser.statusCode, 403);
    await app.inject({
      url: '/api/trpc/logout',
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        cookie: `${sessionCookie}=${session.token}`,
        'content-type': 'application/json',
      },
      payload: 'null',
    });
    assert.ok(f.store.session(session.token), 'bearer logout cannot revoke a cookie session');
    token = 'synthetic-invalid-credential';
    await assert.rejects(api.getSession.query());
    assert.equal(expired, 1);
    for (const origin of [
      'http://synthetic.invalid',
      'https://synthetic.invalid/',
      'https://user:secret@synthetic.invalid',
      'https://synthetic.invalid/path',
    ])
      assert.throws(() => apiOrigin(origin));
  } finally {
    await app.close();
    f.store.close();
  }
});

test('concurrent SDK token requests coalesce and failure does not poison later requests', async () => {
  const { singleFlight } = await import('../../mobile/src/api/client.ts');
  let calls = 0;
  let fail = false;
  const request = singleFlight(async () => {
    calls++;
    if (fail) throw new Error('synthetic provider failure');
    return 'synthetic token';
  });
  assert.deepEqual(await Promise.all([request(), request(), request()]), [
    'synthetic token',
    'synthetic token',
    'synthetic token',
  ]);
  assert.equal(calls, 1);
  fail = true;
  await assert.rejects(request());
  fail = false;
  assert.equal(await request(), 'synthetic token');
  assert.equal(calls, 3);
});
