import { test, expect, type Page } from '@playwright/test';

/**
 * Audit F6, telling what happened on the map:
 * - "How it unfolded" replays the window's items in order, one at a time,
 *   moving the window with them, and gives the reader's window back.
 * - "Also in…": the selection card names the other trackers' events of the
 *   selected item's happening, linked to their pages.
 * - "Compare dates": the same map some days earlier, left of a divider the
 *   reader drags or moves with the keyboard; both halves move together.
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
    await page.goto('./ukraine-war/#map');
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
    await page.goto('./ukraine-war/#map');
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

  test('"Compare dates" shows the map days earlier left of a divider', async ({ page }) => {
    await page.goto('./ukraine-war/#map');
    const map = await mapSection(page);
    const start = map.getByTestId('compare-start').locator('visible=true').first();
    await expect(start).toBeVisible({ timeout: 30_000 });
    await start.click();
    await expect(start).toHaveAttribute('aria-pressed', 'true');

    const compare = map.getByTestId('map-compare').locator('visible=true').first();
    await expect(compare).toBeVisible();
    // The earlier map is a second map, clipped at the divider, out of the
    // accessibility tree; its date is a month before the reader's window.
    const before = compare.getByTestId('map-compare-before');
    await expect(before).toHaveAttribute('aria-hidden', 'true');
    await expect(before.locator('.leaflet-container')).toHaveCount(1);
    await expect(compare.getByTestId('map-compare-offset')).toHaveValue('30');
    await expect(compare.getByTestId('map-compare-label-before')).not.toHaveText(
      (await compare.getByTestId('map-compare-label-after').textContent()) ?? '',
    );

    // The divider is a slider: arrows move it by 5 %, and the clip follows.
    const handle = compare.getByTestId('map-compare-handle');
    await expect(handle).toHaveAttribute('aria-valuenow', '50');
    await handle.focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(handle).toHaveAttribute('aria-valuenow', '40');
    await expect(before).toHaveAttribute('style', /inset\(0(px)? 60% 0(px)? 0(px)?\)/);

    // A drag on the main map moves the earlier one with it.
    const panes = () => page.evaluate(() => {
      const root = document.querySelector('#sec-map .map-container.compare-active');
      const main = root?.querySelector(':scope > .leaflet-container .leaflet-map-pane') as HTMLElement | null;
      const early = root?.querySelector('[data-testid="map-compare-before"] .leaflet-map-pane') as HTMLElement | null;
      const xy = (el: HTMLElement | null) => (el?.style.transform.match(/-?[\d.]+/g) ?? []).slice(0, 2).map(Number);
      return { main: xy(main), early: xy(early) };
    });
    const box = (await compare.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.45, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => {
      const { main, early } = await panes();
      return main.length === 2 && main[0] !== 0 && Math.abs(main[0] - early[0]) < 1 && Math.abs(main[1] - early[1]) < 1;
    }).toBe(true);

    await compare.getByTestId('map-compare-offset').selectOption('90');
    await expect(compare.getByTestId('map-compare-offset')).toHaveValue('90');

    await compare.getByTestId('map-compare-end').click();
    await expect(map.getByTestId('map-compare')).toHaveCount(0);
    await expect(start).toHaveAttribute('aria-pressed', 'false');
  });

  test('a replay ends the comparison', async ({ page }) => {
    await page.goto('./ukraine-war/#map');
    const map = await mapSection(page);
    await map.getByTestId('compare-start').locator('visible=true').first().click();
    await expect(map.getByTestId('map-compare').locator('visible=true').first()).toBeVisible();
    await map.getByTestId('replay-start').locator('visible=true').first().click();
    await expect(map.getByTestId('replay-bar').locator('visible=true').first()).toBeVisible();
    await expect(map.getByTestId('map-compare')).toHaveCount(0);
  });
});
