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

test('on a phone the full screen is as wide as the phone, and "More" cuts nothing', async ({ browser }) => {
  const page = await (await browser.newContext({ ...PIXEL_7 })).newPage();
  await openMap(page);
  await page.locator('.topic-map-expand').click();
  await page.locator('.topic-map-tools button').nth(1).click();
  const width = page.viewportSize()!.width;
  const box = (await page.locator('.topic-map.is-full').boundingBox())!;
  expect([Math.round(box.x), Math.round(box.width)]).toEqual([0, width]);
  for (const part of ['.topic-map-expand', '.utl-current-date', '.utl-event-badge', '.utl-play', '.topic-map .map-events-toggle']) {
    const b = (await page.locator(part).first().boundingBox())!;
    expect(b.x, part).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width, part).toBeLessThanOrEqual(width);
  }
  await page.context().close();
});

test.describe('a page at 200 % on a laptop', () => {
  test.use({ viewport: { width: 683, height: 500 } });

  test('has the zoom buttons, the chip in a corner and one button of layers', async ({ page }) => {
    await openMap(page);
    await page.locator('.topic-map-expand').click();
    await expect(page.locator('.topic-map .leaflet-control-zoom-in')).toBeVisible();
    const chip = (await page.getByTestId('map-offmap-chip').first().boundingBox())!;
    expect(chip.x).toBeLessThan(20);
    await page.locator('.topic-map-tools button').first().click();
    await expect(page.locator('.topic-map .map-layers-toggle')).toHaveCount(0);
    await expect(page.locator('.topic-map .map-layers-panel')).toHaveCount(1);
    // A sheet over the whole map: beside it, three categories showed at a time.
    const sheet = (await page.locator('.topic-map .map-controls-overlay').boundingBox())!;
    const whole = (await page.locator('.topic-map .map-container').boundingBox())!;
    expect(sheet.height).toBeGreaterThan(whole.height - 3);
    const close = page.locator('.topic-map .map-layers-close');
    await expect(close).toBeFocused();
    expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await close.click();
    await expect(page.locator('.topic-map .map-controls-overlay')).toBeHidden();
    // No page to scroll behind it: the wheel zooms at once.
    await expect(page).not.toHaveURL(/zoom=/);
    await page.mouse.move(400, 250);
    await page.mouse.wheel(0, -300);
    await expect(page).toHaveURL(/zoom=/);
  });
});

test.describe('on a laptop', () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test('a filter turned off travels in the address', async ({ page }) => {
    await openMap(page);
    await page.locator('.map-filter[data-cat="strike"]').click();
    await expect(page).toHaveURL(/[?&]hide=strike(&|#|$)/);
    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('.map-filter[data-cat="strike"]')).toHaveAttribute('aria-pressed', 'false', { timeout: 60_000 });
    await expect(page.locator('.map-filter[data-cat="ua-strike"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('the card keeps its buttons in sight and its text whole', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./sudan-conflict/?sel=p.dilling-south-kordofan#sec-map', { waitUntil: 'load' });
    const card = page.locator('.topic-map .sel-card');
    await expect(card).toBeVisible({ timeout: 60_000 });
    const box = (await card.boundingBox())!;
    for (const b of await card.locator('.sel-card-actions .wb-pill').all()) {
      const r = (await b.boundingBox())!;
      expect(r.y + r.height).toBeLessThanOrEqual(box.y + box.height);
    }
    expect(await card.locator('.sel-card-body').evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  });

  test('a link with an item of a category that is off shows the item, alone too, and its source', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./sudan-conflict/?sel=p.port-sudan&hide=saf-control&from=2023-04-11#sec-map', { waitUntil: 'load' });
    await expect(page.locator('.topic-map .sel-card')).toBeVisible({ timeout: 60_000 });
    await page.locator('.topic-map .sel-card-actions [aria-pressed]').click();
    await expect(page.getByTestId('map-empty')).toHaveCount(0);
    await expect(page).toHaveURL(/sel=p\.port-sudan/);
    // And the 3D page opens on it.
    const link = page.locator('a.topic-globe-link');
    await link.dispatchEvent('pointerdown');
    await expect(link).toHaveAttribute('href', /\/globe\/\?.*sel=p\.port-sudan/);
  });

  test('the window drags by its middle, keeping its length', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./hormuz-food-security-crisis/?from=2026-10-07&date=2026-11-27#sec-map', { waitUntil: 'load' });
    const win = page.locator('.topic-map .utl-hist-window');
    await expect(win).toBeVisible({ timeout: 60_000 });
    const from = (await win.boundingBox())!;
    const [x, y] = [from.x + from.width / 2, from.y + 4];
    await page.mouse.move(x, y);
    await page.mouse.down();
    expect((await win.boundingBox())!.x).toBeCloseTo(from.x, 0);
    await page.mouse.move(x - 100, y, { steps: 5 });
    await page.mouse.up();
    const to = (await win.boundingBox())!;
    expect(from.x - to.x).toBeGreaterThan(90);
    expect(from.x - to.x).toBeLessThan(110);
    expect(to.width).toBeCloseTo(from.width, 0);
  });

  test('full screen and back keeps the country in the middle', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./colombia/?lat=4.6&lon=-74.1&zoom=5#sec-map', { waitUntil: 'load' });
    await expect(page.locator('.topic-map .leaflet-interactive').first()).toBeVisible({ timeout: 60_000 });
    const lat = () => Number(new URL(page.url()).searchParams.get('lat'));
    const button = page.locator('.topic-map-expand');
    for (let i = 0; i < 2; i++) {
      await button.click();
      await page.waitForTimeout(1200);
      expect(Math.abs(lat() - 4.6)).toBeLessThan(0.5);
    }
    // The credit is words, not a flag.
    await expect(page.locator('.topic-map .leaflet-control-attribution')).toContainText('Leaflet');
    await expect(page.locator('.topic-map .leaflet-control-attribution svg')).toHaveCount(0);
  });

  test('back from a story, a page thrown away opens where it was read', async ({ page }) => {
    await openMap(page);
    await expect(page).toHaveURL(/#map$/);
    await page.mouse.move(5, 400);
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await expect(page).not.toHaveURL(/#/);
  });
});

test('closing the card puts the map back where it was before it moved aside', async ({ browser }) => {
  const page = await (await browser.newContext({ ...PIXEL_7, viewport: { width: 360, height: 640 } })).newPage();
  await page.addInitScript(TOUR_DONE);
  await page.goto('./sudan-conflict/?lat=13&lon=30&zoom=4#sec-map', { waitUntil: 'load' });
  await expect(page.locator('.topic-map .map-cluster-icon').first()).toBeVisible({ timeout: 60_000 });
  const before = await pane(page);
  // The southernmost group: the card opens over it.
  const at = await page.locator('.topic-map .map-cluster-icon').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top).reduce((best, y, i, all) => (y > all[best] ? i : best), 0));
  await page.locator('.topic-map .map-cluster-icon').nth(at).dispatchEvent('click');
  await expect(page.locator('.topic-map .sel-card')).toBeVisible();
  await expect.poll(() => pane(page)).not.toBe(before);
  await page.waitForTimeout(600);
  await page.locator('.topic-map .sel-card-close').click();
  await expect.poll(() => pane(page)).toBe(before);
  await expect(page).not.toHaveURL(/lat=-/);
  await page.context().close();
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
