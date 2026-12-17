import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer, sessionCookie, loginCookie } from '../src/server.ts';
import { Store } from '../src/store.ts';
import { approvedTestAccount, testIdentity } from './test-accounts.ts';
const origin = 'https://localhost:5174';
const providerToken = 'synthetic-google-credential';
const invitedIdentity = testIdentity('synthetic-google-user', 'Synthetic tester');
async function fixture(preapproved = true) {
  const store = new Store();
  if (preapproved) store.grantBetaAccess(invitedIdentity.email);
  let identity = invitedIdentity;
  let nonce: string | undefined;
  let verified = 0;
  const app = await createServer({
    store,
    webOrigin: origin,
    googleClientId: 'synthetic-web-client',
    verifyIdentity: async (credential) => {
      verified++;
      if (credential !== providerToken) throw new Error('synthetic private provider failure');
      return { ...identity, nonce };
    },
  });
  const prepare = async () => {
    const reply = await app.inject({ url: '/api/trpc/getWebSignInOptions' });
    assert.equal(reply.statusCode, 200);
    const options = reply.json().result.data as {
      enabled: true;
      clientId: string;
      nonce: string;
      expiresAt: number;
    };
    nonce = options.nonce;
    return { reply, options, cookie: `${loginCookie}=${options.nonce}` };
  };
  const signIn = (
    headers: Record<string, string>,
    payload: unknown = { credential: providerToken },
  ) =>
    app.inject({
      url: '/api/trpc/signInWithGoogle',
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      payload: JSON.stringify(payload),
    });
  return {
    store,
    app,
    prepare,
    signIn,
    setNonce: (value: string | undefined) => {
      nonce = value;
    },
    setIdentity: (value: typeof invitedIdentity) => {
      identity = value;
    },
    verified: () => verified,
  };
}
test('GIS needs only a public client ID and creates secure server sessions after nonce verification', async () => {
  const f = await fixture();
  try {
    const { reply, options, cookie } = await f.prepare();
    assert.equal(options.clientId, 'synthetic-web-client');
    assert.equal(options.nonce.length, 64);
    assert.ok(options.expiresAt > Date.now());
    const challengeCookie = String(reply.headers['set-cookie']);
    for (const marker of [
      loginCookie,
      'Secure',
      'HttpOnly',
      'SameSite=Strict',
      'Path=/',
      'Max-Age=300',
    ])
      assert.ok(challengeCookie.includes(marker));
    assert.ok(!challengeCookie.includes('Domain='));
    assert.notEqual(
      f.store.db.prepare('SELECT token_hash FROM login_challenges').get()?.token_hash,
      options.nonce,
    );
    const reused = await f.app.inject({
      url: '/api/trpc/getWebSignInOptions',
      headers: { cookie },
    });
    assert.equal(
      reused.json().result.data.nonce,
      options.nonce,
      'valid challenges are shared across tabs rather than overwritten',
    );
    const loggedIn = await f.signIn({ cookie, origin, 'x-csrf-token': options.nonce });
    assert.equal(loggedIn.statusCode, 200);
    const session = loggedIn.json().result.data as { id: string; csrfToken: string };
    assert.equal(session.id, f.store.account(session.id)?.id);
    assert.equal(session.csrfToken.length, 64);
    const setCookie = String(loggedIn.headers['set-cookie']);
    for (const marker of [sessionCookie, 'Secure', 'HttpOnly', 'SameSite=Lax', 'Max-Age=28800'])
      assert.ok(setCookie.includes(marker));
    assert.ok(!loggedIn.body.includes(providerToken));
    assert.ok(!setCookie.includes('Domain='));
    const token = new RegExp(sessionCookie + '=([a-f0-9]{64})').exec(setCookie)![1];
    assert.equal(f.store.session(token)?.account.id, session.id);
    assert.notEqual(f.store.db.prepare('SELECT token_hash FROM sessions').get()?.token_hash, token);
    assert.equal(
      (
        await f.app.inject({
          url: '/api/trpc/getSession',
          headers: { cookie: `${sessionCookie}=${token}` },
        })
      ).statusCode,
      200,
    );
    const replay = await f.signIn({ cookie, origin, 'x-csrf-token': options.nonce });
    assert.equal(replay.statusCode, 403);
    assert.equal(f.verified(), 1);
    const switched = await f.signIn({
      cookie: `${sessionCookie}=${token}; ${cookie}`,
      origin,
      'x-csrf-token': options.nonce,
    });
    assert.equal(switched.statusCode, 409);
  } finally {
    await f.app.close();
    f.store.close();
  }
});
test('login CSRF requires exact Origin and the host-only challenge cookie/header pair before contacting Google', async () => {
  const f = await fixture();
  try {
    const { options, cookie } = await f.prepare();
    for (const headers of [
      { cookie, 'x-csrf-token': options.nonce },
      { cookie, origin: 'https://untrusted.invalid', 'x-csrf-token': options.nonce },
      { origin, 'x-csrf-token': options.nonce },
      { cookie, origin },
      { cookie, origin, 'x-csrf-token': '0'.repeat(64) },
    ] as Record<string, string>[])
      assert.equal((await f.signIn(headers)).statusCode, 403);
    assert.equal(f.verified(), 0);
    assert.equal(
      (
        await f.app.inject({
          url: '/api/trpc/getWebSignInOptions',
          headers: { origin: 'https://untrusted.invalid' },
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await f.signIn({
          cookie,
          origin,
          'x-csrf-token': options.nonce,
          authorization: 'Bearer invalid',
        })
      ).statusCode,
      409,
    );
    assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n, 0);
  } finally {
    await f.app.close();
    f.store.close();
  }
});
test('missing/wrong Google nonce, invalid credentials and expired/replayed challenges never create a session', async () => {
  const f = await fixture();
  try {
    for (const nonce of [undefined, '0'.repeat(64)]) {
      const { options, cookie } = await f.prepare();
      f.setNonce(nonce);
      const failed = await f.signIn({ cookie, origin, 'x-csrf-token': options.nonce });
      assert.equal(failed.statusCode, 401);
      assert.ok(!failed.body.includes('provider failure'));
      assert.equal(
        (await f.signIn({ cookie, origin, 'x-csrf-token': options.nonce })).statusCode,
        403,
      );
    }
    const valid = await f.prepare();
    assert.equal(
      (
        await f.signIn(
          { cookie: valid.cookie, origin, 'x-csrf-token': valid.options.nonce },
          { credential: 'invalid' },
        )
      ).statusCode,
      401,
    );
    const expired = await f.prepare();
    f.store.db.prepare('UPDATE login_challenges SET expires_at=0').run();
    assert.equal(
      (await f.signIn({ cookie: expired.cookie, origin, 'x-csrf-token': expired.options.nonce }))
        .statusCode,
      403,
    );
    assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n, 0);
    assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM accounts').get()?.n, 0);
    const schema = await f.prepare();
    for (const payload of [
      { credential: providerToken, isAdmin: true },
      { credential: '' },
      { credential: 'x'.repeat(8193) },
    ])
      assert.equal(
        (
          await f.signIn(
            { cookie: schema.cookie, origin, 'x-csrf-token': schema.options.nonce },
            payload,
          )
        ).statusCode,
        400,
      );
  } finally {
    await f.app.close();
    f.store.close();
  }
});
test('no client ID disables GIS without setting a cookie or loading secrets; CSP allows only documented Google endpoints', async () => {
  const store = new Store();
  const app = await createServer({ store, webOrigin: origin });
  try {
    const response = await app.inject({ url: '/api/trpc/getWebSignInOptions' });
    assert.deepEqual(response.json().result.data, { enabled: false });
    assert.equal(response.headers['set-cookie'], undefined);
    assert.equal(
      (
        await app.inject({
          url: '/api/trpc/signInWithGoogle',
          method: 'POST',
          headers: { origin, 'content-type': 'application/json' },
          payload: JSON.stringify({ credential: providerToken }),
        })
      ).statusCode,
      503,
    );
    const csp = String(response.headers['content-security-policy']);
    for (const marker of [
      "script-src 'self' https://accounts.google.com/gsi/client",
      "connect-src 'self' https://accounts.google.com/gsi/",
      'frame-src https://accounts.google.com/gsi/',
      "frame-ancestors 'none'",
      "form-action 'self'",
    ])
      assert.ok(csp.includes(marker));
    assert.ok(!csp.includes('https:;'));
    assert.ok(!csp.includes("script-src 'self' 'unsafe-inline'"));
    assert.equal(response.headers['cross-origin-opener-policy'], 'same-origin-allow-popups');
  } finally {
    await app.close();
    store.close();
  }
});
test('parallel credential submissions consume the challenge once and create exactly one session', async () => {
  const f = await fixture();
  try {
    const { options, cookie } = await f.prepare();
    const headers = { cookie, origin, 'x-csrf-token': options.nonce };
    const replies = await Promise.all([f.signIn(headers), f.signIn(headers)]);
    assert.deepEqual(replies.map((reply) => reply.statusCode).sort(), [200, 403]);
    assert.equal(f.verified(), 1);
    assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n, 1);
  } finally {
    await f.app.close();
    f.store.close();
  }
});
test('expired browser sessions are replaced rather than reused during successful GIS sign-in', async () => {
  const f = await fixture();
  try {
    const first = await f.prepare();
    const response = await f.signIn({
      cookie: first.cookie,
      origin,
      'x-csrf-token': first.options.nonce,
    });
    const previous = new RegExp(sessionCookie + '=([a-f0-9]{64})').exec(
      String(response.headers['set-cookie']),
    )![1];
    f.store.db.prepare('UPDATE sessions SET expires_at=0').run();
    const fresh = await f.prepare();
    const second = await f.signIn({
      cookie: `${sessionCookie}=${previous}; ${fresh.cookie}`,
      origin,
      'x-csrf-token': fresh.options.nonce,
    });
    assert.equal(second.statusCode, 200);
    const current = new RegExp(sessionCookie + '=([a-f0-9]{64})').exec(
      String(second.headers['set-cookie']),
    )![1];
    assert.notEqual(current, previous);
    assert.equal(f.store.session(previous), null);
    assert.ok(f.store.session(current));
    assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n, 1);
  } finally {
    await f.app.close();
    f.store.close();
  }
});

