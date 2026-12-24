import { test, expect, type Page } from '@playwright/test';
import { TOUR_DONE, waitForCommandCenter } from './helpers/hydration';

/**
 * Plan 4.2: one list of what a reader likes. Choosing an area — on the map or
 * on /topics/ — follows its topics, and every page knows. Until 2026-12-25
 * the map kept "interests" of its own that no other page read.
 */
const follows = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('watchboard-follows') ?? '[]') as string[]);

test('an area chosen on the map opens its list, the home page and the page of topics', async ({ page }) => {
  await page.addInitScript(TOUR_DONE);
  await page.goto('./map/');
  await waitForCommandCenter(page);
  await page.getByTestId('areas-toggle').click();
  const space = page.locator('#cc-areas [data-area="domain:space"]');
  await space.click();
  await expect(space).toHaveAttribute('aria-pressed', 'true');
  const chosen = await follows(page);
  expect(chosen).toContain('spacex-history');
  const first = await page.locator('.cc-sidebar [data-tracker-slug]').evaluateAll((els, n) => els.slice(0, n).map((e) => (e as HTMLElement).dataset.trackerSlug), chosen.length);
  expect([...first].sort()).toEqual([...chosen].sort());

  await page.goto('./topics/');
  await expect(page.locator('[data-area="domain:space"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-followed] li')).toHaveCount(chosen.length);
  await page.goto('./');
  await expect(page.locator('[data-followed] li')).toHaveCount(chosen.length);

  await page.goto('./topics/');
  await page.getByTestId('follow-areas').locator('summary').click();
  await page.locator('[data-area="domain:space"]').click();
  expect(await follows(page)).toEqual([]);
  await expect(page.locator('[data-followed]')).toBeHidden();
});

test('the interests saved before become followed topics, once', async ({ page }) => {
  await page.addInitScript(TOUR_DONE);
  await page.goto('./topics/');
  await page.evaluate(() => localStorage.setItem('watchboard:interests-v1', JSON.stringify({ domains: ['space'], regions: [] })));
  await page.goto('./');
  await expect(page.locator('[data-followed] li').first()).toBeVisible();
  expect(await follows(page)).toContain('spacex-history');
  expect(await page.evaluate(() => localStorage.getItem('watchboard:interests-v1'))).toBeNull();
});
