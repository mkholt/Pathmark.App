import { samplePacket } from './map-fixture.ts';
import { mkdtemp, mkdir, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTRPCClient, httpLink } from '@trpc/client';
import { appRouter, type AppRouter, type Context } from '../src/router.ts';
import { Store } from '../src/store.ts';
import { approvedTestAccount, testIdentity } from './test-accounts.ts';
import { createServer, sessionCookie } from '../src/server.ts';

function fixture() {
  const store = new Store();
  store.registerGraph(samplePacket, true);
  const alice = approvedTestAccount(store, 'synthetic-alice', 'Alice');
  const bob = approvedTestAccount(store, 'synthetic-bob', 'Bob');
  const admin = approvedTestAccount(store, 'synthetic-admin', 'Admin', true);
  const context = (user: Context['user']): Context => ({
    store,
    user,
    transport: 'session',
    csrf: 'synthetic-csrf',
    csrfHeader: 'synthetic-csrf',
    origin: 'https://localhost:5174',
    webOrigin: 'https://localhost:5174',
    clearSession: () => {},
  });
  return {
    store,
    alice,
    bob,
    admin,
    context,
    a: appRouter.createCaller(context(alice)),
    b: appRouter.createCaller(context(bob)),
    root: appRouter.createCaller(context(admin)),
  };
}
const isCode = (code: string) => (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === code;

test('creator and walker capabilities remain independent across maps', async () => {
  const f = fixture();
  try {
    const a = await f.a.createMap({ name: 'Map A' }),
      b = await f.b.createMap({ name: 'Map B' });
    const invite = await f.b.createInvite({ id: b.id });
    await f.a.joinMap({ token: invite.token });
    const maps = await f.a.listMaps();
    assert.equal(maps.find((m) => m.id === a.id)?.isWalker, false);
    assert.equal(maps.find((m) => m.id === b.id)?.isCreator, false);
    assert.equal(maps.find((m) => m.id === b.id)?.isWalker, true);
    await assert.rejects(f.a.updateMap({ id: b.id, name: 'Forbidden' }), isCode('NOT_FOUND'));
    await assert.rejects(f.a.createWalk({ id: a.id, name: 'Not joined' }), isCode('NOT_FOUND'));
    await f.a.createWalk({ id: b.id, name: 'Own walk' });
    await assert.rejects(f.a.getSettings(), isCode('FORBIDDEN'));
  } finally {
    f.store.close();
  }
});
test('map creators cannot read or maintain another person’s walk', async () => {
  const f = fixture();
  try {
    const map = await f.a.createMap({ name: 'Private map' });
    await f.b.joinMap({ token: (await f.a.createInvite({ id: map.id })).token });
    const walk = await f.b.createWalk({ id: map.id, name: 'Bob walk' });
    assert.deepEqual(await f.a.listWalks(), []);
    await assert.rejects(f.a.updateWalk({ id: walk.id, name: 'Forbidden' }), isCode('NOT_FOUND'));
    await assert.rejects(f.a.deleteWalk({ id: walk.id }), isCode('NOT_FOUND'));
    await f.b.updateWalk({ id: walk.id, name: 'Renamed' });
    assert.equal((await f.b.listWalks())[0].name, 'Renamed');
    await f.b.deleteWalk({ id: walk.id });
  } finally {
    f.store.close();
  }
});
test('admins have full map/walk access and system settings', async () => {
  const f = fixture();
  try {
    const map = await f.a.createMap({ name: 'Map' });
    await f.a.joinMap({ token: (await f.a.createInvite({ id: map.id })).token });
    const walk = await f.a.createWalk({ id: map.id, name: 'Alice walk' });
    assert.equal((await f.root.listMaps()).length, 1);
    await f.root.updateMap({ id: map.id, name: 'Admin edit' });
    await f.root.updateWalk({ id: walk.id, name: 'Admin rename' });
    await f.root.deleteWalk({ id: walk.id });
    await f.root.updateSettings({ allowMapCreation: false });
    await assert.rejects(f.a.createMap({ name: 'Blocked' }), isCode('FORBIDDEN'));
    await f.root.createMap({ name: 'Admin allowed' });
    await f.a.updateMap({ id: map.id, name: 'Existing still editable' });
  } finally {
    f.store.close();
  }
});
test('unrelated users cannot discover maps or issue invites', async () => {
  const f = fixture();
  try {
    const map = await f.a.createMap({ name: 'Map' });
    assert.deepEqual(await f.b.listMaps(), []);
    await assert.rejects(f.b.createInvite({ id: map.id }), isCode('NOT_FOUND'));
    await assert.rejects(f.b.updateMap({ id: map.id, name: 'Guess' }), isCode('NOT_FOUND'));
    await assert.rejects(f.b.createWalk({ id: map.id, name: 'Guess' }), isCode('NOT_FOUND'));
  } finally {
    f.store.close();
  }
});
test('invites preview without redemption, join is idempotent and preserves creator access', async () => {
  const f = fixture();
  try {
    const map = await f.a.createMap({ name: 'Map' }),
      invite = await f.a.createInvite({ id: map.id });
    assert.equal((await f.a.previewInvite({ token: invite.token })).name, 'Map');
    assert.equal(f.store.invite(invite.token)?.redeemed_by, null);
    await f.a.joinMap({ token: invite.token });
    await f.a.joinMap({ token: invite.token });
    const access = (await f.a.listMaps())[0];
    assert.equal(access.isCreator, true);
    assert.equal(access.isWalker, true);
    await assert.rejects(f.b.joinMap({ token: invite.token }), isCode('NOT_FOUND'));
    const row = f.store.db.prepare('SELECT token_hash FROM invites WHERE id=?').get(invite.id)!;
    assert.notEqual(row.token_hash, invite.token);
  } finally {
    f.store.close();
  }
});
test('revoked and expired invitations are rejected', async () => {
  const f = fixture();
  try {
    const map = await f.a.createMap({ name: 'Map' }),
      invite = await f.a.createInvite({ id: map.id });
    f.store.db.prepare('UPDATE invites SET expires_at=0 WHERE id=?').run(invite.id);
    await assert.rejects(f.b.previewInvite({ token: invite.token }), isCode('NOT_FOUND'));
    await assert.rejects(f.b.joinMap({ token: invite.token }), isCode('NOT_FOUND'));
    const revoked = await f.a.createInvite({ id: map.id });
    await f.a.revokeInvite({ id: map.id, inviteId: revoked.id });
    await assert.rejects(f.b.joinMap({ token: revoked.token }), isCode('NOT_FOUND'));
  } finally {
    f.store.close();
  }
});
test('competing invite consumers cannot both join', async () => {
  const f = fixture();
  try {
    const map = await f.a.createMap({ name: 'Map' }),
      token = (await f.a.createInvite({ id: map.id })).token;
    const results = await Promise.allSettled([f.b.joinMap({ token }), f.root.joinMap({ token })]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(results.filter((r) => r.status === 'rejected').length, 1);
  } finally {
    f.store.close();
  }
});
test('strict runtime schemas reject empty, oversized and extra privilege fields', async () => {
  const f = fixture();
  try {
    for (const name of ['', '   ', 'x'.repeat(121)])
      await assert.rejects(f.a.createMap({ name }), isCode('BAD_REQUEST'));
    // JS callers can bypass TypeScript, but cannot bypass runtime schemas.
    await assert.rejects(
      f.a.createMap({ name: 'Map', isAdmin: true } as never),
      isCode('BAD_REQUEST'),
    );
    await assert.rejects(f.a.joinMap({ token: 'invalid' }), isCode('BAD_REQUEST'));
    await assert.rejects(
      f.a.updateSettings({ allowMapCreation: 'true' } as never),
      isCode('BAD_REQUEST'),
    );
  } finally {
    f.store.close();
  }
});
test('shared verified subject resolves to one account, admin comes from server setting only', () => {
  const f = fixture();
  try {
    const first = approvedTestAccount(f.store, 'synthetic-common', 'Common');
    const second = f.store.verifiedAccount(testIdentity('synthetic-common', 'Common'));
    assert.ok(second);
    assert.equal(first.id, second.id);
    assert.equal(second.isAdmin, false);
    assert.equal(
      f.store.verifiedAccount(testIdentity('synthetic-common', 'Common'), 'synthetic-common')
        ?.isAdmin,
      true,
    );
  } finally {
    f.store.close();
  }
});
test('session tokens are hashed, expire and can be revoked', () => {
  const f = fixture();
  try {
    const session = f.store.newSession(f.alice.id);
    assert.equal(f.store.session(session.token)?.account.id, f.alice.id);
    assert.notEqual(
      f.store.db.prepare('SELECT token_hash FROM sessions').get()!.token_hash,
      session.token,
    );
    f.store.db.prepare('UPDATE sessions SET expires_at=0').run();
    assert.equal(f.store.session(session.token), null);
    const second = f.store.newSession(f.alice.id);
    f.store.deleteSession(second.token);
    assert.equal(f.store.session(second.token), null);
  } finally {
    f.store.close();
  }
});
test('HTTP tRPC calls use the shared router and enforce cookie CSRF/exact Origin/logout', async () => {
  const f = fixture(),
    session = f.store.newSession(f.alice.id);
  const app = await createServer({ store: f.store, webOrigin: 'https://localhost:5174' });
  const caller = (csrf: string | undefined, origin: string | undefined) =>
    createTRPCClient<AppRouter>({
      links: [
        httpLink({
          url: 'http://localhost/api/trpc',
          fetch: async (url, init) => {
            const headers = Object.fromEntries(new Headers(init?.headers).entries());
            headers.cookie = `${sessionCookie}=${session.token}`;
            if (csrf) headers['x-csrf-token'] = csrf;
            if (origin) headers.origin = origin;
            const response = await app.inject({
              url: new URL(String(url)).pathname + new URL(String(url)).search,
              method: init?.method === 'POST' ? 'POST' : 'GET',
              headers,
              payload: init?.body as string | undefined,
            });
            return new Response(response.body, {
              status: response.statusCode,
              headers: Object.fromEntries(
                Object.entries(response.headers).map(([key, value]) => [key, String(value)]),
              ),
            });
          },
        }),
      ],
    });
  try {
    const client = caller(session.csrf, 'https://localhost:5174');
    assert.equal((await client.getSession.query()).id, f.alice.id);
    const map = await client.createMap.mutate({ name: 'HTTP map' });
    assert.equal(map.isCreator, true);
    await assert.rejects(
      caller(undefined, 'https://localhost:5174').createMap.mutate({ name: 'CSRF' }),
    );
    await assert.rejects(
      caller(session.csrf, 'https://untrusted.invalid').createMap.mutate({ name: 'Origin' }),
    );
    await client.logout.mutate();
    await assert.rejects(client.getSession.query());
  } finally {
    await app.close();
    f.store.close();
  }
});
test('anonymous HTTP access and fake headers/invalid bearer never grant access', async () => {
  const f = fixture();
  const app = await createServer({ store: f.store, webOrigin: 'https://localhost:5174' });
  try {
    for (const path of ['getSession', 'listMaps', 'listWalks', 'getSettings']) {
      const r = await app.inject({
        url: '/api/trpc/' + path,
        headers: { 'x-test-account': f.admin.id, authorization: 'Bearer not-a-token' },
      });
      assert.equal(r.statusCode, 401);
      assert.ok(!r.body.includes('stack'));
    }
    assert.equal((await app.inject({ url: '/api/trpc/logout' })).statusCode, 405);
  } finally {
    await app.close();
    f.store.close();
  }
});
test('native verified bearer uses same account and rejects browser-origin mutations', async () => {
  const f = fixture();
  const app = await createServer({
    store: f.store,
    webOrigin: 'https://localhost:5174',
    verifyIdentity: async (token) => {
      if (token !== 'synthetic-valid-token') throw new Error('synthetic invalid');
      return testIdentity('synthetic-alice', 'Alice');
    },
  });
  try {
    const headers = {
      authorization: 'Bearer synthetic-valid-token',
      'content-type': 'application/json',
    };
    assert.equal((await app.inject({ url: '/api/trpc/getSession', headers })).statusCode, 200);
    assert.equal(
      (
        await app.inject({
          url: '/api/trpc/createMap',
          method: 'POST',
          headers,
          payload: { name: 'Native map' },
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await app.inject({
          url: '/api/trpc/createMap',
          method: 'POST',
          headers: { ...headers, origin: 'https://localhost:5174' },
          payload: { name: 'Browser bearer' },
        })
      ).statusCode,
      403,
    );
  } finally {
    await app.close();
    f.store.close();
  }
});
test('public built shells remain separate from API data and hidden files', async () => {
  const f = fixture();
  const dist = await mkdtemp(join(tmpdir(), 'pathmark-api-static-'));
  const folders = [
    '',
    'privacy',
    'terms',
    'app',
    'app/maps',
    'app/walks',
    'app/settings',
    'assets',
    '.vite',
  ];
  const files: string[] = [];
  for (const folder of folders) {
    if (folder) await mkdir(join(dist, folder));
    const file = join(
      dist,
      folder,
      folder === 'assets' ? 'demo.js' : folder === '.vite' ? 'manifest.json' : 'index.html',
    );
    await writeFile(
      file,
      folder === 'assets'
        ? '/* synthetic asset */'
        : '<!doctype html><title>Synthetic shell</title>',
    );
    files.push(file);
  }
  const app = await createServer({
    store: f.store,
    webOrigin: 'https://localhost:5174',
    distPath: dist,
  });
  try {
    for (const url of [
      '/',
      '/privacy',
      '/privacy/',
      '/terms',
      '/terms/',
      '/app',
      '/app/',
      '/app/maps',
      '/app/maps/',
      '/app/walks',
      '/app/settings',
    ]) {
      const r = await app.inject({ url });
      assert.equal(r.statusCode, 200);
      assert.ok(String(r.headers['content-security-policy']).includes("frame-ancestors 'none'"));
      assert.equal(r.headers['cache-control'], 'no-store');
    }
    for (const url of ['/maps', '/walks', '/settings'])
      assert.equal((await app.inject({ url })).statusCode, 404);
    assert.equal((await app.inject({ url: '/app' })).headers['x-robots-tag'], 'noindex, nofollow');
    assert.equal((await app.inject({ url: '/assets/demo.js' })).statusCode, 200);
    assert.equal((await app.inject({ url: '/app/missing' })).statusCode, 404);
    assert.equal((await app.inject({ url: '/src/main.ts' })).statusCode, 404);
    assert.equal((await app.inject({ url: '/.vite/manifest.json' })).statusCode, 404);
    assert.equal((await app.inject({ url: '/assets/%2e%2e/.vite/manifest.json' })).statusCode, 404);
    assert.equal((await app.inject({ url: '/api/trpc/listMaps' })).statusCode, 401);
  } finally {
    await app.close();
    f.store.close();
    for (const file of files) await unlink(file);
    for (const folder of folders.filter(Boolean).reverse()) await rmdir(join(dist, folder));
    await rmdir(dist);
  }
});

test('configured Google validator rejects malformed tokens without provider details', async () => {
  const f = fixture();
  const app = await createServer({
    store: f.store,
    webOrigin: 'https://localhost:5174',
    googleClientId: 'synthetic-client.apps.googleusercontent.com',
  });
  try {
    const response = await app.inject({
      url: '/api/trpc/getSession',
      headers: { authorization: 'Bearer not-a-google-token' },
    });
    assert.equal(response.statusCode, 401);
    assert.ok(!response.body.includes('not-a-google-token'));
    assert.ok(!response.body.includes('stack'));
  } finally {
    await app.close();
    f.store.close();
  }
});

test('opening a pre-beta database preserves legacy accounts but does not approve them', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'pathmark-beta-'));
  const filename = join(temp, 'legacy.sqlite');
  const identity = testIdentity('synthetic-legacy-user');
  const legacy = new Store(filename);
  const originalId = 'synthetic-existing-account';
  legacy.db.exec('DROP TABLE beta_access');
  legacy.db
    .prepare('INSERT INTO accounts VALUES (?,?,?,?,0)')
    .run(originalId, identity.subject, identity.name, identity.email);
  const oldSession = legacy.newSession(originalId);
  legacy.close();
  const upgraded = new Store(filename);
  try {
    assert.ok(upgraded.account(originalId));
    assert.equal(upgraded.session(oldSession.token), null);
    assert.equal(upgraded.verifiedAccount(identity), null);
    upgraded.grantBetaAccess(identity.email);
    assert.equal(upgraded.session(oldSession.token), null);
    assert.equal(upgraded.verifiedAccount(identity)?.id, originalId);
    assert.equal(upgraded.session(oldSession.token), null);
  } finally {
    upgraded.close();
    await unlink(filename);
    await rmdir(temp);
  }
});

test('manual coverage is version-bound, private by entry and combined with GPS coverage', async () => {
  const f = fixture();
  const graph = samplePacket.descriptor;
  try {
    const map = await f.a.createMap({ name: 'Manual coverage area', graphId: graph.id });
    const other = await f.a.createMap({ name: 'Independent area', graphId: graph.id });
    const [gpsId, manualId] = samplePacket.matcher.requiredChunkIds;
    const input = {
      mapId: map.id,
      graphId: graph.id,
      entryId: '00000000-0000-4000-8000-000000000041',
      chunkIds: [manualId, gpsId],
    };
    await assert.rejects(f.a.getManualCoverage({ id: map.id }), isCode('NOT_FOUND'));
    await assert.rejects(f.a.addManualCoverage(input), isCode('NOT_FOUND'));
    await assert.rejects(f.b.addManualCoverage(input), isCode('NOT_FOUND'));
    await f.b.joinMap({ token: (await f.a.createInvite({ id: map.id })).token });
    assert.deepEqual(
      (await f.b.getManualCoverage({ id: map.id })).pieces,
      samplePacket.overlay.pieces,
    );
    const badRequest = appRouter.createCaller({
      ...f.context(f.bob),
      origin: 'https://other.invalid',
    });
    await assert.rejects(badRequest.addManualCoverage(input), isCode('FORBIDDEN'));
    const noCsrf = appRouter.createCaller({ ...f.context(f.bob), csrfHeader: undefined });
    await assert.rejects(noCsrf.addManualCoverage(input), isCode('FORBIDDEN'));
    const contextId = samplePacket.matcher.graph.chunks.find((chunk) => !chunk.required)!.id;
    for (const invalid of [[], [contextId], [999999], [manualId, manualId]])
      await assert.rejects(
        f.b.addManualCoverage({ ...input, chunkIds: invalid }),
        isCode('BAD_REQUEST'),
      );
    const withCoordinates = { ...input, coordinates: [] };
    await assert.rejects(f.b.addManualCoverage(withCoordinates), isCode('BAD_REQUEST'));

    await f.b.addManualCoverage(input);
    await f.b.addManualCoverage({ ...input, chunkIds: [...input.chunkIds].reverse() });
    await assert.rejects(
      f.b.addManualCoverage({ ...input, chunkIds: [manualId] }),
      isCode('CONFLICT'),
    );
    assert.equal((await f.b.getManualCoverage({ id: map.id })).entries.length, 1);
    assert.equal((await f.root.getManualCoverage({ id: map.id })).entries.length, 1);
    assert.deepEqual(await f.b.listCoverageWalks(), []);
    assert.deepEqual(await f.b.listWalks(), []);
    assert.deepEqual((await f.a.getArea({ id: map.id })).sharedChunkIds, [gpsId, manualId]);
    const expectedLengthM = samplePacket.matcher.graph.chunks
      .filter((chunk) => input.chunkIds.includes(chunk.id))
      .reduce((total, chunk) => total + (chunk.endM - chunk.startM), 0);
    assert.equal((await f.a.getArea({ id: map.id })).sharedLengthM, expectedLengthM);
    assert.deepEqual((await f.root.getArea({ id: other.id })).sharedChunkIds, []);

    await f.a.joinMap({ token: (await f.a.createInvite({ id: map.id })).token });
    assert.deepEqual((await f.a.getManualCoverage({ id: map.id })).entries, []);
    await f.a.removeManualCoverage({ mapId: map.id, entryId: input.entryId });
    assert.deepEqual((await f.a.getArea({ id: map.id })).sharedChunkIds, [gpsId, manualId]);
    await f.a.submitCoverage({
      mapId: map.id,
      graphId: graph.id,
      graphFingerprint: graph.graphFingerprint,
      policyFingerprint: graph.policyFingerprint,
      settingsFingerprint: graph.settingsFingerprint,
      localWalkId: 'synthetic-gps',
      startedAtMs: 1000,
      stoppedAtMs: 2000,
      confirmedChunkIds: [gpsId],
    });
    assert.deepEqual((await f.a.getArea({ id: map.id })).sharedChunkIds, [gpsId, manualId]);

    const replacement = { ...graph, id: 'synthetic-republished' };
    f.store.registerGraph({ ...samplePacket, descriptor: replacement }, true);
    await f.a.assignMapGraph({ id: map.id, graphId: replacement.id });
    await assert.rejects(f.b.addManualCoverage(input), isCode('CONFLICT'));
    assert.deepEqual((await f.a.getArea({ id: map.id })).sharedChunkIds, [gpsId]);
    await f.a.assignMapGraph({ id: map.id, graphId: graph.id });
    f.store.db.prepare('DELETE FROM access WHERE map_id=? AND account_id=?').run(map.id, f.bob.id);
    await assert.rejects(f.b.getManualCoverage({ id: map.id }), isCode('NOT_FOUND'));
    await assert.rejects(f.b.addManualCoverage(input), isCode('NOT_FOUND'));
    await assert.rejects(
      f.b.removeManualCoverage({ mapId: map.id, entryId: input.entryId }),
      isCode('NOT_FOUND'),
    );
    await f.b.joinMap({ token: (await f.a.createInvite({ id: map.id })).token });
    await f.b.removeManualCoverage({ mapId: map.id, entryId: input.entryId });
    await f.b.removeManualCoverage({ mapId: map.id, entryId: input.entryId });
    assert.deepEqual((await f.a.getArea({ id: map.id })).sharedChunkIds, [gpsId]);
    assert.equal((await f.a.listCoverageWalks()).length, 1);
  } finally {
    f.store.close();
  }
});

test('map coverage shows contributing receipts only to their owner or an admin', async () => {
  const f = fixture();
  try {
    const graph = samplePacket.descriptor;
    const map = await f.a.createMap({ name: 'Coverage history', graphId: graph.id });
    const other = await f.b.createMap({ name: 'Other map', graphId: graph.id, joinAsWalker: true });
    const draft = await f.a.createMap({ name: 'Draft' });
    const [walkSection, manualSection] = samplePacket.matcher.requiredChunkIds;
    const input = { id: map.id };
    const anonymous = appRouter.createCaller(f.context(null));
    await assert.rejects(anonymous.getMapCoverage(input), isCode('UNAUTHORIZED'));
    await assert.rejects(f.b.getMapCoverage(input), isCode('NOT_FOUND'));
    assert.equal(await f.a.getMapCoverage({ id: draft.id }), null);
    await f.b.joinMap({ token: (await f.a.createInvite(input)).token });

    const payload = {
      mapId: map.id,
      graphId: graph.id,
      graphFingerprint: graph.graphFingerprint,
      policyFingerprint: graph.policyFingerprint,
      settingsFingerprint: graph.settingsFingerprint,
      startedAtMs: 1000,
      stoppedAtMs: 2000,
      localWalkId: 'synthetic-contribution',
      confirmedChunkIds: [walkSection],
    };
    const receipt = await f.b.submitCoverage(payload);
    await f.b.submitCoverage({ ...payload, mapId: other.id, localWalkId: 'synthetic-other' });
    await f.b.submitCoverage({ ...payload, localWalkId: 'synthetic-empty', confirmedChunkIds: [] });
    await f.b.createWalk({ ...input, name: 'Private record' });
    await f.b.addManualCoverage({
      mapId: map.id,
      graphId: graph.id,
      entryId: '00000000-0000-4000-8000-000000000051',
      chunkIds: [manualSection],
    });
    // An overlapping walk is still a contribution, even if it adds no new shared sections.
    const newer = await f.root.submitCoverage({ ...payload, stoppedAtMs: 3000 });
    const ownWalk = {
      id: receipt.id,
      isOwn: true,
      stoppedAtMs: payload.stoppedAtMs,
      confirmedChunkIds: payload.confirmedChunkIds,
      confirmedLengthM: receipt.confirmedLengthM,
    };
    const covered = (await f.b.getMapCoverage(input))!;
    assert.deepEqual(covered.walks, [ownWalk]);
    assert.deepEqual(covered.sharedChunkIds, [walkSection, manualSection]);
    assert.deepEqual(await f.a.getMapCoverage(input), { ...covered, walks: [] });
    assert.deepEqual((await f.root.getMapCoverage(input))!.walks, [
      { ...ownWalk, id: newer.id, stoppedAtMs: 3000 },
      { ...ownWalk, isOwn: false },
    ]);

    await f.b.setCoverageWalkHidden({ id: receipt.id, hidden: true });
    assert.deepEqual(await f.b.getMapCoverage(input), { ...covered, walks: [] });
    assert.ok((await f.root.getMapCoverage(input))!.walks.some((walk) => walk.id === receipt.id));
    await f.b.setCoverageWalkHidden({ id: receipt.id, hidden: false });
    await f.b.undoCoverageWalk({ id: receipt.id });
    assert.deepEqual(await f.b.getMapCoverage(input), { ...covered, walks: [] });
    assert.deepEqual((await f.root.getMapCoverage(input))!.walks, [
      { ...ownWalk, id: newer.id, stoppedAtMs: 3000 },
    ]);
    await f.b.restoreCoverageWalk({ id: receipt.id });
    assert.deepEqual(await f.b.getMapCoverage(input), covered);

    const replacement = { ...graph, id: 'synthetic-equivalent-coverage' };
    f.store.registerGraph({ ...samplePacket, descriptor: replacement }, true);
    await f.a.assignMapGraph({ ...input, graphId: replacement.id });
    assert.deepEqual(await f.b.getMapCoverage(input), {
      ...covered,
      sharedChunkIds: [walkSection],
    });
    f.store.db.prepare('DELETE FROM access WHERE map_id=? AND account_id=?').run(map.id, f.bob.id);
    await assert.rejects(f.b.getMapCoverage(input), isCode('NOT_FOUND'));
  } finally {
    f.store.close();
  }
});

test('map managers export aggregate coverage by version and delete only the target map', async () => {
  const f = fixture();
  try {
    const graph = samplePacket.descriptor;
    const map = await f.a.createMap({ name: 'Exportable map', graphId: graph.id });
    const other = await f.a.createMap({ name: 'Other map', graphId: graph.id });
    const target = { id: map.id };
    await assert.rejects(f.b.exportMapCoverage(target), isCode('NOT_FOUND'));
    const invite = await f.a.createInvite(target);
    await f.b.joinMap({ token: invite.token });
    await assert.rejects(f.b.exportMapCoverage(target), isCode('NOT_FOUND'));
    await assert.rejects(f.b.deleteMap(target), isCode('NOT_FOUND'));
    await assert.rejects(f.b.getMapEditorArea(target), isCode('NOT_FOUND'));
    const badOrigin = appRouter.createCaller({
      ...f.context(f.alice),
      origin: 'https://other.invalid',
    });
    const noCsrf = appRouter.createCaller({ ...f.context(f.alice), csrfHeader: undefined });
    await assert.rejects(badOrigin.deleteMap(target), isCode('FORBIDDEN'));
    await assert.rejects(noCsrf.deleteMap(target), isCode('FORBIDDEN'));
    const walk = await f.b.createWalk({ ...target, name: 'Private walk' });
    const [gpsId, manualId] = samplePacket.matcher.requiredChunkIds;
    const submission = {
      mapId: map.id,
      graphId: graph.id,
      graphFingerprint: graph.graphFingerprint,
      policyFingerprint: graph.policyFingerprint,
      settingsFingerprint: graph.settingsFingerprint,
      localWalkId: 'synthetic-gps',
      startedAtMs: 1000,
      stoppedAtMs: 2000,
      confirmedChunkIds: [gpsId],
    };
    await f.b.submitCoverage(submission);
    await f.b.addManualCoverage({
      mapId: map.id,
      graphId: graph.id,
      entryId: '00000000-0000-4000-8000-000000000051',
      chunkIds: [gpsId, manualId],
    });
    const replacement = { ...graph, id: 'synthetic-replacement' };
    f.store.registerGraph({ ...samplePacket, descriptor: replacement }, true);
    await f.a.assignMapGraph({ ...target, graphId: replacement.id });

    const data = await f.a.exportMapCoverage(target);
    assert.equal(data.schemaVersion, 1);
    assert.deepEqual(data.map, { id: map.id, name: map.name });
    assert.equal(data.currentGraphId, replacement.id);
    assert.equal(data.versions.length, 2);
    assert.deepEqual(data.versions.find((v) => v.graph.id === graph.id)?.coveredChunkIds, [
      gpsId,
      manualId,
    ]);
    assert.deepEqual(data.versions.find((v) => v.graph.id === replacement.id)?.coveredChunkIds, [
      gpsId,
    ]);
    assert.ok(data.versions.every((v) => v.coveredLengthM > 0));
    assert.deepEqual((await f.root.exportMapCoverage(target)).versions, data.versions);
    assert.deepEqual(
      data.versions.find((v) => v.graph.id === graph.id)?.coveredRoadways.features,
      samplePacket.overlay.pieces.features.filter((f) =>
        [gpsId, manualId].includes(f.properties.chunkId),
      ),
    );
    assert.doesNotMatch(JSON.stringify(data), /synthetic-gps|Private walk|accountId|receivedAt/);
    assert.deepEqual(
      (await f.a.exportMapCoverage({ id: other.id })).versions[0].coveredChunkIds,
      [],
    );

    await f.a.deleteMap(target);
    assert.deepEqual(
      (await f.root.listMaps()).map((m) => m.id),
      [other.id],
    );
    assert.deepEqual(await f.b.listMaps(), []);
    assert.equal((await f.b.listWalks())[0].id, walk.id);
    assert.deepEqual(await f.a.listWalks(), []);
    assert.deepEqual(await f.b.listCoverageWalks(), []);
    assert.equal(f.store.hasMapVersion(map.id, graph.id), false);
    assert.equal(f.store.mapGraph(map.id), null);
    assert.deepEqual(f.store.coverage(map.id, graph), []);
    assert.deepEqual(f.store.manualCoverageEntries(f.admin, map.id), []);
    await assert.rejects(f.b.joinMap({ token: invite.token }), isCode('NOT_FOUND'));
    await assert.rejects(f.b.submitCoverage(submission), isCode('NOT_FOUND'));
    await assert.rejects(f.root.getMapBundle(target), isCode('NOT_FOUND'));
    await assert.rejects(f.root.exportMapCoverage(target), isCode('NOT_FOUND'));
    await assert.rejects(f.root.deleteMap(target), isCode('NOT_FOUND'));
    await f.b.deleteWalk({ id: walk.id });
    assert.equal(f.store.db.prepare('SELECT id FROM maps WHERE id=?').get(map.id), undefined);
    await f.root.deleteMap({ id: other.id });
    assert.deepEqual(await f.root.listMaps(), []);
  } finally {
    f.store.close();
  }
});

test('session email is scoped to the signed-in account; list previews are opt-in and map-scoped', async () => {
  const f = fixture();
  try {
    assert.equal((await f.a.getSession()).email, 'synthetic-alice@example.invalid');
    assert.equal((await f.b.getSession()).email, 'synthetic-bob@example.invalid');
    await assert.rejects(
      appRouter.createCaller(f.context(null)).getSession(),
      isCode('UNAUTHORIZED'),
    );
    const map = await f.a.createMap({ name: 'Preview area', graphId: samplePacket.descriptor.id });
    assert.equal((await f.a.listMaps())[0].preview, undefined);
    const [listed] = await f.a.listMaps({ includePreviews: true });
    assert.equal(listed.id, map.id);
    assert.match(listed.preview ?? '', /^M[\d,LMZ]+Z$/);
    assert.equal((await f.a.getArea({ id: map.id })).preview, listed.preview);
    assert.deepEqual(await f.b.listMaps({ includePreviews: true }), []);
  } finally {
    f.store.close();
  }
});
