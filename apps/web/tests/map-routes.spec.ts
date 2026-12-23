import { expect, test, type Page } from '@playwright/test';
import type { RouterInputs, RouterOutputs } from '../src/client';
import { samplePacket } from '../../api/tests/map-fixture';

const map = {
  id: '00000000-0000-4000-8000-000000000043',
  name: 'Synthetic route map',
  description: '',
  graphId: samplePacket.descriptor.id,
  isCreator: true,
  isWalker: false,
} satisfies RouterOutputs['listMaps'][number];
const features = samplePacket.overlay.pieces.features.slice(0, 3);
const [first, second, third] = features.map((feature) => feature.properties.chunkId);
const section = (id: number) => new RegExp(`^Section ${id} ·`);
const routes = [
  { name: 'Route 1', chunkIds: [first, second] },
  { name: 'Route 2', chunkIds: [third] },
];

test('creator previews an automatic split, moves a section, saves, and reopens the routes', async ({
  page,
}) => {
  const state = await setup(page);
  await openRoutes(page);
  await page.getByRole('button', { name: 'Preview auto split' }).click();
  await expect(page.getByRole('heading', { name: 'Route draft' })).toBeVisible();
  expect(state.attempts).toHaveLength(0);
  await page.getByRole('button', { name: /^Route 2 ·/ }).click();
  await page.getByRole('checkbox', { name: section(second) }).check();
  await page.getByRole('textbox', { name: 'Route name' }).fill('South');
  await page.getByRole('button', { name: 'Save routes' }).click();
  await expect(page.getByText('Routes saved.', { exact: true })).toBeVisible();
  expect(state.attempts).toEqual([
    {
      mapId: map.id,
      graphId: map.graphId,
      expectedRevision: null,
      routes: [
        { name: 'Route 1', chunkIds: [first] },
        { name: 'South', chunkIds: [third, second] },
      ],
    },
  ]);
  await openRoutes(page);
  await expect(page.getByRole('heading', { name: 'Saved routes' })).toBeVisible();
  await page.getByRole('button', { name: /^South ·/ }).click();
  await expect(page.getByRole('heading', { name: 'Sections in South' })).toBeVisible();
  await expect(page.getByRole('button', { name: `Show section ${second} on map` })).toBeVisible();
  await expect(page.getByRole('button', { name: `Show section ${first} on map` })).toHaveCount(0);
});

test('creator can set up routes manually, and a conflicting save keeps the draft until reload', async ({
  page,
}) => {
  const state = await setup(page);
  await openRoutes(page);
  await page.getByRole('button', { name: 'Set up manually' }).click();
  const save = page.getByRole('button', { name: 'Save routes' });
  await expect(save).toBeDisabled();
  const firstSection = page.getByRole('checkbox', { name: section(first) });
  await page.getByRole('button', { name: `Show section ${first} on map` }).click();
  const canvas = page.locator('.maplibregl-canvas');
  await expect(async () => {
    if (!(await firstSection.isChecked())) await canvas.click();
    await expect(firstSection).toBeChecked({ timeout: 500 });
  }).toPass({ timeout: 12_000 });
  await page.getByRole('button', { name: /^Route 2 ·/ }).click();
  await page.getByRole('checkbox', { name: section(second) }).check();
  await expect(save).toBeDisabled();
  await page.getByRole('checkbox', { name: section(third) }).check();
  await expect(save).toBeEnabled();
  state.plan = { revision: '00000000-0000-4000-8000-000000000099', routes };
  await save.click();
  await expect(page.getByRole('alert')).toContainText('Reload the routes to continue.');
  await expect(page.getByRole('heading', { name: 'Route draft' })).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: 'Discard draft and reload routes' }).click();
  await expect(page.getByRole('heading', { name: 'Saved routes' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit routes' }).click();
  await page.getByRole('button', { name: /^Route 2 ·/ }).click();
  await page.getByRole('checkbox', { name: section(second) }).check();
  await save.click();
  await expect(page.getByText('Routes saved.', { exact: true })).toBeVisible();
  expect(state.attempts[1].expectedRevision).toBe('00000000-0000-4000-8000-000000000099');
});

test('walkers can view saved routes but cannot edit or split them', async ({ page }) => {
  await setup(page, false);
  await openRoutes(page);
  await expect(page.getByRole('heading', { name: 'Saved routes' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit routes' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Preview auto split' })).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
});

async function openRoutes(page: Page) {
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${map.name}` }).click();
  await page.getByRole('button', { name: 'Routes', exact: true }).click();
}

async function setup(page: Page, canEdit = true) {
  type Plan = RouterOutputs['getMapRoutes']['plan'];
  const state = {
    plan: (canEdit ? null : { revision: '00000000-0000-4000-8000-000000000099', routes }) as Plan,
    attempts: [] as RouterInputs['saveMapRoutes'][],
  };
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.route('**/api/trpc/**', (route) => {
    const url = new URL(route.request().url());
    const procedure = url.pathname.split('/').at(-1);
    const reply = (data: unknown) => route.fulfill({ json: { result: { data } } });
    if (procedure === 'getSession')
      return reply({
        id: 'synthetic',
        name: 'Synthetic account',
        isAdmin: false,
        csrfToken: 'synthetic-csrf',
      });
    if (procedure === 'listMaps')
      return reply([{ ...map, isCreator: canEdit, isWalker: !canEdit }]);
    if (procedure === 'getMapCoverage')
      return reply({
        bounds: samplePacket.overlay.bounds,
        pieces: samplePacket.overlay.pieces,
        requiredChunkCount: samplePacket.overlay.requiredChunkCount,
        sharedChunkIds: [],
        walks: [],
      } satisfies RouterOutputs['getMapCoverage']);
    if (procedure === 'getMapRoutes')
      return reply({
        graphId: map.graphId,
        plan: state.plan,
        maxRoutes: features.length,
        bounds: samplePacket.overlay.bounds,
        pieces: { type: 'FeatureCollection', features },
        canEdit,
      } satisfies RouterOutputs['getMapRoutes']);
    if (procedure === 'previewMapRouteSplit') {
      expect(JSON.parse(url.searchParams.get('input')!)).toEqual({
        mapId: map.id,
        graphId: map.graphId,
        count: 2,
      });
      return reply(routes);
    }
    if (procedure === 'saveMapRoutes') {
      expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
      const input = route.request().postDataJSON() as RouterInputs['saveMapRoutes'];
      state.attempts.push(input);
      if (input.expectedRevision !== (state.plan?.revision ?? null))
        return route.fulfill({
          status: 409,
          json: {
            error: {
              message: 'Synthetic conflict',
              code: -1,
              data: { code: 'CONFLICT', httpStatus: 409, path: procedure },
            },
          },
        });
      state.plan = { revision: '00000000-0000-4000-8000-000000000055', routes: input.routes };
      return reply(state.plan);
    }
    return route.fulfill({ status: 404 });
  });
  return state;
}
