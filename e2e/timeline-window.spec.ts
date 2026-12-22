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
    await page.goto('./iran-conflict/#map');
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
    await page.goto('./calderon-presidency/#map');
    const bar = await mapBar(page);
    await expect(bar.locator('.utl-live')).toHaveCount(0);
    await expect(bar.locator('.utl-clocks')).toHaveCount(0);
    await expect(bar.locator('[data-preset="all"]')).toHaveAttribute('aria-pressed', 'true');
    // From the first item (Calderón took office in Dec 2006; the oldest point is earlier).
    await expect(bar.getByTestId('timeline-window-label')).toContainText('2006');

    // A finished story shown whole has no "newest": no ring (plan F4b).
    await expect(page.locator('.leaflet-container:visible path.map-newest-ring')).toHaveCount(0);

    // Play replays everything from the first bar, building up, and loops.
    const label = bar.getByTestId('timeline-window-label');
    const before = await label.textContent();
    await bar.locator('.utl-play').click();
    await expect(bar.locator('.utl-play')).toHaveAttribute('aria-pressed', 'true');
    await expect(label).not.toHaveText(before ?? '', { timeout: 5_000 });
    await bar.locator('.utl-play').click();
    await expect(bar.locator('.utl-play')).toHaveAttribute('aria-pressed', 'false');
  });

  test('a finished story with a long epilogue shows its period, and what came after on its own', async ({ page }) => {
    // world-war-1 ends on 1918-11-11 but files commemorations up to 2026:
    // one range drew the war as a sliver at the left of 112 years.
    await page.goto('./world-war-1/#map');
    const bar = await mapBar(page);
    const spans = bar.getByTestId('timeline-spans');
    await expect(spans.locator('[data-span="period"]')).toHaveText('1914\u20131918');
    await expect(spans.locator('[data-span="period"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(bar.getByTestId('timeline-window-label')).toHaveText(/1914 .* 1918/);
    await expect(bar.locator('.utl-preset')).toHaveCount(3);

    await spans.locator('[data-span="after"]').click();
    await expect(spans.locator('[data-span="after"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(bar.getByTestId('timeline-window-label')).toContainText('2026');
    await expect.poll(() => search(page).get('date')?.slice(0, 4)).toBe('2026');

    // A link to a day after the period opens on that span.
    await page.goto(`./world-war-1/?date=${search(page).get('date')}`);
    const again = await mapBar(page);
    await expect(again.getByTestId('timeline-spans').locator('[data-span="after"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('the newest of a live window wears a ring; a window the map has nothing in says so', async ({ page }) => {
    await page.goto('./iran-conflict/#map');
    const bar = await mapBar(page);
    await expect(bar.locator('.utl-preset')).toHaveCount(3);
    const map = page.locator('.leaflet-container:visible').first();
    const rings = map.locator('path.map-newest-ring');
    // The map's points can lag the events (on 2026-12-21 the newest was from
    // Nov 26): the bar says so and moves the window to the map's latest day.
    const stale = bar.getByTestId('timeline-stale');
    if (await stale.isVisible()) {
      await expect(rings).toHaveCount(0);
      await stale.getByRole('button').click();
      await expect(stale).toHaveCount(0);
      await page.waitForFunction(() => new URLSearchParams(location.search).has('date'));
    }
    await expect.poll(() => rings.count(), { timeout: 30_000 }).toBeGreaterThan(0);
    expect(await rings.count()).toBeLessThanOrEqual(3);

    const marker = map.locator('.leaflet-interactive[tabindex="0"]');
    await marker.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.sel-card:visible')).toBeVisible();
    await expect(rings).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect.poll(() => rings.count()).toBeGreaterThan(0);
  });

  test('the events panel lists the whole window and works from the keyboard', async ({ page }) => {
    await page.goto('./iran-conflict/#map');
    const bar = await mapBar(page);
    await bar.locator('[data-preset="30d"]').click();
    const map = page.locator('.map-container:visible').first();
    const toggle = map.getByTestId('map-events-toggle');
    const count = Number((await toggle.locator('.map-events-toggle-badge').textContent()) ?? '0');
    expect(count).toBeGreaterThan(0);

    await toggle.click();
    const panel = map.getByTestId('events-panel');
    await expect(panel).toBeVisible();
    // Focus moves to the panel's heading; the list holds the window, not one day.
    await expect(panel.getByRole('heading', { level: 2 })).toBeFocused();
    const cards = panel.locator('.map-event-toggle');
    await expect(cards).toHaveCount(Math.min(count, 100));
    if (count > 1) expect(await panel.locator('.map-events-day').count()).toBeGreaterThan(0);

    // A card opens from the keyboard.
    const first = cards.first();
    await first.focus();
    await expect(first).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Enter');
    await expect(first).toHaveAttribute('aria-expanded', 'true');
    await expect(panel.locator('.map-event-detail')).toHaveCount(1);

    // Escape closes the panel and puts focus back on its toggle.
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(map.getByTestId('map-events-toggle')).toBeFocused();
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
