/**
 * The daily edition in a browser (plan 1.3): the menu leads to it, the two
 * languages link each other, and the notifications panel, which used to put
 * its list of topics in every page, asks for it only when it opens.
 */
import { expect, test } from '@playwright/test';

test('the two languages of the edition link each other', async ({ page }) => {
  await page.goto('./today/');
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('.sh-nav a[aria-current="page"]')).toHaveText('Today');
  await page.locator('.lang-switch a[hreflang="es"]').click();
  await expect(page).toHaveURL(/\/es\/hoy\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.locator('.sh-nav a[aria-current="page"]')).toHaveText('Hoy');
});

test('the notifications panel asks for its topics when it opens, not before', async ({ page }) => {
  // Headless Chromium answers 'denied' whatever the context grants.
  await page.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'default' }));
  let asked = 0;
  page.on('request', (r) => { if (r.url().includes('push-trackers.json')) asked += 1; });
  await page.goto('./today/');
  const bell = page.locator('.push-bell-btn');
  await expect(bell).toBeVisible();
  expect(asked).toBe(0);
  await bell.click();
  await expect(page.locator('.push-tracker-chip').first()).toBeVisible();
  expect(asked).toBe(1);
  expect(await page.locator('.push-tracker-chip').count()).toBeGreaterThan(50);
});
