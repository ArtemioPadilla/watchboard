import { test, expect, type Page } from '@playwright/test';

/**
 * Audit F6, telling what happened on the map:
 * - "How it unfolded" replays the window's items in order, one at a time,
 *   moving the window with them, and gives the reader's window back.
 * - "Also in…": the selection card names the other trackers' events of the
 *   selected item's happening, linked to their pages.
 */
const TOUR_DONE = JSON.stringify({ completed: true, completedAt: '2026-01-01T00:00:00.000Z', replayCount: 0 });

test.beforeEach(async ({ page }) => {
  await page.addInitScript((v) => {
    localStorage.setItem('watchboard-tour-desktop-v1', v);
    localStorage.setItem('watchboard-tour-mobile-v1', v);
  }, TOUR_DONE);
});

async function mapSection(page: Page) {
  await expect(page.locator('.leaflet-container:visible').first()).toBeVisible({ timeout: 30_000 });
  const section = page.locator('#sec-map');
  await section.locator('.utl-bar:visible').first().scrollIntoViewIfNeeded();
  return section;
}

test.describe('Story tools (desktop)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('"How it unfolded" steps through the window and gives it back', async ({ page }) => {
    await page.goto('./ukraine-war/');
    const map = await mapSection(page);
    const label = map.getByTestId('timeline-window-label').locator('visible=true').first();
    const before = await label.textContent();

    const start = map.getByTestId('replay-start').locator('visible=true').first();
    await expect(start).toBeVisible({ timeout: 30_000 });
    await start.click();

    const bar = map.getByTestId('replay-bar').locator('visible=true').first();
    await expect(bar).toBeVisible();
    const count = bar.getByTestId('replay-count');
    await expect(count).toHaveText(/^1 of \d+$/);
    // The step is selected, and the window ends on its day.
    await expect(map.locator('.sel-card:visible')).toBeVisible();
    await expect(label).not.toHaveText(before ?? '');

    await bar.getByTestId('replay-toggle').click(); // pause, so the count holds
    await bar.getByTestId('replay-next').click();
    await expect(count).toHaveText(/^2 of \d+$/);

    await bar.getByTestId('replay-close').click();
    await expect(map.getByTestId('replay-bar')).toHaveCount(0);
    await expect(label).toHaveText(before ?? '');
    await expect(map.locator('.sel-card:visible')).toHaveCount(0);
  });

  test('moving the time ends the replay where the reader puts it', async ({ page }) => {
    await page.goto('./ukraine-war/');
    const map = await mapSection(page);
    await map.getByTestId('replay-start').locator('visible=true').first().click();
    await expect(map.getByTestId('replay-bar').locator('visible=true').first()).toBeVisible();

    await map.locator('.utl-preset[data-preset="30d"]:visible').first().click();
    await expect(map.getByTestId('replay-bar')).toHaveCount(0);
    await expect(map.locator('.utl-preset[data-preset="30d"]:visible').first()).toHaveAttribute('aria-pressed', 'true');
  });

  test('the card says where else the selected event is told', async ({ page, request }) => {
    const res = await request.get('./api/data/ukraine-war.json');
    const data = await res.json() as {
      mapPoints: { id: string; date: string }[];
      mapLines: { id: string; date: string }[];
      alsoIn?: Record<string, { entries: { tracker: string; hasPage: boolean }[] }>;
    };
    const items = [
      ...data.mapPoints.map(p => ({ sel: `p.${p.id}`, id: p.id, date: p.date })),
      ...data.mapLines.map(l => ({ sel: `l.${l.id}`, id: l.id, date: l.date })),
    ];
    const pick = items.find(i => data.alsoIn?.[i.id]?.entries.some(e => e.hasPage));
    test.skip(!pick, 'no map item of ukraine-war shares a happening today');
    const entry = data.alsoIn![pick!.id].entries.find(e => e.hasPage)!;

    await page.goto(`./ukraine-war/?sel=${encodeURIComponent(pick!.sel)}&from=${pick!.date}&date=${pick!.date}`);
    const map = await mapSection(page);
    const also = map.getByTestId('selection-also-in').locator('visible=true').first();
    await expect(also).toBeVisible({ timeout: 30_000 });
    await expect(also.getByRole('heading')).toHaveText(/also in/i);
    const link = also.locator(`a[href*="/${entry.tracker}/events/"]`).first();
    await expect(link).toBeVisible();
    // The link is an event page the build made.
    const href = await link.getAttribute('href');
    expect((await request.get(href!)).status()).toBe(200);
  });
});
