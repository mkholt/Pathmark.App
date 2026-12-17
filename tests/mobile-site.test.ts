import assert from 'node:assert/strict';
import test from 'node:test';
import { apiOrigin } from '../apps/mobile/src/site.ts';

test('connection setup only accepts exact HTTPS origins', () => {
  for (const valid of ['https://pathmark.example.invalid', 'https://localhost:5174']) {
    assert.equal(apiOrigin(valid), valid);
    assert.equal(apiOrigin(` ${valid}\n`), valid);
  }
  for (const invalid of [
    undefined,
    '',
    'pathmark.example.invalid',
    'http://pathmark.example.invalid',
    'https://pathmark.example.invalid/',
    'https://pathmark.example.invalid/api/trpc',
    'https://pathmark.example.invalid?',
    'https://pathmark.example.invalid#',
    'https://pathmark.example.invalid:443',
    'https://pathmark.example.invalid:65536',
    'https://trusted.example.invalid@other.example.invalid',
    'https://pathmark.example.invalid\\other.example.invalid',
    'https://pathmark.example.invalid%2Fother.example.invalid',
  ])
    assert.throws(() => apiOrigin(invalid), /Enter an HTTPS server address/);
});

test('mobile requests omit cookies and refuse redirects from the confirmed server', async () => {
  const { createMobileApi } = await import('../apps/mobile/src/api/client.ts');
  const transportError = new Error('Redirect not followed');
  let requestChecked = false;
  const api = createMobileApi(
    'https://pathmark.example.invalid',
    async () => 'synthetic-token',
    () => assert.fail('Redirect is not a session-expiry response'),
    async (input, init) => {
      assert.equal(String(input), 'https://pathmark.example.invalid/api/trpc/getSession');
      assert.equal(init?.credentials, 'omit');
      assert.equal(init?.redirect, 'error');
      requestChecked = true;
      throw transportError;
    },
  );
  await assert.rejects(() => api.getSession.query(), /Redirect not followed/);
  assert.equal(requestChecked, true);
});