test('closed beta rejects unapproved web and native accounts until an admin grants access', async () => {
  const f = await fixture(false);
  try {
    const webSignIn = async () => {
      const { options, cookie } = await f.prepare();
      return f.signIn({ cookie, origin, 'x-csrf-token': options.nonce });
    };
    const nativeSignIn = () =>
      f.app.inject({
        url: '/api/trpc/getSession',
        headers: { authorization: `Bearer ${providerToken}` },
      });
    const denied = await webSignIn();
    assert.equal(denied.statusCode, 403);
    assert.match(denied.json().error.message, /does not have beta access/);
    assert.ok(!String(denied.headers['set-cookie']).includes(sessionCookie));
    assert.equal((await nativeSignIn()).statusCode, 403);
    assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM accounts').get()?.n, 0);
    assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n, 0);

    const admin = approvedTestAccount(f.store, 'synthetic-bootstrap', 'Admin', true);
    const member = approvedTestAccount(f.store, 'synthetic-member', 'Member');
    const grant = (payload: Record<string, unknown>, headers: Record<string, string> = {}) =>
      f.app.inject({ method: 'POST', url: '/api/trpc/grantBetaAccess', payload, headers });
    const headersFor = (accountId: string) => {
      const session = f.store.newSession(accountId);
      return { cookie: `${sessionCookie}=${session.token}`, 'x-csrf-token': session.csrf, origin };
    };
    const adminHeaders = headersFor(admin.id);
    const payload = { email: ` ${invitedIdentity.email.toUpperCase()} ` };
    assert.equal((await grant(payload)).statusCode, 401);
    assert.equal((await grant(payload, headersFor(member.id))).statusCode, 403);
    assert.equal(
      (await grant(payload, { ...adminHeaders, origin: 'https://elsewhere.invalid' })).statusCode,
      403,
    );
    assert.equal(
      (await grant(payload, { ...adminHeaders, 'x-csrf-token': 'invalid' })).statusCode,
      403,
    );
    assert.equal((await grant({ email: 'not-an-email' }, adminHeaders)).statusCode, 400);
    assert.equal((await grant({ ...payload, isAdmin: true }, adminHeaders)).statusCode, 400);
    assert.equal((await nativeSignIn()).statusCode, 403);
    assert.deepEqual((await grant(payload, adminHeaders)).json().result.data, { added: true });
    assert.deepEqual(
      (await grant({ email: invitedIdentity.email }, adminHeaders)).json().result.data,
      { added: false },
    );

    f.setIdentity({ ...invitedIdentity, emailIsAuthoritative: false });
    assert.equal((await nativeSignIn()).statusCode, 403);
    f.setIdentity(invitedIdentity);
    const signedIn = await webSignIn();
    assert.equal(signedIn.statusCode, 200);
    const account = signedIn.json().result.data;
    assert.equal(account.isAdmin, false);
    assert.equal((await nativeSignIn()).json().result.data.id, account.id);
    f.setIdentity({ ...invitedIdentity, subject: 'synthetic-reassigned-email' });
    assert.equal((await nativeSignIn()).statusCode, 403);
    f.setIdentity({ ...invitedIdentity, email: 'synthetic-updated@example.invalid' });
    assert.equal((await nativeSignIn()).json().result.data.id, account.id);
  } finally {
    await f.app.close();
    f.store.close();
  }
});
