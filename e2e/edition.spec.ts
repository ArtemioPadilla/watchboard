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

test('the filter of topics puts the best match right under the box and leaves no empty group', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./es/temas/');
  const box = page.getByLabel('Filtrar por nombre');
  const first = page.locator('[data-topic]:visible').first();
  for (const [said, topic] of [['mexico', 'mexico'], ['México', 'mexico'], ['ICE', 'ice-history'], ['migra', 'ice-history'], ['fútbol', 'world-cup-2026'], ['revolución mexicana', 'mexico']]) {
    await box.fill(said);
    await expect(first, said).toHaveAttribute('data-topic', topic);
    await expect(first.locator('a'), said).toBeInViewport();
  }
  await expect(page.locator('.tp-jump')).toBeHidden();
  await box.fill('Ucrnaia');
  await page.locator('[data-topic-meant]').click();
  await expect(box).toHaveValue('Ucrania');
  await expect(first).toHaveAttribute('data-topic', /^ukraine/);
  // Cleared, every topic goes back to its group.
  await box.fill('');
  await expect(page.locator('.tp-jump')).toBeVisible();
  expect(await page.locator('[data-topic-group] [data-topic]').count()).toBeGreaterThan(100);
});

test('an old edition leads to the ones before and after it, and a late one says since when', async ({ page }) => {
  await page.goto('./es/hoy/2026-12-23/');
  await expect(page).toHaveTitle(/^Edición del miércoles 23 de diciembre de 2026/);
  await expect(page.locator('.ed-nav a[rel="prev"]')).toHaveText('La edición anterior, 22 de diciembre');
  await expect(page.locator('.ed-nav a[rel="next"]')).toHaveAttribute('href', '/es/hoy/2026-12-24/');
  await page.clock.setFixedTime(new Date('2028-01-01T15:00:00Z'));
  for (const path of ['./es/hoy/', './es/']) {
    await page.goto(path);
    await expect(page.locator('[data-edition-stale]')).toHaveText(/^No ha salido una edición nueva desde el .* \(hace \d+ días\)\.$/);
  }
});

test('the notifications panel asks for its topics when it opens, not before', async ({ page }) => {
  // Headless Chromium answers 'denied' whatever the context grants.
  await page.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'default' }));
  let asked = 0, react = 0;
  page.on('request', (r) => {
    if (r.url().includes('push-trackers.json')) asked += 1;
    if (/react/.test(new URL(r.url()).pathname)) react += 1;
  });
  await page.goto('./today/', { waitUntil: 'networkidle' });
  const bell = page.locator('.push-bell-btn');
  await expect(bell).toBeVisible();
  expect(asked).toBe(0);
  // Nor does the page bring the panel's code: on a phone it went before the picture of the day.
  expect(react).toBe(0);
  await bell.click();
  await expect(page.locator('.push-tracker-chip').first()).toBeVisible();
  expect(asked).toBe(1);
  expect(await page.locator('.push-tracker-chip').count()).toBeGreaterThan(50);
  // Esc gives the focus back to the bell, and a second press opens it again.
  await page.keyboard.press('Escape');
  await expect(page.locator('.push-modal')).toHaveCount(0);
  await expect(bell).toBeFocused();
  await bell.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
});
