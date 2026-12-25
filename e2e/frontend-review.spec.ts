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
    await page.goto('./map/', { waitUntil: 'domcontentloaded' });
    const card = page.locator('.broadcast-lower-third');
    await expect(card).toHaveCount(1);
    await expect(card.locator('.broadcast-lt-name')).not.toBeEmpty();
    await ctx.close();
  });

  test('hydrating the server-rendered ticker does not pause the broadcast by itself', async ({ page }) => {
    // The ticker centres its active item when it mounts, which once read as
    // the visitor's own scroll and paused the tour on every load.
    await page.addInitScript(TOUR_DONE);
    await page.goto('./map/', { waitUntil: 'load' });
    await waitForCommandCenter(page);
    // Hydration moves neither focus nor the Tab starting point: the first Tab
    // is still the page's skip link, not something the ticker scrolled to.
    await page.keyboard.press('Tab');
    await expect(page.locator('.skip-link')).toBeFocused();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (let i = 0; i < 5; i++) {
      await expect(page.getByTestId('tour-toggle')).toHaveText(/Pause the tour/);
      await page.waitForTimeout(1_000);
    }
  });

  test('the ticker says each topic once', async ({ page }) => {
    await page.goto('./map/', { waitUntil: 'load' });
    // The ticker is filled after hydration.
    await waitForCommandCenter(page);
    await expect(page.locator('.broadcast-ticker-item').first()).toBeVisible();
    // Breaking topics stood at its start and again in their place (Yemen, plan 3.7).
    const texts = await page.locator('.broadcast-ticker-item').allTextContents();
    expect(new Set(texts).size).toBe(texts.length);
    for (const text of texts) expect(text.match(/Breaking/g)?.length ?? 0, text).toBeLessThanOrEqual(2);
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
