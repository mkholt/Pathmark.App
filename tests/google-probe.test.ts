import test from 'node:test';
import assert from 'node:assert/strict';
import { runGoogleProbe, safeProviderCode } from '../apps/mobile/src/google-check.ts';
import type { GoogleProbePort } from '../apps/mobile/src/google-check.ts';
function fake(overrides: Partial<GoogleProbePort> = {}) {
  const calls: string[] = [];
  const port: GoogleProbePort = {
    configure: (id) => {
      calls.push('configure:' + id);
    },
    hasPlayServices: async () => {
      calls.push('play');
      return true;
    },
    signIn: async () => {
      calls.push('signin');
      return { cancelled: false, idTokenReceived: true };
    },
    signOut: async () => {
      calls.push('signout');
    },
    errorCode: () => '10',
    ...overrides,
  };
  return { port, calls };
}
test('Google probe is inert when the public client ID is absent', async () => {
  for (const id of [undefined, '', '   ']) {
    const { port, calls } = fake();
    assert.deepEqual(await runGoogleProbe(port, id), { outcome: 'not-configured' });
    assert.deepEqual(calls, []);
  }
});
test('Google probe reports token presence, never validated identity', async () => {
  const { port, calls } = fake();
  assert.deepEqual(await runGoogleProbe(port, ' public-client '), {
    outcome: 'id-token-received-not-validated',
  });
  assert.deepEqual(calls, ['configure:public-client', 'play', 'signin', 'signout']);
});
test('Google cancellation still clears the SDK app session', async () => {
  const { port, calls } = fake({
    signIn: async () => ({ cancelled: true, idTokenReceived: false }),
  });
  assert.deepEqual(await runGoogleProbe(port, 'id'), { outcome: 'cancelled' });
  assert.equal(calls.at(-1), 'signout');
});
test('Google sign-in without an ID token cannot be labelled success', async () => {
  const { port } = fake({ signIn: async () => ({ cancelled: false, idTokenReceived: false }) });
  assert.deepEqual(await runGoogleProbe(port, 'id'), { outcome: 'no-id-token' });
});
test('Google failure reports only a bounded provider code, never exception identity', async () => {
  const { port, calls } = fake({
    signIn: async () => {
      throw new Error('child@example.test token: super-secret-token');
    },
  });
  const result = await runGoogleProbe(port, 'id');
  assert.deepEqual(result, { outcome: 'failed', code: '10' });
  assert.doesNotMatch(JSON.stringify(result), /child|example|super-secret/);
  assert.equal(calls.at(-1), 'signout');
});
test('Missing Play services prevents the sign-in call', async () => {
  const { port, calls } = fake({ hasPlayServices: async () => false });
  assert.deepEqual(await runGoogleProbe(port, 'id'), {
    outcome: 'failed',
    code: 'PLAY_SERVICES_NOT_AVAILABLE',
  });
  assert.ok(!calls.includes('signin'));
  assert.equal(calls.at(-1), 'signout');
});
test('Google cache cleanup failure is visible, not silently a successful probe', async () => {
  const { port } = fake({
    signOut: async () => {
      throw new Error('do not expose account');
    },
  });
  assert.deepEqual(await runGoogleProbe(port, 'id'), {
    outcome: 'cleanup-failed',
    code: 'SIGN_OUT_FAILED',
  });
});
test('Google configure errors are handled without skipping cleanup', async () => {
  const { port, calls } = fake({
    configure: () => {
      throw new Error('private configuration');
    },
    errorCode: () => 'DEVELOPER_ERROR',
  });
  assert.deepEqual(await runGoogleProbe(port, 'id'), {
    outcome: 'failed',
    code: 'DEVELOPER_ERROR',
  });
  assert.deepEqual(calls, ['signout']);
});
test('Unexpected provider-code values cannot copy names, subjects or tokens to UI', () => {
  for (const code of [
    'child@example.test',
    'PersonName',
    '12345678901234567890',
    'token.fragment.signature',
    null,
    undefined,
    42,
  ])
    assert.equal(safeProviderCode(code), 'UNKNOWN');
  for (const code of ['10', '12501', '-1', 'DEVELOPER_ERROR', 'PLAY_SERVICES_NOT_AVAILABLE'])
    assert.equal(safeProviderCode(code), code);
});

test('Diagnostic events identify the failing stage and never copy raw provider data', async () => {
  const { port } = fake({
    signIn: async () => {
      throw Object.assign(new Error('DEVELOPER_ERROR child@example.test token: secret'), {
        nativeStackAndroid: [{ file: 'sensitive' }],
      });
    },
  });
  const events: import('../apps/mobile/src/google-check.ts').GoogleDiagnosticEvent[] = [];
  await runGoogleProbe(port, 'id', (event) => events.push(event));
  assert.deepEqual(
    events.map((e) => [e.stage, e.status]),
    [
      ['configuration', 'started'],
      ['configuration', 'completed'],
      ['play-services', 'started'],
      ['play-services', 'completed'],
      ['sign-in', 'started'],
      ['sign-in', 'failed'],
      ['cleanup', 'started'],
      ['cleanup', 'completed'],
    ],
  );
  const failure = events.find((e) => e.status === 'failed');
  assert.equal(failure?.code, '10');
  assert.equal(failure?.messageKind, 'developer-configuration-error');
  assert.equal(failure?.nativeStackFrameCount, 1);
  assert.doesNotMatch(JSON.stringify(events), /child@example|secret|sensitive/);
});
test('Diagnostic observer failures cannot break sign-in or cleanup', async () => {
  const { port, calls } = fake();
  assert.equal(
    (
      await runGoogleProbe(port, 'id', () => {
        throw new Error('observer');
      })
    ).outcome,
    'id-token-received-not-validated',
  );
  assert.equal(calls.at(-1), 'signout');
});
test('Asynchronous configure rejection is attributed to configuration, not account sign-in', async () => {
  const { port } = fake({
    configure: async () => {
      throw new Error('DEVELOPER_ERROR');
    },
  });
  const events: import('../apps/mobile/src/google-check.ts').GoogleDiagnosticEvent[] = [];
  await runGoogleProbe(port, 'id', (event) => events.push(event));
  assert.equal(events.find((e) => e.status === 'failed')?.stage, 'configuration');
});
