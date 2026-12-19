import { expect, test, type Page } from '@playwright/test';
import type { RouterInputs, RouterOutputs } from '../src/client';

const walkerMap = {
  id: '00000000-0000-4000-8000-000000000041',
  name: 'Synthetic walker area',
  description: '',
  graphId: 'synthetic-v1',
  isCreator: false,
  isWalker: true,
} satisfies RouterOutputs['listMaps'][number];

test('walker selects roadway sections, saves shared coverage and removes only the manual entry', async ({
  page,
}) => {
  const state = await setup(page);
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${walkerMap.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Report coverage', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add coverage' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Add coverage' }).click();
  const dialog = page.getByRole('dialog', { name: `Manual coverage · ${walkerMap.name}` });
  const save = dialog.getByRole('button', { name: 'Save manual coverage' });
  const review = dialog.getByRole('button', { name: 'Review selection' });
  await expect(review).toBeDisabled();
  await expect(
    dialog.getByText('Road names are not available for this map.', { exact: false }),
  ).toBeVisible();
  // Verify a map click selects geometry before using the accessible section list.
  const canvas = dialog.locator('.maplibregl-canvas');
  await expect(canvas).toBeVisible();
  await expect(async () => {
    if (await review.isDisabled()) await canvas.click();
    await expect(review).toBeEnabled({ timeout: 500 });
  }).toPass({ timeout: 12_000 });
  await dialog.getByText('Select from the section list').click();
  const first = dialog.getByRole('checkbox', { name: /^Section 1 / });
  const second = dialog.getByRole('checkbox', { name: /^Section 2 / });
  await expect(first).toBeChecked();
  await expect(second).toBeDisabled();
  expect(state.saves).toBe(0);
  await review.click();
  await expect(dialog.locator('.maplibregl-canvas')).toBeVisible();
  await save.click();
  await expect(dialog.getByText('Shared coverage updated.')).toBeVisible();
  await expect(first).toBeDisabled();
  await dialog.getByRole('button', { name: 'Remove entry' }).click();
  expect(state.removes).toBe(0);
  await dialog.getByRole('button', { name: 'Remove manual coverage' }).click();
  await expect(dialog.getByText('Manual entry removed.')).toBeVisible();
  await expect(first).toBeEnabled();
  await expect(second).toBeDisabled();
  expect(state.saves).toBe(1);
  expect(state.removes).toBe(1);
});

test('failed save keeps the selection and a version conflict requires a reload', async ({
  page,
}) => {
  const state = await setup(page);
  state.failure = 503;
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${walkerMap.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Report coverage', exact: true }).click();
  await page.getByRole('button', { name: 'Add coverage' }).click();
  await page.getByText('Select from the section list').click();
  const first = page.getByRole('checkbox', { name: /^Section 1 / });
  await first.check();
  const save = page.getByRole('button', { name: 'Save manual coverage' });
  const review = page.getByRole('button', { name: 'Review selection' });
  await review.click();
  await save.click();
  await expect(page.getByRole('alert')).toContainText('The request failed.');
  await expect(page.getByRole('heading', { name: 'Selected road stretches' })).toBeVisible();
  state.failure = 409;
  await save.click();
  expect(state.attempts[0]).toEqual(state.attempts[1]);
  await expect(page.getByRole('alert')).toContainText(
    'Reload the map and select the sections again.',
  );
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(first).not.toBeChecked();
  await expect(review).toBeDisabled();
});

test('walker searches by road name and saves only the selected matching sections', async ({
  page,
}) => {
  const state = await setup(page, { named: true });
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${walkerMap.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Report coverage', exact: true }).click();
  await page.getByRole('button', { name: 'Add coverage' }).click();
  const dialog = page.getByRole('dialog', { name: `Manual coverage · ${walkerMap.name}` });
  const search = dialog.getByRole('searchbox', { name: 'Search by road name' });
  const save = dialog.getByRole('button', { name: 'Save manual coverage' });
  const review = dialog.getByRole('button', { name: 'Review selection' });
  await search.fill('road');
  await expect(dialog.getByText('4 matching sections.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Select all/ })).toHaveCount(0);
  await search.fill('  sIdE  ');
  await expect(dialog.getByText('3 matching sections.')).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /Parallel Road/ })).toHaveCount(0);
  const first = dialog.getByRole('checkbox', { name: /Section 1 · Side Road/ });
  const covered = dialog.getByRole('checkbox', { name: /Section 2 · Side Road.*Covered/ });
  await expect(covered).toBeDisabled();
  await expect(review).toBeDisabled();
  await dialog.getByRole('button', { name: 'Select all 2 uncovered sections' }).click();
  const other = dialog.getByRole('checkbox', { name: /Section 4 · Side Road/ });
  await expect(first).toBeChecked();
  await expect(other).toBeChecked();
  await expect(covered).not.toBeChecked();
  await other.uncheck();
  await search.fill('not a road');
  await expect(dialog.getByText('No road names match your search.')).toBeVisible();
  await expect(dialog.getByText('1 section selected.')).toBeVisible();
  await search.fill('side');
  await expect(first).toBeChecked();
  expect(state.saves).toBe(0);
  await review.click();
  await expect(dialog.locator('.maplibregl-canvas')).toBeVisible();
  await save.click();
  await expect(dialog.getByText('Shared coverage updated.')).toBeVisible();
  await expect(first).toBeDisabled();
  expect(state.saves).toBe(1);
});

async function setup(page: Page, { named = false } = {}) {
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  const state = { saves: 0, removes: 0, failure: 0, attempts: [] as string[] };
  let entry: RouterOutputs['getManualCoverage']['entries'][number] | undefined;
  await page.route('**/api/trpc/**', (route) => {
    const procedure = new URL(route.request().url()).pathname.split('/').at(-1);
    const reply = (data: unknown) => route.fulfill({ json: { result: { data } } });
    if (procedure === 'getSession')
      return reply({
        id: 'synthetic-user',
        name: 'Synthetic walker',
        isAdmin: false,
        csrfToken: 'synthetic-csrf',
      });
    if (procedure === 'listMaps')
      return reply([
        walkerMap,
        {
          ...walkerMap,
          id: 'creator-only',
          name: 'Creator-only map',
          isWalker: false,
          isCreator: true,
        },
        { ...walkerMap, id: 'draft', name: 'Draft map', graphId: null },
      ]);
    if (procedure === 'listGraphs') return reply([]);
    if (procedure === 'getManualCoverage') {
      return reply({
        graphId: walkerMap.graphId,
        bounds: [-73.9853, 40.7498, -73.9847, 40.7502],
        pieces: {
          type: 'FeatureCollection',
          features: (named ? [1, 2, 3, 4] : [1, 2]).map((id) => ({
            type: 'Feature',
            id,
            properties: {
              chunkId: id,
              edgeId: id,
              osmWayId: String(id),
              ...(named ? { roadName: id === 3 ? 'Parallel Road' : 'Side Road' } : {}),
              lengthM: 15,
              terminalAt: null,
            },
            geometry: {
              type: 'LineString',
              coordinates: [
                [-73.9851, 40.75 + (id - 1) * 0.00005],
                [-73.9849, 40.75 + (id - 1) * 0.00005],
              ],
            },
          })),
        },
        sharedChunkIds: entry ? [1, 2] : [2],
        entries: entry ? [entry] : [],
      } satisfies RouterOutputs['getManualCoverage']);
    }
    if (procedure === 'addManualCoverage') {
      expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
      const input = route.request().postDataJSON() as RouterInputs['addManualCoverage'];
      expect(input).toEqual({
        mapId: walkerMap.id,
        graphId: walkerMap.graphId,
        entryId: expect.any(String),
        chunkIds: [1],
      });
      state.attempts.push(input.entryId);
      if (state.failure)
        return route.fulfill({
          status: state.failure,
          json: {
            error: {
              message: 'Synthetic save failure',
              code: -1,
              data: {
                code: state.failure === 409 ? 'CONFLICT' : 'SERVICE_UNAVAILABLE',
                httpStatus: state.failure,
              },
            },
          },
        });
      state.saves++;
      entry = {
        id: input.entryId,
        graphId: input.graphId,
        chunkIds: input.chunkIds,
        createdAt: '2026-12-12T12:00:00Z',
      };
      return reply(null);
    }
    if (procedure === 'removeManualCoverage') {
      expect(route.request().postDataJSON()).toEqual({ mapId: walkerMap.id, entryId: entry?.id });
      state.removes++;
      entry = undefined;
      return reply(null);
    }
    return route.fulfill({ status: 404 });
  });
  return state;
}
