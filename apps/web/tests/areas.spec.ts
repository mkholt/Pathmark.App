import { expect, test, type Locator } from '@playwright/test';
import { OPENFREEMAP_STYLE } from '@pathmark/map-config';
import type { RouterOutputs, RouterInputs } from '../src/client';
const map = {
  id: '00000000-0000-4000-8000-000000000010',
  name: 'Synthetic area',
  description: '',
  graphId: null as string | null,
  isCreator: true,
  isWalker: false,
} satisfies RouterOutputs['listMaps'][number];
const ring: [number, number][] = [
  [-73.986, 40.749],
  [-73.984, 40.749],
  [-73.984, 40.751],
  [-73.986, 40.751],
  [-73.986, 40.749],
];
const draft = {
  id: '00000000-0000-4000-8000-000000000011',
  mapId: map.id,
  baseGraphId: null,
  boundary: {
    type: 'Feature' as const,
    properties: {},
    geometry: { type: 'Polygon' as const, coordinates: [ring] },
  },
  metricSrid: 32618,
  roads: [
    {
      id: '100',
      name: 'Synthetic roadway',
      highway: 'residential',
      eligible: true,
      selected: true,
      lengthM: 150,
      warning: null,
      geometry: {
        type: 'LineString' as const,
        coordinates: [
          [-73.986, 40.75],
          [-73.984, 40.75],
        ] as [number, number][],
      },
    },
    {
      id: '200',
      name: 'Synthetic context path',
      highway: 'footway',
      eligible: false,
      selected: false,
      lengthM: 0,
      warning: null,
      geometry: {
        type: 'LineString' as const,
        coordinates: [
          [-73.985, 40.749],
          [-73.985, 40.751],
        ] as [number, number][],
      },
    },
  ],
  source: {
    retrievedAt: '2026-11-30T10:00:00Z',
    dataAsOf: '2026-11-29T23:00:00Z',
    attribution: '© OpenStreetMap contributors',
    license: 'ODbL-1.0',
  },
  requiredLengthM: 150,
} satisfies NonNullable<RouterOutputs['getMapDraft']>;
async function workspace(
  page: import('@playwright/test').Page,
  firstImportError?: 422 | 503,
  rings: (typeof ring)[] | null = [ring],
  roads: NonNullable<RouterOutputs['getMapDraft']>['roads'] = draft.roads,
) {
  let published = false;
  let savedDraft: RouterOutputs['getMapDraft'] = null;
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.route('**/api/trpc/**', (route) => {
    const path = new URL(route.request().url()).pathname.split('/').at(-1),
      reply = (data: unknown) => route.fulfill({ json: { result: { data } } });
    if (path === 'getSession')
      return reply({
        id: 'synthetic-user',
        name: 'Synthetic tester',
        isAdmin: false,
        csrfToken: 'synthetic-csrf',
      });
    if (path === 'listMaps')
      return reply([
        { ...map, graphId: published ? '00000000-0000-4000-8000-000000000012' : null },
      ]);
    if (path === 'listGraphs') return reply([]);
    if (path === 'getMapEditorArea')
      return reply(
        (savedDraft
          ? {
              draft: savedDraft,
              rings: savedDraft.boundary.geometry.coordinates.map((ring) => ring.slice(0, -1)),
            }
          : {
              draft: null,
              rings: (published ? rings : null)?.map((ring) => ring.slice(0, -1)) ?? null,
            }) satisfies RouterOutputs['getMapEditorArea'],
      );
    if (path === 'getMapImportExtent')
      return reply([-74.06, 40.69, -73.91, 40.81] satisfies RouterOutputs['getMapImportExtent']);
    if (path === 'importMapArea') {
      const input = route.request().postDataJSON() as RouterInputs['importMapArea'];
      expect(input.id).toBe(map.id);
      if (rings) expect(input.boundary.geometry.coordinates).toEqual(rings);
      expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
      if (firstImportError) {
        const status = firstImportError;
        firstImportError = undefined;
        return route.fulfill({
          status,
          json: {
            error: {
              message: 'Synthetic provider error that must not be shown',
              code: status === 503 ? -32603 : -32022,
              data: {
                code: status === 503 ? 'SERVICE_UNAVAILABLE' : 'UNPROCESSABLE_CONTENT',
                httpStatus: status,
                path,
              },
            },
          },
        });
      }
      savedDraft = { ...draft, boundary: input.boundary, roads };
      return reply(savedDraft);
    }
    if (path === 'publishMapArea') {
      const input = route.request().postDataJSON() as RouterInputs['publishMapArea'];
      expect(input.requiredWayIds).toEqual(['100']);
      expect(input.reviewed).toBe(true);
      expect(input.draftId).toBe(draft.id);
      published = true;
      savedDraft = null;
      return reply({
        id: '00000000-0000-4000-8000-000000000012',
        name: map.name,
        status: 'reviewed-roadway-map',
        reviewedOn: '2026-11-30',
        graphFingerprint: 'a'.repeat(64),
        policyFingerprint: 'b'.repeat(64),
        settingsFingerprint: 'c'.repeat(64),
        metricSrid: 32618,
        requiredChunkCount: 10,
        requiredLengthM: 150,
      });
    }
    return route.fulfill({
      status: 404,
      json: { error: { message: 'Unavailable', data: { httpStatus: 404 } } },
    });
  });
}
async function renderedBoundary(editor: Locator) {
  const canvas = editor.locator('canvas');
  const points = editor.getByRole('button', { name: /Select point/ });
  const [view, southwest, northeast] = await Promise.all([
    canvas.boundingBox(),
    points.nth(0).boundingBox(),
    points.nth(2).boundingBox(),
  ]);
  if (!view || !southwest || !northeast) return;
  const left = southwest.x + southwest.width / 2 - view.x;
  const right = northeast.x + northeast.width / 2 - view.x;
  const y = (southwest.y + southwest.height / 2 + northeast.y + northeast.height / 2) / 2 - view.y;
  const png = (await canvas.screenshot({ scale: 'css' })).toString('base64');
  return canvas.evaluate(
    async (_canvas, { png, left, right, y }) => {
      const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      const pixel = (fraction: number) =>
        [
          ...context.getImageData(Math.round(left + (right - left) * fraction), Math.round(y), 1, 1)
            .data,
        ].slice(0, 3);
      const outside = pixel(-0.125);
      return { outside, hole: pixel(0.5), filled: pixel(0.125)[0] < outside[0] - 10 };
    },
    { png, left, right, y },
  );
}

