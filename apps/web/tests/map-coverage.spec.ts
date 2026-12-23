import { expect, test, type Page } from '@playwright/test';
import { samplePacket } from '../../api/tests/map-fixture';
import type { RouterOutputs } from '../src/client';

const map = {
  id: '00000000-0000-4000-8000-000000000052',
  name: 'Synthetic coverage history',
  description: '',
  graphId: samplePacket.descriptor.id,
  isCreator: false,
  isWalker: true,
} satisfies RouterOutputs['listMaps'][number];
const { bounds, pieces, requiredChunkCount } = samplePacket.overlay;
const [first, second] = samplePacket.matcher.requiredChunkIds;
const coverage = {
  bounds,
  pieces,
  requiredChunkCount,
  sharedChunkIds: [first, second],
  walks: [
    {
      id: 'synthetic-receipt',
      isOwn: true,
      stoppedAtMs: Date.parse('2026-12-01T10:00:00Z'),
      confirmedChunkIds: [first],
      confirmedLengthM: 42.2,
    },
  ],
} satisfies RouterOutputs['getMapCoverage'];

test('a walker can inspect a walk without changing the shared total', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMap(page);
  const history = page.getByRole('region', { name: 'Contributing walks' });
  await expect(
    history.getByText('Only your uploaded walks are listed.', { exact: false }),
  ).toBeVisible();
  await expect(history.getByText('1 section · 42 m confirmed')).toBeVisible();
  await expect(page.getByLabel('Roadway coverage map').locator('canvas')).toBeVisible();
  const highlight = history.getByRole('button', { name: /^Highlight sections for walk/ });
  await highlight.focus();
  await highlight.press('Space');
  await expect(highlight).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(`2 of ${requiredChunkCount} roadway sections covered`)).toBeVisible();
  await highlight.press('Space');
  await expect(highlight).toHaveAttribute('aria-pressed', 'false');
});

test('history can be retried and aggregate coverage can exist without a visible walk', async ({
  page,
}) => {
  await openMap(page, { creatorOnly: true, failOnce: true });
  await expect(page.getByRole('alert')).toContainText('The request failed.');
  await page.getByRole('button', { name: 'Try again' }).click();
  const history = page.getByRole('region', { name: 'Contributing walks' });
  await expect(
    history.getByText('None of your uploaded walks contributed to this coverage yet.'),
  ).toBeVisible();
  await expect(page.getByText(`2 of ${requiredChunkCount} roadway sections covered`)).toBeVisible();
});

async function openMap(page: Page, { creatorOnly = false, failOnce = false } = {}) {
  let fails = failOnce;
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.route('**/api/trpc/**', (route) => {
    const url = new URL(route.request().url());
    const reply = (data: unknown) => route.fulfill({ json: { result: { data } } });
    switch (url.pathname.split('/').at(-1)) {
      case 'getSession':
        return reply({
          id: 'synthetic',
          name: 'Synthetic tester',
          isAdmin: false,
          csrfToken: 'synthetic-csrf',
        });
      case 'listMaps':
        return reply([{ ...map, isWalker: !creatorOnly, isCreator: creatorOnly }]);
      case 'getMapCoverage':
        expect(JSON.parse(url.searchParams.get('input')!)).toEqual({ id: map.id });
        if (fails) {
          fails = false;
          return route.fulfill({
            status: 503,
            json: { error: { message: 'Unavailable', data: { httpStatus: 503 } } },
          });
        }
        return reply({ ...coverage, walks: creatorOnly ? [] : coverage.walks });
      default:
        return route.fulfill({ status: 404 });
    }
  });
  await page.goto('/app/maps');
  await page.getByRole('button', { name: `Open ${map.name}` }).click();
}
