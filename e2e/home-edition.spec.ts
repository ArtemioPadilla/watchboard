import { test, expect } from '@playwright/test';
import { waitForCommandCenter } from './helpers/hydration';

/**
 * The home page opens on the day's edition (plan 1.5) and a picture of the map
 * leads to the map's own page. With no edition on disk it opens on the busiest
 * topics, so nothing here depends on today's file.
 */
test('the stories are in the HTML, and none of the data of the map', async ({ request }) => {
  const html = await (await request.get('./es/')).text();
  const edition = html.indexOf('data-testid="home-edition"');
  expect(edition).toBeGreaterThan(0);
  expect(html.slice(edition).match(/data-testid="home-story"/g)?.length).toBeGreaterThanOrEqual(3);
  expect(html.match(/<h1/g)).toHaveLength(1);
  expect(html).not.toMatch(/component-url="[^"]*CommandCenter/);
});

for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test.describe(`${vp.width} px`, () => {
    test.use({ viewport: vp, isMobile: vp.width < 768, hasTouch: vp.width < 768 });

    test('opens on a headline, and the picture of the map leads to it', async ({ page }) => {
      const alerts = page.waitForResponse((r) => r.url().endsWith('/_hourly/alerts.json'), { timeout: 15_000 }).catch(() => null);
      await page.goto('./es/', { waitUntil: 'load' });
      await alerts;
      const breaking = page.getByTestId('breaking-now');
      const editionHeading = page.getByTestId('home-story').first().getByRole('heading');
      // Última hora sits above the edition when the alerts have a recent row.
      // On a phone that block can fill the first screen; the edition headline is then one scroll down.
      if (await breaking.isVisible()) await expect(breaking.getByRole('heading')).toBeInViewport({ ratio: 0.9 });
      else await expect(editionHeading).toBeInViewport({ ratio: 0.9 });
      await editionHeading.scrollIntoViewIfNeeded();
      await expect(editionHeading).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 0));
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      const picture = page.getByTestId('home-to-map');
      await picture.scrollIntoViewIfNeeded();
      await expect.poll(() => picture.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
      await picture.click();
      await page.waitForURL(/\/es\/mapa\/$/);
      await expect(page.locator('.sh [data-menu="map"]')).toHaveAttribute('aria-current', 'page');
      // One screen: there is nothing to scroll under the menu.
      expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(1);
    });
  });
}

test.describe('the map', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('is one press away in the menu of any page', async ({ page }) => {
    await page.goto('./topics/');
    await page.locator('.sh [data-menu="map"]').click();
    await page.waitForURL(/\/map\/$/);
    await waitForCommandCenter(page);
    await expect(page.locator('.cc-search-input')).toBeInViewport();
  });

  for (const [from, to] of [['./?tracker=iran-conflict', /\/map\/\?tracker=iran-conflict/], ['./es/#map', /\/es\/mapa\/$/], ['./#geo', /\/map\/#geo$/]] as const) {
    test(`an address of when it was on the home page still opens it: ${from}`, async ({ page }) => {
      await page.goto(from, { waitUntil: 'load' });
      await page.waitForURL(to);
      await waitForCommandCenter(page);
      await expect(page.locator('.cc-search-input')).toBeInViewport();
    });
  }
});
