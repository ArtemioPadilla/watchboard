import { test, expect } from '@playwright/test';

/**
 * Search filters (ontology ON-12). The Pagefind index only exists in the
 * built site (postbuild), so this runs in the `playwright-dist` job with
 * E2E_TARGET=dist; the dev server serves the fallback filter instead, which
 * e2e/search-fallback.spec.ts covers.
 *
 * The filters come from the hidden blocks SearchFacets.astro writes into
 * event pages, dashboards and entity pages; this applies one and checks that
 * every result then belongs to that tracker.
 */
const ON_DIST = process.env.E2E_TARGET === 'dist';

test.describe('search filters', () => {
  test.skip(!ON_DIST, 'needs the Pagefind index of the built site (E2E_TARGET=dist)');

  test('offers the five filters, narrows to one topic and finds them again on coming back', async ({ page }) => {
    await page.goto('./search/?q=Iran');
    const links = page.locator('.sr-hits h2 a');
    await expect(links.first()).toBeVisible({ timeout: 30_000 });
    // The topic itself first, then the pages that say it.
    await expect(links.first()).toHaveAttribute('href', /\/(iran|iran-conflict)\//);
    await page.locator('[data-search-filters] summary').click();
    for (const name of ['Topic', 'Event type', 'Key actor', 'Tracker', 'Period']) await expect(page.getByLabel(name, { exact: true })).toBeVisible();
    await page.getByLabel('Tracker', { exact: true }).selectOption('Iran Conflict');

    // The topic's own pages, and entity pages that list it among the
    // trackers naming them most (SearchFacets on EntityPage); nothing else.
    const hrefs = () => links.evaluateAll((els) => els.map((el) => el.getAttribute('href') ?? ''));
    await expect.poll(async () => { const h = await hrefs(); return h.length > 0 && h.every((x) => /\/(iran-conflict|entity)\//.test(x)); }, { timeout: 30_000 }).toBe(true);
    await expect(page).toHaveURL(/tracker=Iran\+Conflict/);

    await links.first().click();
    await page.waitForLoadState();
    await page.goBack();
    await expect(page.getByLabel('Tracker', { exact: true })).toHaveValue('Iran Conflict');
    await expect(links.first()).toBeVisible({ timeout: 30_000 });
  });

  test('a word that is nowhere has no results, typed or linked, and none is a label of the page', async ({ page }) => {
    await page.goto('./search/');
    await page.locator('#sr-q').pressSequentially('flibbertigibbet');
    await expect(page.locator('[data-search-count]')).toHaveText('Nothing on the site says “flibbertigibbet”.', { timeout: 30_000 });
    await page.goto('./search/?q=Iran');
    await expect(page.locator('.sr-hits li').nth(3)).toBeVisible({ timeout: 30_000 });
    expect((await page.locator('.sr-hits h2').allTextContents()).filter((t) => /^(How we know|Follow |Latest in |More about|Key actors)/.test(t))).toEqual([]);
  });
});
