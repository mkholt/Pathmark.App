import { expect, test, type Page } from '@playwright/test';
import { convertAreaDraft, prepareAreaDraft } from '../../api/src/areas.ts';
import type { RouterInputs, RouterOutputs } from '../src/client';

const map = {
  id: '00000000-0000-4000-8000-000000000025',
  name: 'Synthetic GPX area',
  description: '',
  isCreator: false,
  isWalker: true,
  graphId: '',
} satisfies RouterOutputs['listMaps'][number];
const packet = convertAreaDraft(
  prepareAreaDraft(
    map.id,
    map.name,
    {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-0.001, 0],
            [0.003, 0],
            [0.003, 0.003],
            [-0.001, 0.003],
            [-0.001, 0],
          ],
        ],
      },
    },
    {
      xml: '<osm version="0.6"><node id="1" lon="0" lat="0.001"/><node id="2" lon="0.002" lat="0.001"/><way id="100"><nd ref="1"/><nd ref="2"/><tag k="highway" v="residential"/></way></osm>',
      url: 'synthetic-osm',
      retrievedAt: '2026-12-01T09:00:00Z',
    },
    null,
  ),
  map.name,
  ['100'],
);
map.graphId = packet.descriptor.id;
const start = Date.parse('2026-12-01T10:00:00Z');
const point = (i: number, lat = 0.001) =>
  `<trkpt lat="${lat}" lon="${(i / 25000).toFixed(6)}"><time>${new Date(start + i * 3000).toISOString()}</time></trkpt>`;
const gpx = (...segments: string[]) =>
  `<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1" creator="synthetic"><trk>${segments.map((s) => `<trkseg>${s}</trkseg>`).join('')}</trk></gpx>`;
const normal = gpx(Array.from({ length: 51 }, (_, i) => point(i)).join(''));

async function workspace(page: Page, { changed = false, retry = false } = {}) {
  const submissions: RouterInputs['submitCoverage'][] = [];
  await page.route('**/api/trpc/**', async (route) => {
    const path = new URL(route.request().url()).pathname.split('/').at(-1);
    const reply = (data: unknown) => route.fulfill({ json: { result: { data } } });
    if (path === 'getSession')
      return reply({
        id: 'synthetic',
        name: 'Synthetic tester',
        isAdmin: false,
        csrfToken: 'synthetic-csrf',
      });
    if (path === 'listMaps')
      return reply([
        map,
        { ...map, id: 'creator-only', name: 'Creator only', isWalker: false, isCreator: true },
        { ...map, id: 'draft-map', name: 'Draft map', graphId: null },
      ]);
    if (path === 'listGraphs') return reply([]);
    if (path === 'getMapCoverage')
      return reply({
        bounds: packet.overlay.bounds,
        pieces: packet.overlay.pieces,
        requiredChunkCount: packet.overlay.requiredChunkCount,
        sharedChunkIds: [],
        walks: [],
      } satisfies RouterOutputs['getMapCoverage']);
    if (path === 'getMapBundle') return reply(packet);
    if (path === 'getArea')
      return reply({
        ...map,
        graph: { ...packet.descriptor, id: changed ? 'new-graph' : map.graphId },
      });
    if (path === 'submitCoverage') {
      expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
      const input = route.request().postDataJSON() as RouterInputs['submitCoverage'];
      submissions.push(input);
      if (retry && submissions.length === 1)
        return route.fulfill({
          status: 500,
          json: { error: { message: 'Unavailable', data: { httpStatus: 500 } } },
        });
      return reply({
        id: 'synthetic-receipt',
        receivedAt: '2026-12-01T12:00:00Z',
        confirmedLengthM: 195,
      });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/app/maps');
  await page.getByRole('button', { name: 'Open Synthetic GPX area', exact: true }).click();
  await page.getByRole('button', { name: 'Report coverage', exact: true }).click();
  const button = page.getByRole('button', { name: 'Report coverage from GPX' });
  await expect(button).toHaveCount(1);
  await button.click();
  return { dialog: page.getByRole('dialog'), submissions };
}

async function review(page: Page, xml: string | Buffer) {
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'synthetic.gpx',
    mimeType: 'application/gpx+xml',
    buffer: typeof xml === 'string' ? Buffer.from(xml) : xml,
  });
  await dialog.getByRole('button', { name: 'Review coverage' }).click();
}

test('GPX stays local and coverage is shared only after review, with a stable retry', async ({
  page,
}) => {
  const { dialog, submissions } = await workspace(page, { retry: true });
  await review(page, normal);
  await expect(dialog.getByText(/^Confirmed /)).toContainText(/Confirmed \d+ m/);
  expect(submissions).toEqual([]);
  const share = dialog.getByRole('button', { name: 'Share coverage' });
  await share.click();
  await expect(dialog.getByRole('alert')).toContainText('The request failed');
  await share.click();
  await expect(dialog.getByRole('status', { name: 'Shared coverage updated' })).toBeVisible();
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toEqual({
    mapId: map.id,
    graphId: map.graphId,
    graphFingerprint: packet.descriptor.graphFingerprint,
    policyFingerprint: packet.descriptor.policyFingerprint,
    settingsFingerprint: packet.descriptor.settingsFingerprint,
    startedAtMs: start,
    stoppedAtMs: start + 150000,
    localWalkId: expect.stringMatching(/^gpx-[a-f0-9]{64}$/),
    confirmedChunkIds: expect.arrayContaining([2, 3]),
  });
  expect(packet.matcher.requiredChunkIds).toEqual(
    expect.arrayContaining(submissions[0].confirmedChunkIds),
  );
  expect(submissions[1]).toEqual(submissions[0]);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
});

test('GPX review rejects malformed, route-only, untimed and oversized files', async ({ page }) => {
  const { dialog, submissions } = await workspace(page);
  for (const [file, error] of [
    ['<gpx><trk', 'not a valid GPX'],
    ['<!DOCTYPE gpx><gpx/>', 'without a DTD'],
    ['<gpx><rte><rtept lat="1" lon="2"/></rte></gpx>', 'not a route or waypoint'],
    [gpx('<trkpt lat="1" lon="2"/>'), 'increasing timestamps'],
    [Buffer.alloc(5 * 1024 * 1024 + 1), 'larger than 5 MB'],
  ] as const) {
    await review(page, file);
    await expect(dialog.getByRole('alert')).toContainText(error);
    await expect(dialog.getByRole('button', { name: 'Share coverage' })).toHaveCount(0);
  }
  expect(submissions).toEqual([]);
});

test('GPX does not match an off-map track or connect separate segments', async ({ page }) => {
  const { dialog, submissions } = await workspace(page);
  // If joined, these two short segments would span several required sections.
  const split = gpx(point(0) + point(1), point(3) + point(4));
  await review(page, split);
  await expect(dialog.getByRole('status')).toContainText('No roadway coverage was confirmed');
  await dialog.getByRole('button', { name: 'Choose another file' }).click();
  await review(page, gpx(Array.from({ length: 51 }, (_, i) => point(i, 0.01)).join('')));
  await expect(dialog.getByRole('status')).toContainText('Nothing was shared');
  await expect(dialog.getByRole('button', { name: 'Share coverage' })).toHaveCount(0);
  expect(submissions).toEqual([]);
});

test('sharing asks for a new review if the map changed', async ({ page }) => {
  const { dialog, submissions } = await workspace(page, { changed: true });
  await review(page, normal);
  await dialog.getByRole('button', { name: 'Share coverage' }).click();
  await expect(dialog.getByRole('alert')).toContainText('The roadway map changed');
  expect(submissions).toEqual([]);
});
