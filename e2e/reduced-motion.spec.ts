import { test, expect, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { TOUR_DONE, waitForCommandCenter } from './helpers/hydration';

/**
 * A11Y-03: `prefers-reduced-motion` and the visible pause button.
 *
 * Before: with `reducedMotion: 'reduce'` the homepage globe kept rotating,
 * the broadcast still cycled trackers (Ukraine → Hormuz in ~12 s), the
 * ticker was still scrolled by JS and the mobile stories still advanced —
 * only CSS animations were neutralised. There was no visible control to
 * pause any of it (WCAG 2.2.2).
 *
 * The broadcast dwells 8 s per tracker after a 2–2.5 s fly-to, and stories
 * advance every 10 s, so a 14 s window always contains a change when motion
 * is allowed (the control test below proves the measurement can see one).
 */
const WINDOW_MS = 14_000;

async function mockFeeds(page: Page) {
  await page.route('**/_hourly/alerts.json', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 1, generated: new Date().toISOString(), windowHours: 72, entries: [] }) }));
}

interface Frame {
  lowerThird: string;
  tickerScroll: number;
  globeHash: string;
}

async function sample(page: Page): Promise<Frame> {
  const lowerThird = (await page.locator('.broadcast-lower-third .broadcast-lt-name').first().textContent())?.trim() ?? '';
  const tickerScroll = await page.locator('.broadcast-ticker-track').first().evaluate(el => Math.round(el.scrollLeft));
  return { lowerThird, tickerScroll, globeHash: await globeHash(page) };
}

async function globeHash(page: Page): Promise<string> {
  const shot = await page.getByTestId('globe-canvas-wrap').screenshot({ animations: 'disabled' });
  return createHash('sha1').update(shot).digest('hex');
}

/**
 * Wait until two globe frames a second apart are identical. Stopping is not
 * instant: OrbitControls damps the last rotation out, and a fly-to already
 * under way lands — fractions of a second in a browser, several seconds at
 * the few frames per second software GL gives headless Chromium.
 */
async function waitForStillGlobe(page: Page, timeout = 20_000): Promise<void> {
  let previous = await globeHash(page);
  await expect.poll(async () => {
    const current = await globeHash(page);
    const same = current === previous;
    previous = current;
    return same;
  }, { timeout, intervals: [1_000] }).toBe(true);
}

async function openHome(page: Page) {
  await page.goto('./map/', { waitUntil: 'load' });
  await waitForCommandCenter(page);
  await expect(page.getByTestId('globe-canvas-wrap').locator('canvas').first()).toBeVisible({ timeout: 120_000 });
  // First tracker appears after the broadcast's initial delay.
  await expect(page.locator('.broadcast-lower-third .broadcast-lt-name').first()).toBeVisible({ timeout: 30_000 });
  // Let the jump/fly-to and the texture load settle before the first sample.
  await page.waitForTimeout(4_000);
}

test.describe('Reduced motion (desktop homepage)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await mockFeeds(page);
  });

  test('with prefers-reduced-motion nothing moves by itself and the pause button shows it', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openHome(page);

    const toggle = page.getByTestId('tour-toggle');
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('data-paused', 'true');
    await waitForStillGlobe(page);

    const before = await sample(page);
    await page.waitForTimeout(WINDOW_MS);
    const after = await sample(page);
    expect(after.lowerThird).toBe(before.lowerThird);
    expect(after.tickerScroll).toBe(before.tickerScroll);
    expect(after.globeHash, 'the globe rendered different pixels: it rotated or animated').toBe(before.globeHash);
  });

  test('without the preference the broadcast cycles, and the pause button stops it', async ({ page }) => {
    // Two 14 s observation windows plus a full broadcast cycle on CI's software WebGL.
    test.setTimeout(180_000);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await openHome(page);

    // Control: motion allowed, the lower-third moves on. Keep the pointer off
    // the overlay (hovering it pauses the cycle) and allow a full dwell plus
    // fly-to on a slow CI runner: 20 s was enough locally but not in CI.
    await page.mouse.move(700, 450);
    const first = (await sample(page)).lowerThird;
    await expect.poll(async () => (await sample(page)).lowerThird, { timeout: 45_000, intervals: [1_000] }).not.toBe(first);

    // The tour's own button stops the tour; the animations have theirs in the help panel (plan 3.4).
    await page.getByTestId('tour-toggle').click();
    await expect(page.getByTestId('tour-toggle')).toHaveAttribute('data-paused', 'true');
    await page.getByTestId('help-toggle').click();
    const toggle = page.locator('.cc-help').getByTestId('motion-toggle');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'still');
    await page.keyboard.press('Escape');
    // Move the mouse off the overlay: resting on it holds the tour.
    await page.mouse.move(700, 450);
    // A fly-to that was under way when we paused still lands; at CI's software-GL
    // frame rate that takes longer than the reduced-motion case above.
    await waitForStillGlobe(page, 60_000);

    const before = await sample(page);
    await page.waitForTimeout(WINDOW_MS);
    const after = await sample(page);
    expect(after.lowerThird).toBe(before.lowerThird);
    expect(after.globeHash).toBe(before.globeHash);

    // The choice survives a reload.
    await page.reload({ waitUntil: 'load' });
    await waitForCommandCenter(page);
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'still');
    await expect(page.getByTestId('tour-toggle')).toHaveAttribute('data-paused', 'true');
  });
});

test.describe('Reduced motion (mobile stories)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('stories do not auto-advance with prefers-reduced-motion', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await mockFeeds(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('./map/', { waitUntil: 'load' });

    const name = page.locator('.story-carousel .story-name').first();
    await expect(name).toBeVisible({ timeout: 90_000 });
    await expect(page.locator('astro-island:not([ssr]) .story-carousel')).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId('story-toggle')).toHaveAttribute('data-paused', '', { timeout: 30_000 });
    // Hydration re-sorts the stories once (client-side relevance); that is
    // not auto-advance, so sample after it.
    await page.waitForTimeout(2_000);

    const before = await name.textContent();
    await page.waitForTimeout(WINDOW_MS);
    expect(await name.textContent()).toBe(before);
    // Nothing says it is about to move on.
    await expect(page.locator('.story-progress')).toHaveCount(0);
  });
});
