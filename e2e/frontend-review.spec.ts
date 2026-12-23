import { test, expect } from '@playwright/test';
import { TOUR_DONE, waitForCommandCenter } from './helpers/hydration';

/**
 * Review 2026-12, frontend items F-06, F-07 and F-10, checked in a browser.
 * The unit tests next to each component pin the logic; this spec checks the
 * pages the reader actually gets.
 */

test.describe('home: server-rendered lower-third and ticker (F-07, F-10)', () => {
  test('the first lower-third is in the HTML, visible before any script runs', async ({ browser }) => {
    // No JavaScript at all: whatever is visible here is painted with the HTML,
    // which is what moves the LCP from ~5 s to first paint.
    const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto('./#map', { waitUntil: 'domcontentloaded' });
    const card = page.locator('.broadcast-lower-third.visible');
    await expect(card).toHaveCount(1);
    await expect(card.locator('.broadcast-lt-name')).not.toBeEmpty();
    await ctx.close();
  });

  test('hydrating the server-rendered ticker does not pause the broadcast by itself', async ({ page }) => {
    // The ticker centres its active item when it mounts. Its scroll handler
    // treats a scroll as the visitor's and pauses + dims the page, so before
    // the guard every load showed "Resuming in 15s" over the globe controls
    // (since audit F1 a pause shows the "Resume tour" button instead).
    await page.addInitScript(TOUR_DONE);
    await page.goto('./#map', { waitUntil: 'load' });
    await waitForCommandCenter(page);
    // Hydration moves neither focus nor the Tab starting point: opened at
    // #map, the first Tab is the first control of the map's bar, not one the
    // ticker scrolled to (a11y-tour checks the skip link from the top).
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="map-bar"]'))).toBe(true);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let i = 0; i < 5; i++) {
      await expect(page.locator('.broadcast-resume-btn')).toHaveCount(0);
      await expect(page.locator('.broadcast-dim-overlay')).toHaveCount(0);
      await page.waitForTimeout(1_000);
    }
  });

  test('the ticker never reads "BREAKING BREAKING"', async ({ page }) => {
    await page.goto('./#map', { waitUntil: 'load' });
    // The ticker is filled after hydration.
    await waitForCommandCenter(page);
    const label = page.locator('.broadcast-ticker-label');
    await expect(label).toHaveText('Watchboard');
    // Each breaking item carries the tag once; trending items carry none.
    const items = page.locator('.broadcast-ticker-item:has(.broadcast-ticker-breaking-tag)');
    const n = await items.count();
    for (let i = 0; i < n; i++) {
      await expect(items.nth(i).locator('.broadcast-ticker-breaking-tag')).toHaveCount(1);
      await expect(items.nth(i)).toHaveClass(/\bbreaking\b/);
    }
  });
});

test('a topic page has one "What changed" heading (F-10)', async ({ page }) => {
  await page.goto('./iran-conflict/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('h2', { hasText: /^What changed$/ })).toHaveCount(1);
});

test('/metrics/ run log is paginated (F-10)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./metrics/', { waitUntil: 'networkidle' });
  const log = page.locator('[data-testid="run-log"]');
  await expect(log).toBeVisible({ timeout: 45_000 });
  const rows = await log.locator('[data-run-entry]').count();
  expect(rows).toBeGreaterThan(0);
  expect(rows).toBeLessThanOrEqual(25);
  const pager = page.locator('[data-testid="run-log-pager"]');
  if (await pager.count()) {
    const first = await log.locator('[data-run-entry]').first().getAttribute('data-run-entry');
    await pager.getByRole('button', { name: /Older/ }).click();
    await expect(log.locator('[data-run-entry]').first()).not.toHaveAttribute('data-run-entry', first ?? '');
  }
  // The run log was 79,400 px with every run listed. Measure the log itself:
  // the page also holds other panels (website traffic since #649) whose
  // height is not what this test is about.
  const logHeight = await log.evaluate((el) => el.getBoundingClientRect().height);
  expect(logHeight).toBeLessThan(12_000);
});

test('tracker globe never calls celestrak.org and loads the borders file (F-06)', async ({ page }) => {
  const celestrak: string[] = [];
  const tle: string[] = [];
  let bordersStatus = 0;
  page.on('request', (r) => {
    const u = r.url();
    if (/celestrak\.org/.test(u)) celestrak.push(u);
    if (/\/_tle\/[a-z]+\.tle$/.test(u)) tle.push(u);
  });
  page.on('response', (r) => { if (r.url().endsWith('/geo/countries-110m.json')) bordersStatus = r.status(); });
  await page.goto('./iran-conflict/globe/');
  await expect(page.locator('.globe-toolbar')).toBeVisible({ timeout: 45_000 });
  await expect.poll(() => bordersStatus, { timeout: 45_000 }).toBe(200);
  // Satellites wait to be asked for (mapas 5/6) and a layer that is off fetches
  // nothing. Turned on, the six groups come from the same-origin snapshot (a
  // 404 in a dev server without one is fine — it is our origin).
  expect(tle).toEqual([]);
  await page.locator('.globe-toolbar-icon[title="Layers"]').click();
  await page.locator('[data-layer="satellites"], .map-layer-item').filter({ hasText: 'Satellites' }).first().click();
  await expect.poll(() => tle.length, { timeout: 45_000 }).toBeGreaterThanOrEqual(6);
  expect(celestrak).toEqual([]);
});
