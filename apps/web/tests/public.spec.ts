import { expect, test } from '@playwright/test';
test('public pages remain readable without JavaScript and without a session', async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    for (const [route, heading] of [
      ['/', 'A little less overlap.'],
      ['/privacy/', 'Pathmark privacy policy'],
      ['/terms/', 'Pathmark is a coordination tool.'],
    ]) {
      const response = await page.goto('http://127.0.0.1:7241' + route);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(heading);
      await expect(page.getByRole('link', { name: 'Open workspace' })).toHaveAttribute(
        'href',
        '/app',
      );
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /^https:\/\//);
    }
  } finally {
    await context.close();
  }
});
test('public and workspace navigation share one origin and keep typography isolated', async ({
  page,
}) => {
  const apiCalls: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/')) apiCalls.push(request.url());
  });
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
  await page.route('**/api/trpc/getWebSignInOptions', (route) =>
    route.fulfill({ json: { result: { data: { enabled: false } } } }),
  );
  await page.goto('http://127.0.0.1:7241/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(apiCalls).toEqual([]);
  await page.getByRole('link', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL(/\/app\/?$/);
  await expect(page.getByRole('heading', { name: 'Sign in to Pathmark' })).toBeVisible();
  await page.getByRole('link', { name: 'Privacy', exact: true }).click();
  await expect(page).toHaveURL(/\/privacy\/?$/);
  await expect(page.getByRole('heading', { name: 'Pathmark privacy policy' })).toBeVisible();
  await expect(page.getByText('Synthetic & operator', { exact: true })).toHaveCount(2);
});
for (const width of [320, 736, 1280])
  test('public layout fits ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await expect(page.getByRole('link', { name: 'Open workspace' })).toBeVisible();
  });

test('Android setup works without JavaScript and uses the website origin without carrying credentials', async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('http://127.0.0.1:7241/?ignored=preview');
    await page.getByRole('link', { name: 'Android setup' }).click();
    await expect(page).toHaveURL(/\/#android-setup$/);
    const setup = page.getByRole('region', { name: 'Set up Pathmark on Android' });
    await expect(setup).toContainText('https://site.example.invalid');
    const qr = setup.getByRole('img', { name: 'QR code for the Pathmark Android setup page' });
    await expect(qr).toBeVisible();
    await expect(qr.locator('path')).toHaveCount(2);
    await expect(setup.getByRole('link', { name: 'Open in Pathmark' })).toHaveAttribute(
      'href',
      'pathmark:///connect?origin=https%3A%2F%2Fsite.example.invalid',
    );
    expect(await setup.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://site.example.invalid/',
    );
    await page.getByRole('link', { name: 'Privacy', exact: true }).click();
    await expect(page.getByText('Synthetic & operator', { exact: true })).toHaveCount(2);
    await expect(
      page.getByRole('link', { name: 'contact+test@example.invalid' }).first(),
    ).toHaveAttribute('href', 'mailto:contact%2Btest@example.invalid');
  } finally {
    await context.close();
  }
});
