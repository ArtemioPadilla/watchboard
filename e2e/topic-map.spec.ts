import { test, expect, devices, type Page } from '@playwright/test';
import { TOUR_DONE } from './helpers/hydration';

/**
 * The map inside a topic's page (plan 2.1). On a phone it used to have a tab of
 * its own; now the page scrolls past it, so the map must not keep the reader:
 * one finger scrolls the page, two move the map, and full screen hands one
 * finger to the map.
 */
const { defaultBrowserType: _browser, ...PIXEL_7 } = devices['Pixel 7'];

async function openMap(page: Page) {
  await page.addInitScript(TOUR_DONE);
  await page.goto('./ukraine-war/#map', { waitUntil: 'load' });
  await expect(page.locator('.topic-map .leaflet-interactive').first()).toBeVisible({ timeout: 60_000 });
}
/** Where the map is looking: the transform of its pane plus the URL it writes. */
const pane = (page: Page) => page.locator('.topic-map .leaflet-map-pane').first().evaluate((el) => (el as HTMLElement).style.transform);

/** One finger up the middle of the map. (CDP's own scroll gesture moves nothing in headless Chromium.) */
async function swipe(page: Page, dy: number) {
  const box = (await page.locator('.topic-map .leaflet-container').first().boundingBox())!;
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height * 0.45);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (dy * i) / 10 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test.describe('on a phone', () => {
  test.use(PIXEL_7);

  test('one finger scrolls the page past the map; in full screen it moves the map', async ({ page }) => {
    await openMap(page);
    const at = await page.evaluate(() => scrollY);
    const before = await pane(page);
    await swipe(page, -220);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(at + 120);
    expect(await pane(page)).toBe(before);

    await page.evaluate(() => document.getElementById('sec-map')!.scrollIntoView({ behavior: 'instant' }));
    await page.locator('.topic-map-expand').click();
    await expect(page.locator('.topic-map.is-full')).toBeVisible();
    await page.waitForTimeout(600);
    const inFull = await pane(page);
    await swipe(page, -220);
    await expect.poll(() => pane(page)).not.toBe(inFull);
  });

  test('the bar of the topic passes over the map\'s buttons', async ({ page }) => {
    await openMap(page);
    const over = await page.evaluate(() => {
      const button = document.querySelector('.topic-map-expand')!;
      scrollBy({ top: button.getBoundingClientRect().top - 4, behavior: 'instant' });
      const r = button.getBoundingClientRect();
      return Boolean(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.topic-bar'));
    });
    expect(over).toBe(true);
  });

  test('the filters open from a button and leave the map in sight', async ({ page }) => {
    await openMap(page);
    const filters = page.locator('.topic-map .map-controls-overlay');
    await expect(filters).toBeHidden();
    const button = page.locator('.topic-map-tools button').first();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(filters).toBeVisible();
  });
});

test('full screen covers the page, keeps the focus inside and gives it back with Esc', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openMap(page);
  const button = page.locator('.topic-map-expand');
  await button.click();
  const map = page.locator('.topic-map.is-full');
  await expect(map).toHaveAttribute('role', 'dialog');
  const box = (await map.boundingBox())!;
  expect([Math.round(box.width), Math.round(box.height)]).toEqual([1280, 800]);
  // The page behind cannot be reached.
  expect(await page.evaluate(() => !!document.querySelector('.topic-bar')!.closest('[inert]') && !document.querySelector('.topic-map')!.closest('[inert]'))).toBe(true);
  // Esc closes what is open over the map before it closes the map.
  await page.getByTestId('map-events-toggle').click();
  await expect(page.getByTestId('events-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('events-panel')).toHaveCount(0);
  await expect(map).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.topic-map.is-full')).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(await page.evaluate(() => document.querySelectorAll('[inert]').length)).toBe(0);
});
