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

  test('offers the five filters and narrows results to one tracker', async ({ page }) => {
    await page.goto('./search/');
    const input = page.locator('.pagefind-ui__search-input');
    await expect(input).toBeVisible({ timeout: 30_000 });

    // Pagefind shows the filter panel once a query is typed.
    await input.fill('Iran');
    const links = page.locator('.pagefind-ui__result-link');
    await expect(links.first()).toBeVisible({ timeout: 30_000 });

    const names = page.locator('.pagefind-ui__filter-name');
    await expect(names.first()).toBeVisible({ timeout: 30_000 });
    const shown = (await names.allTextContents()).map((s) => s.trim());
    for (const name of ['Topic', 'Event type', 'Key actor', 'Tracker', 'Period']) {
      expect(shown, `filter "${name}" in ${shown.join(', ')}`).toContain(name);
    }

    const tracker = page.locator('.pagefind-ui__filter-block', { has: page.locator('.pagefind-ui__filter-name', { hasText: /^Tracker$/ }) });
    await tracker.locator('.pagefind-ui__filter-name').click();
    await tracker.locator('input.pagefind-ui__filter-checkbox[value="Iran Conflict"]').check();

    // The tracker's own pages, and entity pages that list it among the
    // trackers naming them most (SearchFacets on EntityPage); nothing else.
    await expect
      .poll(async () => {
        const hrefs = await links.evaluateAll((els) => els.map((el) => el.getAttribute('href') ?? ''));
        return hrefs.length > 0 && hrefs.every((h) => /\/(iran-conflict|entity)\//.test(h));
      }, { timeout: 30_000 })
      .toBe(true);
    expect(await links.evaluateAll((els) => els.some((el) => (el.getAttribute('href') ?? '').includes('/iran-conflict/')))).toBe(true);
  });
});
