import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { RouterOutputs } from '../src/client';
import { stubGoogle, stubSignInOptions } from './google-stub';

test('capture synthetic web screens and verify the offline mobile/web atlas', async ({ page }) => {
  test.setTimeout(120_000);
  const directory = resolve('../../artifacts/design/screens');
  await mkdir(directory, { recursive: true });
  const maps: RouterOutputs['listMaps'] = [
    {
      id: 'synthetic-map-a',
      name: 'Community roads',
      description: 'Synthetic atlas example.',
      graphId: null,
      isCreator: true,
      isWalker: false,
    },
    {
      id: 'synthetic-map-b',
      name: 'Neighbourhood routes',
      description: 'Synthetic joined area.',
      graphId: null,
      isCreator: false,
      isWalker: true,
    },
  ];
  const walks: RouterOutputs['listWalks'] = [
    {
      id: 'synthetic-walk',
      mapId: 'synthetic-map-b',
      mapName: 'Neighbourhood routes',
      name: 'Weekend walk',
      createdAt: '2026-11-29T12:00:00Z',
      isOwn: true,
    },
  ];
  let mode: 'anonymous' | 'member' | 'admin' | 'failure' = 'anonymous';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await stubGoogle(page);
  await stubSignInOptions(page);
  await page.route('https://tiles.openfreemap.org/**', (route) => route.abort());
  await page.route('**/api/trpc/**', (route) => {
    const procedure = new URL(route.request().url()).pathname.split('/').at(-1);
    const reply = (data: unknown) => route.fulfill({ json: { result: { data } } });
    if (procedure === 'getSession') {
      if (mode === 'anonymous')
        return route.fulfill({
          status: 401,
          json: {
            error: {
              message: 'Sign in to continue.',
              code: -32001,
              data: { code: 'UNAUTHORIZED', httpStatus: 401 },
            },
          },
        });
      if (mode === 'failure')
        return route.fulfill({
          status: 503,
          json: {
            error: {
              message: 'Unavailable.',
              code: -32603,
              data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 503 },
            },
          },
        });
      const session: RouterOutputs['getSession'] = {
        id: 'synthetic-user',
        name: 'Synthetic tester',
        email: 'synthetic@example.invalid',
        isAdmin: mode === 'admin',
        csrfToken: 'synthetic-csrf',
      };
      return reply(session);
    }
    if (procedure === 'getWebSignInOptions')
      return reply({
        enabled: true,
        clientId: 'synthetic-client',
        nonce: 'b'.repeat(64),
        expiresAt: Date.now() + 300_000,
      });
    if (procedure === 'listMaps') return reply(maps);
    if (procedure === 'listWalks') return reply(walks);
    if (procedure === 'listCoverageWalks') return reply([]);
    if (procedure === 'listGraphs') return reply([]);
    if (procedure === 'getMapEditorArea') return reply({ draft: null, rings: null });
    if (procedure === 'getMapImportExtent') return reply([8, 54.5, 15.3, 58]);
    if (procedure === 'getSettings') return reply({ allowMapCreation: true });
    return route.fulfill({ status: 404 });
  });
  async function capture(name: string) {
    const dialog = page.getByRole('dialog');
    if (await dialog.count()) await expect(dialog).toHaveCSS('opacity', '1');
    await page.screenshot({ path: resolve(directory, name + '.png'), animations: 'allow' });
  }
  async function open(route: string, heading: string) {
    // Use the actual built Fastify-served app, not a drawn substitute.
    await page.goto('http://127.0.0.1:7241' + route);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const [name, route, heading] of [
    ['web-home', '/', 'A little less overlap. A lot more ground covered.'],
    ['web-privacy', '/privacy/', 'Pathmark privacy policy'],
    ['web-terms', '/terms/', 'Pathmark is a coordination tool.'],
  ]) {
    await open(route, heading);
    if (name === 'web-privacy')
      await expect(page.getByText('Synthetic & operator', { exact: true }).first()).toBeVisible();
    await capture(name);
  }
  await page.goto('http://127.0.0.1:7241/missing-atlas-page', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await capture('web-not-found');
  await open('/app', 'Sign in to Pathmark');
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await capture('web-sign-in');
  mode = 'member';
  await open('/app', 'Maps');
  await open('/app/maps', 'Maps');
  await expect(page.getByRole('heading', { name: 'Community roads' })).toBeVisible();
  await capture('web-maps');
  for (const [button, title, name] of [
    ['Create a map', 'Create a map', 'web-create-map'],
    ['Join a map', 'Join a map', 'web-join'],
  ]) {
    await page.getByRole('button', { name: button, exact: true }).click();
    await expect(page.getByRole('dialog', { name: title })).toBeVisible();
    await capture(name);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Open Community roads', exact: true }).click();
  await page.getByRole('button', { name: 'Manage map', exact: true }).click();
  for (const [button, title, name] of [
    ['Edit details', 'Edit map details', 'web-edit-map'],
    ['Invite a walker', 'Invite a walker to Community roads', 'web-invite'],
  ]) {
    await page.getByRole('button', { name: button, exact: true }).click();
    await expect(page.getByRole('dialog', { name: title })).toBeVisible();
    await capture(name);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Set up area' }).click();
  await expect(page.getByRole('dialog', { name: 'Set up roadway area' })).toBeVisible();
  await expect(page.getByText('Import options', { exact: true })).toBeVisible();
  await expect(page.getByLabel('GeoJSON boundary', { exact: true })).toBeHidden();
  await capture('web-area-setup');
  await page.keyboard.press('Escape');
  await open('/app/walks', 'Your walks');
  await expect(page.getByText('Weekend walk', { exact: true })).toBeVisible();
  await capture('web-walks');
  await page.goto('http://127.0.0.1:7241/app/settings');
  await expect(page.getByRole('alert')).toContainText(
    'System settings are only available to admins.',
  );
  await capture('web-settings-denied');
  mode = 'admin';
  await open('/app/settings', 'System settings');
  await expect(page.getByRole('switch')).toBeVisible();
  await capture('web-settings');
  mode = 'failure';
  await page.goto('http://127.0.0.1:7241/app');
  await expect(page.getByRole('alert')).toContainText('workspace is unavailable');
  await capture('web-unavailable');
  mode = 'member';
  await page.setViewportSize({ width: 390, height: 844 });
  await open('/app/maps', 'Maps');
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await expect(page.getByRole('link', { name: 'Maps', exact: true })).toBeVisible();
  await capture('web-narrow-nav');
  // Generate the file from public brand tokens, current route inventory and these synthetic captures.
  await import('../../../tools/design/build-screen-atlas.ts');
  const external: string[] = [];
  await page.route('http://**/*', (route) => {
    external.push(route.request().url());
    return route.abort();
  });
  await page.route('https://**/*', (route) => {
    external.push(route.request().url());
    return route.abort();
  });
  await page.goto(pathToFileURL(resolve('../../artifacts/design/pathmark-app-atlas.html')).href);
  for (const width of [320, 736, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    expect(
      await page
        .locator('img')
        .evaluateAll((images) =>
          images.every(
            (image) =>
              (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0,
          ),
        ),
    ).toBe(true);
  }
  await expect(page.locator('[data-mobile-screen]')).toHaveCount(17);
  await expect(page.locator('[data-web-screen]')).toHaveCount(17);
  const preview = resolve('../../artifacts/design');
  await mkdir(preview, { recursive: true });
  await page.screenshot({ path: resolve(preview, 'atlas-web-preview.png') });
  await page.locator('#mobile').evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: resolve(preview, 'atlas-mobile-preview.png') });
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});
