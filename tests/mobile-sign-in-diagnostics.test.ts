import assert from 'node:assert/strict';
import test from 'node:test';
import { signInTrace, type SignInReport } from '../apps/mobile/src/api/sign-in-diagnostics.ts';

function attempt() {
  let now = 400;
  const reports: SignInReport[] = [];
  const trace = signInTrace(
    (steps) => reports.push(steps),
    () => now,
  );
  return {
    trace,
    latest: () => reports.at(-1),
    tick: () => {
      now += 50;
    },
  };
}

test('The report shows the in-progress phase and retains completed phases', () => {
  const { trace, latest, tick } = attempt();
  trace.start('google-session-token');
  const inProgress = latest();
  tick();
  trace.start('pathmark-request');
  tick();
  trace.start('pathmark-response', 200);
  tick();
  trace.start('local-account-save');
  tick();
  trace.fail(new Error('native sqlite exception'));
  assert.deepEqual(inProgress, [
    { stage: 'google-session-token', status: 'started', elapsedMs: 0 },
  ]);
  assert.deepEqual(latest(), [
    { stage: 'google-session-token', status: 'completed', elapsedMs: 50 },
    { stage: 'pathmark-request', status: 'completed', elapsedMs: 100 },
    { stage: 'pathmark-response', status: 'completed', elapsedMs: 150, httpStatus: 200 },
    { stage: 'local-account-save', status: 'failed', elapsedMs: 200 },
  ]);
});

test('Distinguishes no HTTP response from a Pathmark access rejection', () => {
  const network = attempt();
  network.trace.start('pathmark-request');
  network.trace.fail({ message: 'https://private.example/api', code: 'NETWORK_ERROR' });
  assert.deepEqual(network.latest()?.at(-1), {
    stage: 'pathmark-request',
    status: 'failed',
    elapsedMs: 0,
  });

  const denied = attempt();
  denied.trace.start('pathmark-request');
  denied.trace.start('pathmark-response', 403);
  denied.trace.fail(
    { message: 'user@example.test', meta: { Authorization: 'Bearer secret' } },
    'FORBIDDEN',
  );
  assert.deepEqual(denied.latest()?.at(-1), {
    stage: 'pathmark-response',
    status: 'failed',
    elapsedMs: 0,
    httpStatus: 403,
    code: 'FORBIDDEN',
  });
});

test('Copies only allowlisted Google error codes and distinguishes cancellation', () => {
  const provider = attempt();
  provider.trace.start('google-sign-in');
  provider.trace.fail({ code: '10', stack: 'private stack', idToken: 'private token' });
  assert.deepEqual(provider.latest()?.at(-1), {
    stage: 'google-sign-in',
    status: 'failed',
    elapsedMs: 0,
    code: '10',
  });

  const unknown = attempt();
  unknown.trace.start('google-sign-in');
  unknown.trace.fail({ code: 'person@example.test', message: 'private data' });
  assert.equal(unknown.latest()?.at(-1)?.code, 'UNKNOWN');
  assert.doesNotMatch(JSON.stringify(unknown.latest()), /private|person@/);

  const cancelled = attempt();
  cancelled.trace.start('google-sign-in');
  cancelled.trace.cancel();
  assert.equal(cancelled.latest()?.at(-1)?.status, 'cancelled');
});

test('Records a session loss once, and only after the session was activated', () => {
  const { trace, latest, tick } = attempt();
  trace.start('pathmark-response', 200);
  trace.sessionEnded('UNAUTHORIZED');
  assert.equal(latest()?.at(-1)?.stage, 'pathmark-response');
  trace.start('session-active');
  trace.complete();
  const signedIn = latest();
  tick();
  trace.sessionEnded('UNAUTHORIZED');
  const signedOut = latest();
  trace.sessionEnded('NO_ID_TOKEN');
  assert.equal(latest(), signedOut);
  assert.deepEqual(latest(), [
    ...(signedIn ?? []),
    {
      stage: 'session-ended',
      status: 'failed',
      elapsedMs: 50,
      code: 'UNAUTHORIZED',
      httpStatus: 401,
    },
  ]);
});

test('A Google token or account failure after activation does not claim a server rejection', () => {
  const { trace, latest } = attempt();
  trace.start('session-active');
  trace.complete();
  trace.sessionEnded('ACCOUNT_MISMATCH');
  assert.deepEqual(latest()?.at(-1), {
    stage: 'session-ended',
    status: 'failed',
    elapsedMs: 0,
    code: 'ACCOUNT_MISMATCH',
  });
});
