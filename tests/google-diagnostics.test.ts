import test from 'node:test';
import assert from 'node:assert/strict';
import {
  googleClientDiagnostics,
  safeGoogleErrorDetails,
} from '../apps/mobile/src/google-check.ts';
test('Only well-formed public OAuth client IDs are displayed', () => {
  const valid = '12345-abcdef.apps.googleusercontent.com';
  assert.equal(googleClientDiagnostics(valid).publicWebClientId, valid);
  assert.equal(googleClientDiagnostics(' ' + valid + ' ').trimmed, true);
  for (const value of ['child@example.test', 'token.secret', 'password', undefined]) {
    const info = googleClientDiagnostics(value);
    assert.equal(info.validFormat, false);
    assert.ok(!info.publicWebClientId.includes('child@'));
  }
});
test('Provider diagnostics classify messages without exposing arbitrary fields', () => {
  const info = safeGoogleErrorDetails({
    name: 'PrivateName',
    message: 'non-recoverable sign-in failure account secret',
    idToken: 'secret',
    nativeStackAndroid: [{ token: 'secret' }],
  });
  assert.equal(info.messageKind, 'non-recoverable-sign-in');
  assert.equal(info.errorType, 'provider-error');
  assert.doesNotMatch(JSON.stringify(info), /secret|PrivateName|account/);
});