test('creator draws/imports a boundary, reviews roadways only and publishes its geometry', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const hole: typeof ring = [
    [-73.9855, 40.7495],
    [-73.9845, 40.7495],
    [-73.9845, 40.7505],
    [-73.9855, 40.7505],
    [-73.9855, 40.7495],
  ];
  await workspace(page, undefined, [ring, hole]);
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${map.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Manage map', exact: true }).click();
  await page.getByRole('button', { name: 'Set up area', exact: true }).click();
  const editor = page.getByLabel('Area boundary editor');
  await expect(editor).toBeVisible();
  expect((await editor.boundingBox())!.width).toBeGreaterThan(1200);
  expect((await editor.boundingBox())!.height).toBeGreaterThan(500);
  await expect(page.getByRole('button', { name: 'Load OSM roads' })).toBeInViewport({ ratio: 1 });
  await page.getByText('Import options', { exact: true }).click();
  await page
    .getByLabel('GeoJSON boundary', { exact: true })
    .fill(JSON.stringify({ type: 'Polygon', coordinates: [ring, hole] }));
  await page.getByRole('button', { name: 'Apply GeoJSON boundary' }).click();
  await page.getByRole('button', { name: 'Load OSM roads', exact: true }).click();
  await expect(page.getByText('Review required roadways', { exact: true })).toBeVisible();
  await expect(page.getByText('OpenStreetMap data as of 2026-11-29 (UTC)')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Synthetic context path/ })).toHaveCount(0);
  await expect(page.getByLabel('Roadway preview map')).toBeVisible();
  await page.getByRole('button', { name: 'Review and save', exact: true }).click();
  const preview = await page.getByLabel('Roadway preview map').boundingBox();
  const reviewPane = await page.getByText('Selected road stretches', { exact: true }).boundingBox();
  expect(reviewPane!.x).toBeGreaterThan(preview!.x + preview!.width);
  await expect(page.getByRole('button', { name: 'Convert and save geometry' })).toBeDisabled();
  await page
    .getByRole('checkbox', { name: 'I reviewed the boundary, roadway selection and access.' })
    .check();
  await page.getByRole('button', { name: 'Convert and save geometry' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('REVIEWED MAP', { exact: true })).toBeVisible();
  // The style is usable before its sprite loads, even if the sprite request fails.
  await page.route('https://tiles.openfreemap.org/test-sprite*', (route) => route.abort());
  await page.route(OPENFREEMAP_STYLE, (route) =>
    route.fulfill({
      json: {
        version: 8,
        sprite: 'https://tiles.openfreemap.org/test-sprite',
        sources: {},
        layers: [
          { id: 'background', type: 'background', paint: { 'background-color': '#ffffff' } },
        ],
      },
    }),
  );
  await page.getByRole('button', { name: 'Set up area', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const points = editor.getByRole('button', { name: /Select point/ });
  await expect(points).toHaveCount(4);
  await expect(points.first()).toBeInViewport();
  await expect(points.last()).toBeInViewport();
  await expect
    .poll(async () => {
      const first = await points.first().boundingBox();
      const second = await points.nth(1).boundingBox();
      return first && second ? Math.abs(first.x - second.x) : 0;
    })
    .toBeGreaterThan(100);
  await expect(page.getByRole('button', { name: 'Load OSM roads' })).toBeEnabled();
  await expect(page.getByRole('option', { name: 'Exclusion 1', exact: true })).toBeAttached();
  await expect
    .poll(() => renderedBoundary(editor))
    .toEqual({
      outside: [255, 255, 255],
      hole: [255, 255, 255],
      filled: true,
    });
  const options = page.getByRole('button', { name: 'Map options' });
  await options.click();
  await page.getByRole('button', { name: 'Use outline only' }).click();
  await options.click();
  await expect
    .poll(() => renderedBoundary(editor))
    .toEqual({
      outside: [237, 241, 232],
      hole: [237, 241, 232],
      filled: true,
    });
});
test('roadway review groups, filters, highlights and removes an individual stretch from the map', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const [road, context] = draft.roads;
  await workspace(
    page,
    undefined,
    [ring],
    [
      { ...road, name: 'Zeta Road', selected: false, id: '300' },
      road,
      context,
      { ...road, name: 'Alpha Road', selected: false, id: '400' },
      {
        ...road,
        id: '101',
        requiredGeometry: {
          type: 'MultiLineString',
          coordinates: [
            [
              [-73.9858, 40.7506],
              [-73.9842, 40.7506],
            ],
          ],
        },
      },
    ],
  );
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${map.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Manage map', exact: true }).click();
  await page.getByRole('button', { name: 'Set up area', exact: true }).click();
  await page.getByText('Import options', { exact: true }).click();
  await page
    .getByLabel('GeoJSON boundary', { exact: true })
    .fill(JSON.stringify({ type: 'Polygon', coordinates: [ring] }));
  await page.getByRole('button', { name: 'Apply GeoJSON boundary' }).click();
  await page.getByText('Import options', { exact: true }).click();
  await page.getByRole('button', { name: 'Load OSM roads', exact: true }).click();
  const roads = page.getByRole('list', { name: 'Roads', exact: true });
  await expect(roads.locator(':scope > li')).toHaveText([
    /Alpha Road/,
    /Synthetic roadway/,
    /Zeta Road/,
  ]);
  const group = roads.getByRole('button', { name: /^Synthetic roadway/ });
  const stretches = roads.getByRole('list', { name: 'Synthetic roadway stretches' });
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await expect(stretches).toBeHidden();
  await expect(roads).not.toContainText('Synthetic context path');
  const filter = page.getByRole('searchbox', { name: 'Filter by road name' });
  await filter.fill('  SyNtHeTiC  ');
  await expect(roads.locator(':scope > li')).toHaveCount(1);
  await filter.fill('no such road');
  await expect(page.getByText('No road names match your filter.')).toBeVisible();
  await filter.fill('Synthetic');
  const all = roads.getByRole('checkbox', { name: 'Include all stretches for Synthetic roadway' });
  const reviewed = page.getByRole('checkbox', { name: /I reviewed the boundary/ });
  await expect(all).toBeChecked();
  await all.click();
  await expect(group).toContainText('0 of 2 included');
  await expect(stretches).toBeHidden();
  await all.click();
  await expect(group).toContainText('2 of 2 included');
  await group.press('Enter');
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await expect(stretches.getByRole('listitem')).toHaveCount(2);
  const first = page.getByRole('checkbox', { name: 'Include Synthetic roadway · Stretch 1' });
  const second = page.getByRole('checkbox', { name: 'Include Synthetic roadway · Stretch 2' });
  const show = page.getByRole('button', { name: 'Show Synthetic roadway · Stretch 2 on map' });
  await show.press('Enter');
  await expect(show).toHaveAttribute('aria-current', 'true');
  await expect(page.getByText('Synthetic roadway · Stretch 2 · Included')).toBeVisible();

  const canvas = page.getByLabel('Roadway preview map').locator('canvas');
  await canvas.click({ position: { x: 80, y: 80 } });
  await expect(page.getByText('No stretch highlighted.')).toBeVisible();
  // The camera was fitted to the clipped span, so its midpoint is at the canvas centre.
  await expect(async () => {
    await canvas.click();
    await expect(show).toHaveAttribute('aria-current', 'true', { timeout: 500 });
  }).toPass();
  await page.getByRole('button', { name: 'Remove from required roads' }).click();
  await expect(second).not.toBeChecked();
  await expect(all).toHaveJSProperty('indeterminate', true);
  await expect(group).toContainText('1 of 2 included');
  await expect(first).toBeChecked();
  await expect(page.getByText('Synthetic roadway · Stretch 2 · Removed')).toBeVisible();
  await page.getByRole('button', { name: 'Restore to required roads' }).click();
  await expect(second).toBeChecked();
  await page.getByRole('button', { name: 'Remove from required roads' }).click();
  await page.getByRole('button', { name: 'Review and save', exact: true }).click();
  await reviewed.check();
  await page.getByRole('button', { name: 'Convert and save geometry' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('unavailable snapshot explains recovery and lets the creator retry the same boundary', async ({
  page,
}) => {
  await workspace(page, 503);
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${map.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Manage map', exact: true }).click();
  await page.getByRole('button', { name: 'Set up area', exact: true }).click();
  const json = JSON.stringify({ type: 'Polygon', coordinates: [ring] });
  await page.getByText('Import options', { exact: true }).click();
  await page.getByLabel('GeoJSON boundary', { exact: true }).fill(json);
  await page.getByRole('button', { name: 'Apply GeoJSON boundary' }).click();
  await page.getByRole('button', { name: 'Load OSM roads', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByLabel('GeoJSON boundary', { exact: true })).toHaveValue(json);
  await expect(page.getByRole('alert')).toContainText(
    'The server’s regional road data is unavailable. Your boundary is still here.',
  );
  await expect(page.getByRole('alert')).not.toContainText('Synthetic provider error');
  await page.getByRole('button', { name: 'Load OSM roads', exact: true }).click();
  await expect(page.getByText('Review required roadways', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('snapshot coverage error preserves the boundary and does not start review', async ({
  page,
}) => {
  await workspace(page, 422);
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${map.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Manage map', exact: true }).click();
  await page.getByRole('button', { name: 'Set up area', exact: true }).click();
  const json = JSON.stringify({ type: 'Polygon', coordinates: [ring] });
  await page.getByText('Import options', { exact: true }).click();
  const boundary = page.getByLabel('GeoJSON boundary', { exact: true });
  await boundary.fill(json);
  await page.getByRole('button', { name: 'Apply GeoJSON boundary' }).click();
  await page.getByRole('button', { name: 'Load OSM roads', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'This boundary is outside the area covered by the server’s regional road data.',
  );
  await expect(boundary).toHaveValue(json);
  await expect(page.getByText('Review required roadways', { exact: true })).toHaveCount(0);
});

test('More than eight GeoJSON exclusions survive reopening and editing resets roadway review', async ({
  page,
}) => {
  const hole: [number, number][] = [
    [-73.9853, 40.7497],
    [-73.9847, 40.7497],
    [-73.9847, 40.7503],
    [-73.9853, 40.7497],
  ];
  const rings = [
    ring,
    hole,
    ...Array.from({ length: 8 }, (_, i): [number, number][] => {
      const x = -73.9859 + i * 0.00022,
        y = 40.7506;
      return [
        [x, y],
        [x + 0.0001, y],
        [x, y + 0.0001],
        [x, y],
      ];
    }),
  ];
  await workspace(page, undefined, rings);
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${map.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Manage map', exact: true }).click();
  const setup = page.getByRole('button', { name: 'Set up area', exact: true });
  await setup.click();
  await page.getByText('Import options', { exact: true }).click();
  const input = page.getByLabel('GeoJSON boundary', { exact: true });
  const apply = page.getByRole('button', { name: 'Apply GeoJSON boundary' });
  await input.fill(JSON.stringify({ type: 'Polygon', coordinates: [ring, ring] }));
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('must be fully inside');
  const load = page.getByRole('button', { name: 'Load OSM roads' });
  await expect(load).toBeDisabled();
  await input.fill(JSON.stringify({ type: 'Polygon', coordinates: rings }));
  await apply.click();
  await load.click();
  const review = page.getByRole('checkbox', { name: /I reviewed the boundary/ });
  await expect(page.getByRole('button', { name: 'Review and save', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await setup.click();
  await page.getByRole('button', { name: 'Edit boundary', exact: true }).click();
  const outline = page.getByRole('combobox', { name: 'Boundary outline' });
  const exclusion = outline.getByRole('option', { name: 'Exclusion 9', exact: true });
  await expect(exclusion).toBeAttached();
  await expect(page.getByRole('button', { name: 'Add exclusion' })).toBeEnabled();
  await outline.selectOption({ label: 'Exclusion 9' });
  await page.getByRole('button', { name: 'Remove exclusion 9' }).click();
  await expect(outline).toHaveValue('0');
  await expect(exclusion).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo boundary edit' }).click();
  await expect(outline).toHaveValue('9');
  await expect(exclusion).toBeAttached();
  await expect(review).toHaveCount(0);
  await expect(load).toBeEnabled();
});

test('draw an interior exclusion on the map after drawing the outer boundary', async ({ page }) => {
  await workspace(page);
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${map.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Manage map', exact: true }).click();
  await page.getByRole('button', { name: 'Set up area', exact: true }).click();
  const canvas = page.getByLabel('Area boundary editor').locator('canvas');
  await expect(canvas).toBeVisible();
  for (const [x, y] of [
    [70, 70],
    [210, 70],
    [210, 210],
    [70, 210],
  ])
    await canvas.click({ position: { x, y } });
  const load = page.getByRole('button', { name: 'Load OSM roads' });
  await expect(load).toBeEnabled();
  const add = page.getByRole('button', { name: 'Add exclusion' });
  await add.click();
  await expect(load).toBeDisabled();
  for (const [x, y] of [
    [100, 100],
    [160, 100],
    [130, 160],
  ])
    await canvas.click({ position: { x, y } });
  const outline = page.getByRole('combobox', { name: 'Boundary outline' });
  await expect(outline).toHaveValue('1');
  await expect(load).toBeEnabled();
  await page.getByRole('button', { name: 'Undo boundary edit' }).click();
  await expect(load).toBeDisabled();
});

test('bounded editor draws a rectangle and moves, inserts and removes its existing points', async ({
  page,
}) => {
  await workspace(page, undefined, null);
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${map.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Manage map', exact: true }).click();
  await page.getByRole('button', { name: 'Set up area', exact: true }).click();
  const editor = page.getByLabel('Area boundary editor');
  const canvas = editor.locator('canvas');
  await expect(canvas).toBeVisible();
  const mapOptions = page.getByRole('button', { name: 'Map options' });
  await mapOptions.click();
  const lon = page.getByRole('textbox', { name: 'Map centre longitude' });
  await lon.fill('0');
  await expect(page.getByRole('button', { name: 'Move map centre' })).toBeDisabled();
  await lon.press('Escape');
  const rectangle = page.getByRole('button', { name: 'Rectangle', exact: true });
  const select = page.getByRole('button', { name: 'Select', exact: true });
  await rectangle.click();
  await expect(rectangle).toHaveAttribute('aria-pressed', 'true');
  await canvas.click({ position: { x: 80, y: 80 } });
  await expect(editor.getByRole('button', { name: /Select point/ })).toHaveCount(0);
  await canvas.click({ position: { x: 210, y: 195 } });
  const points = editor.getByRole('button', { name: /Select point/ });
  await expect(points).toHaveCount(4);
  await expect(select).toHaveAttribute('aria-pressed', 'true');
  await canvas.click({ position: { x: 135, y: 100 } });
  await expect(points).toHaveCount(4);
  const point = editor.getByRole('button', { name: 'Select point 1', exact: true });
  const start = (await point.boundingBox())!;
  await page.mouse.move(start.x + 14, start.y + 14);
  await page.mouse.down();
  await page.mouse.move(start.x + 1, start.y + 2, { steps: 6 });
  await page.mouse.up();
  await expect(point).toHaveAttribute('aria-pressed', 'true');
  expect((await point.boundingBox())!.x).toBeLessThan(start.x - 5);
  await page.getByRole('button', { name: 'Add point after' }).click();
  await canvas.click({ position: { x: 150, y: 215 } });
  await expect(points).toHaveCount(5);
  await expect(editor.getByRole('button', { name: 'Select point 2', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Remove point' }).click();
  await expect(points).toHaveCount(4);
  const third = editor.getByRole('button', { name: 'Select point 3', exact: true });
  await third.click();
  const beforeMove = (await third.boundingBox())!.x;
  await page.getByRole('button', { name: 'Move point', exact: true }).click();
  await canvas.click({ position: { x: 220, y: 68 } });
  await expect.poll(async () => (await third.boundingBox())?.x).toBeGreaterThan(beforeMove + 5);
  const undo = page.getByRole('button', { name: 'Undo boundary edit' });
  await undo.click();
  await expect.poll(async () => (await third.boundingBox())?.x).toBeCloseTo(beforeMove, 0);
  const beforeKeyboard = (await third.boundingBox())!.x;
  await third.press('Shift+ArrowRight');
  await expect.poll(async () => (await third.boundingBox())?.x).toBeGreaterThan(beforeKeyboard + 5);
  await expect(points).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Load OSM roads' })).toBeEnabled();
});

test('pasted boundaries outside the snapshot cannot replace the editor geometry', async ({
  page,
}) => {
  await workspace(page);
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${map.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Manage map', exact: true }).click();
  await page.getByRole('button', { name: 'Set up area', exact: true }).click();
  await expect(page.getByLabel('Area boundary editor')).toBeVisible();
  await page.getByText('Import options', { exact: true }).click();
  const input = page.getByLabel('GeoJSON boundary', { exact: true });
  const apply = page.getByRole('button', { name: 'Apply GeoJSON boundary' });
  await input.fill(JSON.stringify({ type: 'Polygon', coordinates: [ring] }));
  await apply.click();
  const points = page
    .getByLabel('Area boundary editor')
    .getByRole('button', { name: /Select point/ });
  await expect(points).toHaveCount(4);
  await input.fill(
    JSON.stringify({
      type: 'Polygon',
      coordinates: [ring.map(([x, y]) => [x + 1, y])],
    }),
  );
  await apply.click();
  await expect(page.getByRole('alert')).toContainText(
    'The GeoJSON boundary must be within the snapshot extent.',
  );
  await expect(points).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Load OSM roads' })).toBeDisabled();
});

test('area editor prioritizes the map and keeps optional controls collapsed on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await workspace(page);
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${map.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Manage map', exact: true }).click();
  const setup = page.getByRole('button', { name: 'Set up area', exact: true });
  await setup.click();
  const dialog = page.getByRole('dialog', { name: 'Set up roadway area' });
  const canvas = dialog.getByLabel('Area boundary editor');
  await expect(canvas).toBeVisible();
  expect((await canvas.boundingBox())!.width).toBeGreaterThan(350);
  expect((await canvas.boundingBox())!.height).toBeGreaterThan(400);
  await expect(dialog.getByLabel('GeoJSON boundary')).toBeHidden();
  await expect(dialog.getByLabel('Map centre longitude')).toBeHidden();
  const draw = dialog.getByRole('button', { name: 'Draw points', exact: true });
  const rectangle = dialog.getByRole('button', { name: 'Rectangle', exact: true });
  const select = dialog.getByRole('button', { name: 'Select', exact: true });
  await expect(draw).toHaveAttribute('aria-pressed', 'true');
  for (const mode of [draw, rectangle, select]) await expect(mode).toBeInViewport({ ratio: 1 });
  await rectangle.press('Enter');
  await expect(rectangle).toHaveAttribute('aria-pressed', 'true');
  const beforeCorner = (await canvas.boundingBox())!.y;
  await canvas.locator('canvas').click({ position: { x: 80, y: 80 } });
  await expect(dialog.getByText('Choose the opposite corner.')).toBeVisible();
  expect((await canvas.boundingBox())!.y).toBeCloseTo(beforeCorner, 0);
  await select.press('Enter');
  await expect(select).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByText('Choose the opposite corner.')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Undo boundary edit' })).toBeDisabled();
  const options = dialog.getByRole('button', { name: 'Map options' });
  await options.press('Enter');
  await expect(dialog.getByLabel('Map centre longitude')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(options).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(setup).toBeFocused();
});
