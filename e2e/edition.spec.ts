/**
 * The daily edition and the site menu in a browser (plan 1.3, 1.4): the menu leads to it, the two
 * languages link each other, and the notifications panel, which used to put
 * its list of topics in every page, asks for it only when it opens.
 */
import { expect, test } from '@playwright/test';

test('the two languages of the edition link each other', async ({ page }) => {
  await page.goto('./today/');
  await expect(page.locator('main h1')).toHaveCount(1);
  await expect(page.locator('.sh-nav a[aria-current="page"]')).toHaveText('Today');
  await page.locator('.lang-switch a[hreflang="es"]').click();
  await expect(page).toHaveURL(/\/es\/hoy\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.locator('.sh-nav a[aria-current="page"]')).toHaveText('Hoy');
});

test('the menu leads from a topic to every topic, and the list filters as you type', async ({ page }) => {
  await page.goto('./es/chernobyl-disaster/');
  await page.locator('.sh-nav a[data-menu="topics"]').click();
  await expect(page).toHaveURL(/\/es\/temas\/$/);
  const shown = page.locator('[data-topic]:visible');
  await expect.poll(() => shown.count()).toBeGreaterThan(50);
  await page.getByLabel('Filtrar por nombre').fill('chernobil');
  await expect(shown.first()).toBeVisible();
  expect(await shown.count()).toBeLessThan(6);
  await expect(page.locator('a[href="/es/chernobyl-disaster/"]')).toBeVisible();
  await expect(page.locator('[data-topic-count]')).toHaveText(/^\d+ temas?$/);
});

test('the notifications panel asks for its topics when it opens, not before', async ({ page }) => {
  // Headless Chromium answers 'denied' whatever the context grants.
  await page.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'default' }));
  let asked = 0;
  page.on('request', (r) => { if (r.url().includes('push-trackers.json')) asked += 1; });
  await page.goto('./today/');
  // The button is drawn before its island is ready to answer.
  const bell = page.locator('astro-island:not([ssr]) .push-bell-btn');
  await expect(bell).toBeVisible();
  expect(asked).toBe(0);
  await bell.click();
  await expect(page.locator('.push-tracker-chip').first()).toBeVisible();
  expect(asked).toBe(1);
  expect(await page.locator('.push-tracker-chip').count()).toBeGreaterThan(50);
});
