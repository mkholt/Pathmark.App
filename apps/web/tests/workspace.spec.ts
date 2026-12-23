import { readFile } from 'node:fs/promises';
import { stubGoogle, stubSignInOptions } from './google-stub';
import type { RouterInputs, RouterOutputs } from '../src/client';
import { expect, test, type Page } from '@playwright/test';
const creatorMap = {
  id: 'synthetic-map-a',
  name: 'Community roads',
  description: 'Synthetic map for UI tests.',
  graphId: null,
  isCreator: true,
  isWalker: false,
} satisfies RouterOutputs['listMaps'][number];
const walkerMap = {
  id: 'synthetic-map-b',
  name: 'Neighbourhood routes',
  description: 'Synthetic joined map.',
  graphId: null,
  isCreator: false,
  isWalker: true,
} satisfies RouterOutputs['listMaps'][number];
async function workspace(
  page: Page,
  admin = false,
  maps: RouterOutputs['listMaps'] = [creatorMap, walkerMap],
) {
  const walks = [
    {
      id: 'synthetic-walk',
      mapId: walkerMap.id,
      mapName: walkerMap.name,
      name: 'Weekend walk',
      createdAt: '2026-11-29T12:00:00Z',
      isOwn: true,
    },
  ];
  await page.route('**/api/trpc/**', async (route) => {
    const path = new URL(route.request().url()).pathname.split('/').at(-1);
    const reply = (data: unknown) => route.fulfill({ json: { result: { data } } });
    const method = route.request().method();
    if (path === 'getSession')
      return reply({
        id: 'synthetic-user',
        name: 'Synthetic tester',
        isAdmin: admin,
        csrfToken: 'synthetic-csrf',
      });
    if (path === 'getWebSignInOptions') return reply({ enabled: false });
    if (path === 'listGraphs') return reply([]);
    if (path === 'listMaps' && method === 'GET') return reply(maps);
    if (path === 'createMap' && method === 'POST') {
      const input = route.request().postDataJSON() as RouterInputs['createMap'];
      expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
      maps.push({
        ...creatorMap,
        ...input,
        description: input.description ?? '',
        id: 'synthetic-new-map',
      });
      return reply(maps.at(-1));
    }
    if (path === 'listWalks' && method === 'GET') return reply(walks);
    if (path === 'listCoverageWalks' && method === 'GET') return reply([]);
    if (path === 'updateWalk' && method === 'POST') {
      walks[0].name = (route.request().postDataJSON() as RouterInputs['updateWalk']).name;
      return reply(null);
    }
    if (path === 'getSettings' && method === 'GET') return reply({ allowMapCreation: true });
    if (path === 'updateSettings' && method === 'POST') return reply(null);
    return route.fulfill({ status: 404 });
  });
}
test('signed-out pages show Google sign-in without private data', async ({ page }) => {
  await stubGoogle(page);
  await stubSignInOptions(page);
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
  await page.goto('/app/maps');
  await expect(page.getByRole('heading', { name: 'Sign in to Pathmark' })).toBeVisible();
  await expect(page.getByText('Community roads')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Privacy', exact: true })).toHaveAttribute(
    'href',
    '/privacy/',
  );
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  await expect(page.locator('.welcome-title')).toHaveCSS('color', 'rgb(24, 61, 42)');
  await expect(page.locator('img').first()).toHaveAttribute('src', new RegExp('^data:image/svg'));
  await page.screenshot({ path: '../../artifacts/admin-ui/sign-in-desktop.png', fullPage: true });
});
test('creator and walker actions stay specific to each map', async ({ page }) => {
  await workspace(page);
  await page.goto('/app/maps');
  await expect(page.getByRole('heading', { name: creatorMap.name })).toBeVisible();
  await expect(page.getByRole('heading', { name: walkerMap.name })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit details' })).toHaveCount(0);
  await page.getByRole('button', { name: `Open ${walkerMap.name}` }).click();
  await expect(page.getByRole('button', { name: 'Manage map' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to maps' }).click();
  await expect(page.getByRole('link', { name: 'System settings' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Create a map', exact: true }).click();
  await page.getByLabel('Map name').fill('New community map');
  await page.getByRole('button', { name: 'Create map', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'New community map' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.screenshot({ path: '../../artifacts/admin-ui/maps-desktop.png', fullPage: true });
});
test('map creator can download coverage and confirm deletion after a warning', async ({ page }) => {
  const maps = [
    { ...creatorMap, graphId: 'synthetic-version' },
    { ...walkerMap, graphId: 'synthetic-version' },
  ];
  await workspace(page, false, maps);
  const data = {
    schemaVersion: 1,
    map: { id: creatorMap.id, name: creatorMap.name },
    currentGraphId: maps[0].graphId,
    exportedAt: '2026-11-30T10:00:00Z',
    versions: [],
  } satisfies RouterOutputs['exportMapCoverage'];
  await page.route('**/api/trpc/exportMapCoverage?*', async (route) => {
    expect(JSON.parse(new URL(route.request().url()).searchParams.get('input')!)).toEqual({
      id: creatorMap.id,
    });
    await route.fulfill({ json: { result: { data } } });
  });
  let attempts = 0;
  await page.route('**/api/trpc/deleteMap', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ id: creatorMap.id });
    expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
    if (++attempts === 1) {
      await route.fulfill({
        status: 500,
        json: {
          error: {
            message: 'The request could not be completed.',
            code: -32603,
            data: { httpStatus: 500, code: 'INTERNAL_SERVER_ERROR' },
          },
        },
      });
      return;
    }
    maps.shift();
    await route.fulfill({ json: { result: { data: null } } });
  });
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${creatorMap.name}` }).click();
  await page.getByRole('button', { name: 'Manage map' }).click();
  const remove = page.getByRole('button', { name: 'Delete map', exact: true });
  const exportCoverage = page.getByRole('button', { name: 'Export coverage', exact: true });
  await expect(remove).toHaveCount(1);
  await expect(exportCoverage).toHaveCount(1);
  await exportCoverage.click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download JSON' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(`pathmark-coverage-${creatorMap.id}.json`);
  expect(JSON.parse(await readFile((await file.path())!, 'utf8'))).toEqual(data);
  await remove.click();
  const dialog = page.getByRole('dialog', { name: 'Delete map?' });
  await expect(dialog).toContainText(creatorMap.name);
  await expect(dialog).toContainText('permanently removes all its shared coverage');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(remove).toBeFocused();
  expect(attempts).toBe(0);
  await remove.click();
  const confirm = dialog.getByRole('button', { name: 'Delete map' });
  await confirm.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: creatorMap.name })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: walkerMap.name })).toBeVisible();
});

test('walker can rename their own record', async ({ page }) => {
  await workspace(page);
  await page.goto('/app/walks');
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await page.getByLabel('Walk name').fill('Renamed walk');
  await page.getByRole('button', { name: 'Save record' }).click();
  await expect(page.getByRole('heading', { name: 'Renamed walk' })).toBeVisible();
});
test('non-admin cannot open settings or request settings data', async ({ page }) => {
  await workspace(page);
  let fetched = false;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/trpc/getSettings') fetched = true;
  });
  await page.goto('/app/settings');
  await expect(page.getByText('System settings are only available to admins.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Grant beta access' })).toHaveCount(0);
  expect(fetched).toBe(false);
});
test('admin can open system settings', async ({ page }) => {
  await workspace(page, true);
  await page.goto('/app/settings');
  await expect(page.getByLabel('Allow members to create maps')).toBeChecked();
  await expect(page.getByRole('link', { name: 'System settings' })).toBeVisible();
});
test('admin can grant beta access by Google account email', async ({ page }) => {
  await workspace(page, true);
  const email = 'synthetic-participant@example.invalid';
  let grants = 0;
  await page.route('**/api/trpc/grantBetaAccess', (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
    expect(route.request().postDataJSON()).toEqual({
      email,
    } satisfies RouterInputs['grantBetaAccess']);
    return route.fulfill({ json: { result: { data: { added: ++grants === 1 } } } });
  });
  await page.goto('/app/settings');
  const field = page.getByRole('textbox', { name: 'Google account email' });
  const grant = page.getByRole('button', { name: 'Grant beta access' });
  await field.fill('invalid');
  await grant.click();
  expect(grants).toBe(0);
  await field.fill(email);
  await grant.click();
  await expect(page.getByRole('status')).toHaveText('Email added to the beta access list.');
  await expect(field).toHaveValue('');
  await field.fill(email);
  await grant.click();
  await expect(page.getByRole('status')).toHaveText(
    'This email is already on the beta access list.',
  );
});
for (const { width, admin } of [
  { width: 320, admin: false },
  { width: 390, admin: true },
  { width: 433, admin: false },
  { width: 497, admin: false },
]) {
  test(`mobile account controls stay in the header row at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await workspace(page, admin);
    await page.goto('/app/maps');
    const header = page.getByRole('banner');
    const menu = header.getByRole('button', { name: 'Toggle navigation' });
    const access = header.getByText(admin ? 'Admin' : 'Member', { exact: true });
    const signOut = header.getByRole('button', { name: 'Sign out', exact: true });
    await expect(menu).toBeVisible();
    await expect(access).toBeVisible();
    await expect(signOut).toBeVisible();
    const [navBox, accessBox, signOutBox] = await Promise.all(
      [menu, access, signOut].map(async (item) => (await item.boundingBox())!),
    );
    const centerY = ({ y, height }: { y: number; height: number }) => y + height / 2;
    expect(centerY(accessBox)).toBeCloseTo(centerY(navBox), 0);
    expect(centerY(signOutBox)).toBeCloseTo(centerY(navBox), 0);
    expect(accessBox.x).toBeGreaterThanOrEqual(navBox.x + navBox.width);
    expect(signOutBox.x).toBeGreaterThanOrEqual(accessBox.x + accessBox.width);
    expect(signOutBox.x + signOutBox.width).toBeLessThanOrEqual(width);
    expect(signOutBox.x + signOutBox.width).toBeGreaterThanOrEqual(width - 24);
  });
}

test('mobile navigation opens and pages do not overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await workspace(page);
  await page.goto('/app/maps');
  await expect(page.getByRole('heading', { name: creatorMap.name })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await page.getByRole('link', { name: 'Walk records', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your walks' })).toBeVisible();
  await page.screenshot({ path: '../../artifacts/admin-ui/walks-mobile.png', fullPage: true });
});

test('joining requires invitation review before redemption', async ({ page }) => {
  await workspace(page);
  let joins = 0;
  await page.route('**/api/trpc/previewInvite', (route) =>
    route.fulfill({
      json: {
        result: {
          data: {
            name: 'Invitation-only map',
            description: 'Synthetic preview',
            expiresAt: '2026-12-06T12:00:00Z',
          },
        },
      },
    }),
  );
  await page.route('**/api/trpc/joinMap', (route) => {
    joins++;
    return route.fulfill({ json: { result: { data: { mapId: 'synthetic-invited-map' } } } });
  });
  await page.goto('/app/maps');
  await page.getByRole('button', { name: 'Join a map', exact: true }).click();
  await page.getByLabel('Invitation code').fill('A'.repeat(64));
  await page.getByRole('button', { name: 'Review invitation' }).click();
  await expect(page.getByText('Invitation-only map')).toBeVisible();
  expect(joins).toBe(0);
  await page.getByRole('button', { name: 'Join as walker' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(joins).toBe(1);
});
test('expired session removes the private workspace', async ({ page }) => {
  await workspace(page);
  await page.route('**/api/trpc/listMaps', (route) =>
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
  await page.goto('/app/maps');
  await expect(page.getByRole('heading', { name: 'Sign in to Pathmark' })).toBeVisible();
  await expect(page.getByRole('heading', { name: creatorMap.name })).toHaveCount(0);
});
test('Fastify serves the built sign-in page under its CSP without Google credentials', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) errors.push(message.text());
  });
  await page.goto('http://127.0.0.1:7241/app/maps');
  await expect(page.getByRole('heading', { name: 'Sign in to Pathmark' })).toBeVisible();
  await expect(page.getByText('Google sign-in is not configured.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry sign-in' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the client build excludes server-only storage and authentication libraries', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const visit = async (folder: string): Promise<string[]> => {
    const entries = await readdir(folder, { withFileTypes: true });
    const nested = await Promise.all(
      entries.map((entry) =>
        entry.isDirectory()
          ? visit(join(folder, entry.name))
          : Promise.resolve(entry.name.endsWith('.js') ? [join(folder, entry.name)] : []),
      ),
    );
    return nested.flat();
  };
  const files = await visit('dist/client/assets');
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    for (const marker of ['node:sqlite', 'PRAGMA foreign_keys', 'google-auth-library'])
      expect(text).not.toContain(marker);
  }
});

test('uploaded history supports hide, undo, re-add, and permanent deletion', async ({ page }) => {
  await workspace(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const walk: RouterOutputs['listCoverageWalks'][number] = {
    id: '00000000-0000-4000-8000-000000000001',
    mapId: walkerMap.id,
    mapName: walkerMap.name,
    mapVersionId: `synthetic-${'v'.repeat(90)}`,
    appliesToCurrentMap: true,
    isOwn: true,
    hidden: false,
    undone: false,
    canUndo: true,
    canRestore: false,
    startedAtMs: 1000,
    stoppedAtMs: 2000,
    receivedAt: new Date(3000).toISOString(),
    confirmedLengthM: 50,
  };
  let attempts = 0;
  let deleted = false;
  await page.route('**/api/trpc/listCoverageWalks', (route) =>
    route.fulfill({ json: { result: { data: deleted ? [] : [walk] } } }),
  );
  await page.route('**/api/trpc/setCoverageWalkHidden', (route) => {
    const input = route.request().postDataJSON() as RouterInputs['setCoverageWalkHidden'];
    expect(input).toEqual({ id: walk.id, hidden: !walk.hidden });
    expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
    walk.hidden = input.hidden;
    return route.fulfill({ json: { result: { data: null } } });
  });
  await page.route('**/api/trpc/undoCoverageWalk', (route) => {
    expect(route.request().postDataJSON()).toEqual({ id: walk.id });
    expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
    if (++attempts === 1) return route.fulfill({ status: 500 });
    walk.undone = true;
    walk.canUndo = false;
    walk.canRestore = true;
    return route.fulfill({ json: { result: { data: null } } });
  });
  await page.route('**/api/trpc/restoreCoverageWalk', (route) => {
    expect(route.request().postDataJSON()).toEqual({ id: walk.id });
    expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
    walk.undone = false;
    walk.canRestore = false;
    walk.canUndo = true;
    return route.fulfill({ json: { result: { data: null } } });
  });
  await page.route('**/api/trpc/deleteUndoneCoverageWalk', (route) => {
    expect(route.request().postDataJSON()).toEqual({ id: walk.id });
    expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
    expect(walk.undone).toBe(true);
    deleted = true;
    return route.fulfill({ json: { result: { data: null } } });
  });
  await page.goto('/app/walks');
  const name = page.getByRole('heading', { name: walk.mapName });
  await expect(
    page.getByText(`Map version ID: ${walk.mapVersionId}`, { exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.getByRole('button', { name: 'Hide walk', exact: true }).click();
  await expect(name).toHaveCount(0);
  await page.reload();
  await page.getByLabel('Show hidden walks').check();
  await expect(name).toBeVisible();
  await page.getByRole('button', { name: 'Unhide walk' }).click();
  await expect(page.getByRole('button', { name: 'Hide walk', exact: true })).toBeVisible();
  expect(attempts).toBe(0);
  const undo = page.getByRole('button', { name: 'Undo coverage' });
  await undo.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Sections covered by other', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(attempts).toBe(0);
  await undo.click();
  const confirm = dialog.getByRole('button', { name: 'Undo coverage' });
  await confirm.click();
  await expect(dialog.getByText('The request failed. Try again.')).toBeVisible();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Coverage undone', { exact: true })).toBeVisible();
  await expect(undo).toHaveCount(0);
  await expect(name).toBeVisible();
  const reAdd = page.getByRole('button', { name: 'Re-add coverage' });
  const remove = page.getByRole('button', { name: 'Delete walk', exact: true });
  await reAdd.click();
  await expect(
    dialog.getByText('This restores the walk’s coverage on the current map.'),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Re-add coverage' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(undo).toBeVisible();
  await expect(remove).toHaveCount(0);
  await undo.click();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  walk.appliesToCurrentMap = false;
  await page.reload();
  await reAdd.click();
  await expect(
    dialog.getByText('It won’t count on the current map', { exact: false }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await remove.click();
  await expect(dialog.getByText('permanently deletes', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(name).toBeVisible();
  expect(deleted).toBe(false);
  await remove.click();
  await dialog.getByRole('button', { name: 'Delete walk' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(name).toHaveCount(0);
  await page.reload();
  await expect(reAdd).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Weekend walk' })).toBeVisible();
});
