import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { readPublicSite } from '../apps/api/src/public-site-config.ts';

const site = {
  WEB_ORIGIN: 'https://example.invalid',
  OPERATOR_NAME: 'Synthetic & operator',
  CONTACT_EMAIL: 'contact+test@example.invalid',
};
test('host settings require an exact HTTPS origin and confirmed public operator contact', () => {
  assert.deepEqual(readPublicSite(site), {
    origin: site.WEB_ORIGIN,
    operator: site.OPERATOR_NAME,
    email: site.CONTACT_EMAIL,
  });
  for (const value of [
    undefined,
    '',
    'http://example.invalid',
    'https://example.invalid/',
    'https://example.invalid/path',
    'https://user:private@example.invalid',
    'https://example.invalid?q=private',
    'https://example.invalid#private',
  ])
    assert.throws(
      () => readPublicSite({ ...site, WEB_ORIGIN: value }),
      /^Error: Set WEB_ORIGIN to the exact public HTTPS origin/,
    );
  for (const value of [undefined, ' ', 'two\nlines'])
    assert.throws(
      () => readPublicSite({ ...site, OPERATOR_NAME: value }),
      /^Error: Set OPERATOR_NAME/,
    );
  for (const value of [
    undefined,
    '',
    'someone',
    'contact@example.invalid?subject=injected',
    'contact@example.invalid,other@example.invalid',
  ])
    assert.throws(
      () => readPublicSite({ ...site, CONTACT_EMAIL: value }),
      /^Error: Set CONTACT_EMAIL/,
    );
});

test('production startup fails closed without an explicit origin or Google client configuration', () => {
  const main = new URL('../apps/api/src/main.ts', import.meta.url);
  for (const config of [
    { WEB_ORIGIN: '' },
    { WEB_ORIGIN: 'https://example.invalid', GOOGLE_CLIENT_ID: '' },
  ]) {
    const result = spawnSync(process.execPath, [fileURLToPath(main)], {
      encoding: 'utf8',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        DATABASE_PATH: ':memory:',
        GOOGLE_CLIENT_ID: '',
        ...config,
      },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Configure (WEB_ORIGIN|GOOGLE_CLIENT_ID) for deployment/);
  }
});

test('production startup rejects transient or relative database paths before creating storage', () => {
  for (const database of [':memory:', 'relative.sqlite']) {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('../apps/api/src/main.ts', import.meta.url))],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_ENV: 'production',
          WEB_ORIGIN: 'https://example.invalid',
          GOOGLE_CLIENT_ID: 'synthetic-public-client',
          DATABASE_PATH: database,
        },
      },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Configure an absolute persistent DATABASE_PATH/);
  }
});
