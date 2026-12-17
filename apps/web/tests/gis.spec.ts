import { expect, test } from '@playwright/test';
import { stubGoogle, stubSignInOptions } from './google-stub';
const session = {
  id: 'synthetic-user',
  name: 'Synthetic tester',
  isAdmin: false,
  csrfToken: 'synthetic-session-csrf',
};
async function anonymous(page: import('@playwright/test').Page) {
  await stubGoogle(page);
  await stubSignInOptions(page);
  await page.route('**/api/trpc/listGraphs', (route) =>
    route.fulfill({ json: { result: { data: [] } } }),
  );
  await page.route('**/api/trpc/getSession', (route) =>
    route.fulfill({
      status: 401,
      json: {
        error: {
          message: 'Sign in to continue.',
          code: -32001,
          data: { code: 'UNAUTHORIZED', httpStatus: 401 },
        },
      },
    }),
  );
}
test('GIS posts credentials through typed tRPC with login-CSRF, stores no browser tokens and preserves session logout', async ({
  page,
}) => {
  await anonymous(page);
  let posts = 0;
  let signedIn = false;
  await page.route('**/api/trpc/signInWithGoogle', (route) => {
    posts++;
    expect(route.request().method()).toBe('POST');
    expect(route.request().headers()['x-csrf-token']).toBe('b'.repeat(64));
    expect(route.request().postDataJSON()).toEqual({ credential: 'synthetic-browser-id-token' });
    expect(route.request().url()).not.toContain('synthetic-browser-id-token');
    signedIn = true;
    return route.fulfill({ json: { result: { data: session } } });
  });
  await page.route('**/api/trpc/listMaps', (route) =>
    route.fulfill({ json: { result: { data: [] } } }),
  );
  await page.route('**/api/trpc/logout', (route) => {
    expect(route.request().headers()['x-csrf-token']).toBe(session.csrfToken);
    signedIn = false;
    return route.fulfill({ json: { result: { data: null } } });
  });
  await page.goto('/app/maps');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByRole('heading', { name: 'Maps', exact: true })).toBeVisible();
  expect(posts).toBe(1);
  expect(signedIn).toBe(true);
  expect(
    await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })),
  ).toEqual({ local: 0, session: 0 });
  const options = await page.evaluate(
    () =>
      (window as unknown as { gisOptions: { autoSelect: boolean; uxMode: string; fedcm: boolean } })
        .gisOptions,
  );
  expect(options.autoSelect).toBe(false);
  expect(options.uxMode).toBe('popup');
  expect(options.fedcm).toBe(false);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to Pathmark' })).toBeVisible();
  expect(signedIn).toBe(false);
});
test('blocked Google SDK leaves private data hidden and exposes a working retry', async ({
  page,
}) => {
  await anonymous(page);
  let attempts = 0;
  await page.route('https://accounts.google.com/gsi/client', async (route) => {
    attempts++;
    if (attempts === 1) return route.abort('blockedbyclient');
    return route.fallback();
  });
  await page.goto('/app/maps');
  await expect(page.getByRole('alert')).toContainText('Google sign-in could not load');
  await expect(page.getByRole('heading', { name: 'Maps', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry sign-in' }).click();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(attempts).toBe(2);
});
test('rejected ID token is never accepted by the UI and must obtain a fresh challenge before retry', async ({
  page,
}) => {
  await anonymous(page);
  let prepares = 0;
  await page.route('**/api/trpc/getWebSignInOptions', (route) => {
    prepares++;
    return route.fulfill({
      json: {
        result: {
          data: {
            enabled: true,
            clientId: 'synthetic-web-client',
            nonce: 'b'.repeat(64),
            expiresAt: Date.now() + 300_000,
          },
        },
      },
    });
  });
  await page.route('**/api/trpc/signInWithGoogle', (route) =>
    route.fulfill({
      status: 401,
      json: {
        error: {
          message: 'Rejected synthetic token',
          code: -32001,
          data: { code: 'UNAUTHORIZED', httpStatus: 401 },
        },
      },
    }),
  );
  await page.goto('/app/maps');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByRole('alert')).toContainText('Sign in to continue.');
  await expect(page.getByRole('heading', { name: 'Maps', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry sign-in' }).click();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(prepares).toBe(2);
});
test('GIS script is permitted by the Fastify-served CSP without opening wildcard script origins', async ({
  page,
}) => {
  await stubGoogle(page);
  await stubSignInOptions(page);
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) violations.push(message.text());
  });
  page.on('pageerror', (error) => violations.push(error.message));
  const response = await page.goto('http://127.0.0.1:7241/app/maps');
  expect(response?.headers()['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
  expect(response?.headers()['content-security-policy']).toContain(
    "script-src 'self' https://accounts.google.com/gsi/client",
  );
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(violations).toEqual([]);
});
test('the sign-in button expires safely and offers a fresh challenge on explicit retry', async ({
  page,
}) => {
  await page.clock.install();
  await anonymous(page);
  let issued = 0;
  await page.route('**/api/trpc/getWebSignInOptions', async (route) => {
    issued++;
    const now = await page.evaluate(() => Date.now());
    return route.fulfill({
      json: {
        result: {
          data: {
            enabled: true,
            clientId: 'synthetic-web-client',
            nonce: 'b'.repeat(64),
            expiresAt: now + 300_000,
          },
        },
      },
    });
  });
  await page.goto('/app/maps');
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await page.clock.fastForward(301_000);
  await expect(page.getByRole('alert')).toContainText('Sign-in expired');
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
  expect(issued).toBe(1);
  await page.getByRole('button', { name: 'Retry sign-in' }).click();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(issued).toBe(2);
});
test('optional Google cleanup failure cannot keep a confirmed logged-out private session visible', async ({
  page,
}) => {
  await anonymous(page);
  await page.route('**/api/trpc/signInWithGoogle', (route) =>
    route.fulfill({ json: { result: { data: session } } }),
  );
  await page.route('**/api/trpc/listMaps', (route) =>
    route.fulfill({ json: { result: { data: [] } } }),
  );
  await page.route('**/api/trpc/logout', (route) =>
    route.fulfill({ json: { result: { data: null } } }),
  );
  await page.goto('/app/maps');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByRole('heading', { name: 'Maps', exact: true })).toBeVisible();
  await page.evaluate(() => {
    if (window.google?.accounts?.id)
      window.google.accounts.id.disableAutoSelect = () => {
        throw Error('synthetic provider cleanup failure');
      };
  });
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to Pathmark' })).toBeVisible();
  await expect(page.getByText('Synthetic tester', { exact: true })).toHaveCount(0);
});

test('an unapproved Google account stays signed out and is directed to a Pathmark admin', async ({
  page,
}) => {
  await anonymous(page);
  const message =
    'This Google account does not have beta access. Ask a Pathmark admin to add your Google account email.';
  await page.route('**/api/trpc/signInWithGoogle', (route) =>
    route.fulfill({
      status: 403,
      json: { error: { message, code: -32003, data: { code: 'FORBIDDEN', httpStatus: 403 } } },
    }),
  );
  await page.goto('/app/maps');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByRole('alert')).toHaveText(message);
  await expect(page.getByRole('heading', { name: 'Maps', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retry sign-in' })).toBeVisible();
});
