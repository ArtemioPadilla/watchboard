import { test, expect, type Page } from '@playwright/test';

/**
 * Plan F4: one time model on the 2D map and the globe (time-window.ts).
 * The timeline shows a window, drawn over a histogram of events per day;
 * presets pick 7 days, 30 days or everything; LIVE and the wall clock exist
 * only on trackers followed day by day; and the date reaches the URL only
 * once the reader has moved the time.
 */
const TOUR_DONE = JSON.stringify({ completed: true, completedAt: '2026-01-01T00:00:00.000Z', replayCount: 0 });

test.beforeEach(async ({ page }) => {
  await page.addInitScript((v) => {
    localStorage.setItem('watchboard-tour-desktop-v1', v);
    localStorage.setItem('watchboard-tour-mobile-v1', v);
  }, TOUR_DONE);
});

const search = (page: Page) => new URLSearchParams(new URL(page.url()).search);

/** The visible map's timeline (the page mounts the map twice; CSS hides one). */
async function mapBar(page: Page) {
  const map = page.locator('.leaflet-container:visible').first();
  await expect(map).toBeVisible({ timeout: 30_000 });
  const bar = page.locator('#sec-map .utl-bar:visible').first();
  await bar.scrollIntoViewIfNeeded();
  await expect(bar).toBeVisible();
  return bar;
}

test.describe('Timeline window (desktop)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a live tracker opens on today with a histogram, presets and LIVE', async ({ page }) => {
    await page.goto('./iran-conflict/');
    const bar = await mapBar(page);

    await expect(bar.getByTestId('timeline-histogram').locator('rect').first()).toBeAttached();
    await expect(bar.locator('.utl-preset')).toHaveCount(3);
    await expect(bar.locator('.utl-preset[aria-pressed="true"]')).toHaveCount(1);
    const live = bar.locator('.utl-live');
    await expect(live).toBeVisible();
    await expect(live).toHaveAttribute('aria-pressed', 'true');
    await expect(bar.locator('.utl-clocks')).toBeVisible();
    // The old zoom row and "day only / all days" toggle are gone.
    await expect(bar.locator('.utl-zoom-controls, .utl-persist')).toHaveCount(0);

    // Opening the page writes no date: a shared link opens on the day it is read.
    await page.waitForTimeout(1_000);
    expect(search(page).has('date')).toBe(false);
    expect(search(page).has('from')).toBe(false);

    // A preset keeps the end (today) and writes only where the window starts.
    await bar.locator('[data-preset="30d"]').click();
    await expect(bar.locator('[data-preset="30d"]')).toHaveAttribute('aria-pressed', 'true');
    await page.waitForFunction(() => new URLSearchParams(location.search).has('from'));
    expect(search(page).has('date')).toBe(false);

    // Moving the end into the past puts the date in the link and leaves LIVE.
    const end = bar.locator('.utl-window-end');
    await end.focus();
    for (let i = 0; i < 3; i++) await end.press('ArrowLeft');
    await page.waitForFunction(() => new URLSearchParams(location.search).has('date'));
    await expect(live).toHaveAttribute('aria-pressed', 'false');

    // LIVE brings the same window back to today, and the date out of the link.
    await live.click();
    await expect(live).toHaveAttribute('aria-pressed', 'true');
    await page.waitForFunction(() => !new URLSearchParams(location.search).has('date'));
  });

  test('a historical tracker has no LIVE and no wall clock, and opens on everything', async ({ page }) => {
    await page.goto('./calderon-presidency/');
    const bar = await mapBar(page);
    await expect(bar.locator('.utl-live')).toHaveCount(0);
    await expect(bar.locator('.utl-clocks')).toHaveCount(0);
    await expect(bar.locator('[data-preset="all"]')).toHaveAttribute('aria-pressed', 'true');
    // From the first item (Calderón took office in Dec 2006; the oldest point is earlier).
    await expect(bar.getByTestId('timeline-window-label')).toContainText('2006');

    // Play replays everything from the first bar, building up, and loops.
    const label = bar.getByTestId('timeline-window-label');
    const before = await label.textContent();
    await bar.locator('.utl-play').click();
    await expect(bar.locator('.utl-play')).toHaveAttribute('aria-pressed', 'true');
    await expect(label).not.toHaveText(before ?? '', { timeout: 5_000 });
    await bar.locator('.utl-play').click();
    await expect(bar.locator('.utl-play')).toHaveAttribute('aria-pressed', 'false');
  });

  test('the globe uses the same window and offers no "day only" toggle', async ({ page }) => {
    await page.goto('./iran-conflict/globe/');
    await expect(page.locator('.globe-toolbar')).toBeVisible({ timeout: 45_000 });
    const bar = page.locator('.globe-slot--bottom .utl-bar');
    await expect(bar).toBeVisible();
    await expect(bar.locator('.utl-preset')).toHaveCount(3);
    await expect(bar.locator('.utl-preset[aria-pressed="true"]')).toHaveCount(1);
    await expect(bar.getByTestId('timeline-histogram')).toBeVisible();
    await expect(page.locator('.globe-persist-toggle')).toHaveCount(0);
    // The globe's own row: the hour of the day.
    await expect(bar.locator('.utl-intraday')).toBeVisible();
  });
});
