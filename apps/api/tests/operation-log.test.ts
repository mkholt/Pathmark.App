import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createServer, loginCookie, sessionCookie, type ServerOptions } from '../src/server.ts';
import { Store } from '../src/store.ts';
import { samplePacket } from './map-fixture.ts';
import { approvedTestAccount, testIdentity } from './test-accounts.ts';

import { logAreaImportEvent, operationCounts } from '../src/operation-log.ts';

const origin = 'https://synthetic.invalid';
const privateMarker = 'synthetic-private-value';
const identity = testIdentity(privateMarker);

async function fixture(t: TestContext, overrides: Partial<ServerOptions> = {}) {
  const store = new Store();
  const account = approvedTestAccount(store, identity.subject);
  const warn = t.mock.method(console, 'warn', (_line: string) => {});
  const app = await createServer({
    store,
    webOrigin: origin,
    verifyIdentity: async () => identity,
    ...overrides,
  });
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= app.close());
  t.after(async () => {
    await close();
    store.close();
  });
  const post = (
    procedure: string,
    payload: object,
    headers: Record<string, string> = { authorization: `Bearer ${privateMarker}` },
  ) => app.inject({ method: 'POST', url: `/api/trpc/${procedure}`, headers, payload });
  const logs = (...forbidden: string[]) =>
    warn.mock.calls.map(({ arguments: [line] }) => {
      for (const value of [privateMarker, account.id, ...forbidden])
        assert.ok(!line.includes(value));
      const { timestamp, ...fields } = JSON.parse(line);
      assert.ok(Number.isFinite(Date.parse(timestamp)));
      return fields;
    });
  return { app, store, account, post, logs, close };
}

function operationEvent(fields: Record<string, unknown>) {
  const { requestId, elapsedMs, ...event } = fields;
  assert.match(String(requestId), /^[0-9a-f-]{36}$/);
  assert.ok(Number.isInteger(elapsedMs) && Number(elapsedMs) >= 0);
  return event;
}

function counterEvent(fields: Record<string, unknown>, counts: Record<string, number>) {
  const { windowMs, ...event } = fields;
  assert.ok(Number.isInteger(windowMs) && Number(windowMs) >= 0);
  assert.deepEqual(event, { event: 'operation_counts', severity: 'warn', counts });
}

test('HTTP and tRPC failures each log once, using a route template or registered procedure only', async (t) => {
  const f = await fixture(t);
  const session = f.store.newSession(f.account.id);
  t.mock.method(f.store, 'session', () => {
    throw new Error(privateMarker);
  });
  const trpcFailure = await f.app.inject({
    url: `/api/trpc/getSession?unused=${privateMarker}`,
    headers: { cookie: `${sessionCookie}=${session.token}`, 'request-id': privateMarker },
  });
  assert.equal(trpcFailure.statusCode, 500);
  assert.equal(trpcFailure.json().error.message, 'The request could not be completed.');
  // The existing Fastify error handler maps unsupported media to 500 before tRPC runs.
  const fastifyFailure = await f.app.inject({
    url: `/api/trpc/${privateMarker}`,
    method: 'POST',
    headers: { 'content-type': 'image/png' },
    payload: privateMarker,
  });
  assert.equal(fastifyFailure.statusCode, 500);
  assert.equal((await f.app.inject({ url: '/api/trpc/getSession' })).statusCode, 401);
  assert.equal((await f.app.inject({ url: '/health' })).statusCode, 200);
  await f.close();
  assert.deepEqual(f.logs(session.token).map(operationEvent), [
    { event: 'api_request_failed', severity: 'error', procedure: 'getSession', status: 500 },
    { event: 'api_request_failed', severity: 'error', route: '/api/trpc/:path', status: 500 },
  ]);
});

