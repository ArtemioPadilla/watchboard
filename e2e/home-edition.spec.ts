import { test, expect, type Page } from '@playwright/test';
import { waitForCommandCenter } from './helpers/hydration';

/**
 * The home page opens on the day's edition and has the map below (plan 1.5).
 * With no edition on disk it opens on the busiest topics, so nothing here
 * depends on today's file.
 */
const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

test('the stories are in the HTML, before the map', async ({ request }) => {
  const html = await (await request.get('./es/')).text();
  const [edition, map] = [html.indexOf('data-testid="home-edition"'), html.indexOf('id="map"')];
  expect(edition).toBeGreaterThan(0);
  expect(map).toBeGreaterThan(edition);
  expect(html.slice(edition, map).match(/data-testid="home-story"/g)?.length).toBeGreaterThanOrEqual(3);
  expect(html.match(/<h1/g)).toHaveLength(1);
});

for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test.describe(`${vp.width} px`, () => {
    test.use({ viewport: vp, isMobile: vp.width < 768, hasTouch: vp.width < 768 });

    test('opens on a headline and stays there until the reader moves', async ({ page }) => {
      await page.goto('./', { waitUntil: 'load' });
      const headline = page.getByTestId('home-story').first().getByRole('heading');
      await expect(headline).toBeInViewport({ ratio: 0.9 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      // Bring the map near enough to start, and go back up: nothing it does pulls the page down.
      await page.locator('#map').scrollIntoViewIfNeeded();
      await expect(page.locator('astro-island:not([ssr]) .command-center-root')).toBeAttached({ timeout: 90_000 });
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.keyboard.press('j');
      await page.keyboard.press('b');
      await page.waitForTimeout(4_000);
      expect(await scrollY(page)).toBe(0);
    });
  });
}

test.describe('the map', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('is one press away, in the menu and under the stories', async ({ page }) => {
    await page.goto('./', { waitUntil: 'load' });
    await page.getByTestId('home-to-map').click();
    await waitForCommandCenter(page);
    await expect(page.locator('.cc-search-input')).toBeInViewport();
    await page.goto('./topics/');
    await page.locator('.sh [data-menu="map"]').click();
    await waitForCommandCenter(page);
    await expect(page.locator('.cc-search-input')).toBeInViewport();
  });

  test('a shared view of the map opens on the map', async ({ page }) => {
    await page.goto('./?tracker=iran-conflict', { waitUntil: 'load' });
    await waitForCommandCenter(page);
    await expect(page.locator('.cc-search-input')).toBeInViewport();
  });

  // The press lands on whatever is over the middle of the globe: the globe, a
  // pin, or the headline card, which opens under the mouse. All of them count:
  // with the card there, the press did not, and the wheel took the page away
  // from a reader who had just picked its topic (CI, 2026-12-22).
  test('the wheel scrolls the page over the globe until the globe is pressed', async ({ page }) => {
    await page.goto('./#map', { waitUntil: 'load' });
    await page.waitForFunction(() => (window as unknown as { __watchboardGlobe?: unknown }).__watchboardGlobe, null, { timeout: 90_000 });
    const box = (await page.locator('#tour-globe').boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const before = await scrollY(page);
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -200);
    // All of it: the browser still animating this scroll would move the page after the press.
    await expect.poll(() => scrollY(page)).toBe(before - 200);
    await page.evaluate(() => document.getElementById('map')!.scrollIntoView({ behavior: 'instant' }));
    const at = await scrollY(page);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.wheel(0, -200);
    await page.waitForTimeout(500);
    expect(await scrollY(page)).toBe(at);
  });

  test('a press on the headline card counts: the wheel then zooms the globe', async ({ page }) => {
    await page.goto('./#map', { waitUntil: 'load' });
    await page.waitForFunction(() => (window as unknown as { __watchboardGlobe?: unknown }).__watchboardGlobe, null, { timeout: 90_000 });
    const card = page.locator('.broadcast-lower-third.visible');
    await expect(card).toBeVisible({ timeout: 30_000 });
    const box = (await card.locator('.broadcast-lt-name').boundingBox())!;
    const onCard = [box.x + box.width / 2, box.y + box.height / 2] as const;
    await page.mouse.move(...onCard);
    await page.mouse.down();
    await page.mouse.up();
    const at = await scrollY(page);
    const globe = (await page.locator('#tour-globe').boundingBox())!;
    for (const [x, y] of [onCard, [globe.x + globe.width / 2, globe.y + 120]]) {
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, -200);
      await page.waitForTimeout(500);
      expect(await scrollY(page)).toBe(at);
    }
  });
});