test('coverage rejections are aggregated separately without recording walk or map data', async (t) => {
  const f = await fixture(t);
  const graph = samplePacket.descriptor;
  f.store.registerGraph(samplePacket, true);
  const map = f.store.createMap(f.account, {
    name: privateMarker,
    graphId: graph.id,
    joinAsWalker: true,
  });
  const payload = {
    mapId: map.id,
    graphId: graph.id,
    graphFingerprint: graph.graphFingerprint,
    policyFingerprint: graph.policyFingerprint,
    settingsFingerprint: graph.settingsFingerprint,
    localWalkId: privateMarker,
    startedAtMs: 1000,
    stoppedAtMs: 2000,
    confirmedChunkIds: samplePacket.matcher.requiredChunkIds.slice(0, 2),
  };
  const submit = (overrides: object = {}) => f.post('submitCoverage', { ...payload, ...overrides });
  assert.equal((await submit()).statusCode, 200);
  assert.equal((await submit()).statusCode, 200);
  for (const change of [
    { graphId: 'unavailable-version' },
    { graphFingerprint: '0'.repeat(64) },
    { policyFingerprint: '0'.repeat(64) },
    { settingsFingerprint: '0'.repeat(64) },
    { confirmedChunkIds: [999999] },
    { confirmedChunkIds: [] },
  ])
    assert.equal((await submit(change)).statusCode, 409);
  t.mock.method(f.store, 'submitCoverage', () => {
    throw new Error(privateMarker);
  });
  assert.equal((await submit()).statusCode, 500);
  await f.close();
  const events = f.logs(map.id, graph.id, graph.policyFingerprint);
  assert.equal(events.length, 2);
  assert.deepEqual(operationEvent(events[0]), {
    event: 'api_request_failed',
    severity: 'error',
    procedure: 'submitCoverage',
    status: 500,
  });
  counterEvent(events[1], {
    coverage_map_version_unavailable: 1,
    coverage_graph_mismatch: 1,
    coverage_policy_mismatch: 1,
    coverage_settings_mismatch: 1,
    coverage_invalid_sections: 1,
    coverage_payload_conflict: 1,
  });
});

test('auth and HTTP rate-limit diagnostics are aggregate counts only', async (t) => {
  let nonce: string | undefined;
  let outcome = 'reject';
  const f = await fixture(t, {
    googleClientId: 'synthetic-client',
    verifyIdentity: async () => {
      if (outcome === 'reject') throw new Error(privateMarker);
      if (outcome === 'mismatch') return { ...identity, nonce: privateMarker };
      return { ...testIdentity('not-approved'), nonce };
    },
  });
  const prepare = async () => {
    nonce = (await f.app.inject({ url: '/api/trpc/getWebSignInOptions' })).json().result.data
      .nonce as string;
    return { origin, cookie: `${loginCookie}=${nonce}`, 'x-csrf-token': nonce };
  };
  const signIn = (headers: Record<string, string>) =>
    f.post('signInWithGoogle', { credential: privateMarker }, headers);
  const headers = await prepare();
  const originalNonce = nonce!;
  assert.equal(
    (await signIn({ ...headers, origin: `https://${privateMarker}.invalid` })).statusCode,
    403,
  );
  assert.equal((await signIn({ ...headers, 'x-csrf-token': privateMarker })).statusCode, 403);
  assert.equal((await signIn(headers)).statusCode, 401);
  assert.equal((await signIn(headers)).statusCode, 403); // The challenge was already used.
  outcome = 'mismatch';
  assert.equal((await signIn(await prepare())).statusCode, 401);
  outcome = 'unapproved';
  assert.equal((await signIn(await prepare())).statusCode, 403);
  // A separate remote key exercises the real HTTP limiter without affecting sign-in.
  for (let index = 0; index < 182; index++)
    assert.equal(
      (await f.app.inject({ url: '/health', remoteAddress: '192.0.2.1' })).statusCode,
      index < 180 ? 200 : 429,
    );
  await f.close();
  const events = f.logs(originalNonce, nonce!, '192.0.2.1', 'not-approved');
  assert.equal(events.length, 1);
  counterEvent(events[0], {
    auth_origin_rejected: 1,
    auth_csrf_rejected: 1,
    auth_google_verification_failed: 1,
    auth_challenge_expired_or_used: 1,
    auth_nonce_mismatch: 1,
    auth_beta_access_denied: 1,
    http_rate_limited: 2,
  });
});

test('the logger rejects unregistered codes, wrong delivery modes and wrong import stages', (t) => {
  const warn = t.mock.method(console, 'warn', (_line: string) => {});
  const details = {
    importId: 'synthetic-import',
    stage: 'fetch_source' as const,
    source: 'snapshot' as const,
    elapsedMs: 0,
    raw: privateMarker,
  };
  logAreaImportEvent(privateMarker as never, details);
  logAreaImportEvent('auth_nonce_mismatch' as never, details);
  logAreaImportEvent('save_draft_failed', details);
  const counters = operationCounts();
  counters.count(privateMarker as never);
  counters.count('snapshot_stale' as never);
  counters.close();
  assert.equal(warn.mock.callCount(), 0);

  logAreaImportEvent('snapshot_stale', details);
  assert.equal(warn.mock.callCount(), 1);
  const [line] = warn.mock.calls[0].arguments;
  assert.ok(!line.includes(privateMarker));
  const { timestamp, ...event } = JSON.parse(line);
  assert.ok(Number.isFinite(Date.parse(timestamp)));
  assert.deepEqual(event, {
    event: 'area_import_failed',
    severity: 'warn',
    reason: 'snapshot_stale',
    importId: details.importId,
    stage: details.stage,
    source: details.source,
    elapsedMs: details.elapsedMs,
  });
});
