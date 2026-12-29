import { expect, test } from '@playwright/test';

/**
 * Following a topic from any page (plan 4.1): one list, kept in the browser,
 * and nothing asks for the browser's permission until the reader does.
 */
const FOLLOWS = 'watchboard-follows';
const NOW = [
  { slug: 'chernobyl-disaster', name: 'Chernobyl Disaster', nameEs: 'Desastre de Chernóbil', headline: 'A headline', headlineEs: 'Un titular', day: '2026-12-20', ids: ['new-1', 'old-1'] },
  { slug: 'world-war-1', name: 'World War I', headline: 'Only in English', day: '2026-12-21', ids: ['w1'] },
];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // Headless Chromium answers 'denied' whatever the context grants.
    Object.defineProperty(Notification, 'permission', { get: () => 'default' });
    (window as unknown as { __asked: number }).__asked = 0;
    Notification.requestPermission = () => { (window as unknown as { __asked: number }).__asked += 1; return Promise.resolve('default'); };
  });
});
const asked = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { __asked: number }).__asked);

test('a topic is followed from its page, stays followed, and alerts are offered, not asked for', async ({ page }) => {
  await page.goto('./es/chernobyl-disaster/');
  const button = page.locator('main button[data-follow-topic]').first();
  await expect(button).toHaveText(/^Seguir\s/);
  await button.click();
  await expect(button).toHaveText(/^Siguiendo\s/);
  expect(await page.evaluate((k) => localStorage.getItem(k), FOLLOWS)).toBe('["chernobyl-disaster"]');
  await expect(page.getByText('Lo nuevo de este tema te espera en la portada.')).toBeVisible();

  await page.getByRole('button', { name: 'Avísame si pasa algo urgente' }).click();
  const panel = page.getByRole('dialog', { name: 'Avisos en este navegador' });
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByRole('button', { name: 'Noticias urgentes' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('.push-tracker-chip[aria-pressed="true"]')).toHaveCount(1);
  await expect(panel.locator('.push-tracker-chip[aria-pressed="true"]')).toContainText('Chern');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  expect(await asked(page)).toBe(0);

  await page.reload();
  await expect(button).toHaveText(/^Siguiendo\s/);
  await button.click();
  await expect(button).toHaveText(/^Seguir\s/);
  expect(await page.evaluate((k) => localStorage.getItem(k), FOLLOWS)).toBe('[]');
});

test('the home page lists what the reader follows and what is new there', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/topics-now.json', (route) => { requests += 1; return route.fulfill({ json: NOW }); });
  // The home page has the same list, and stands without an edition too.
  await page.goto('./es/');
  await expect(page.locator('[data-followed]')).toBeHidden();
  expect(requests, 'nobody who follows nothing pays for the list').toBe(0);

  await page.evaluate((k) => {
    localStorage.setItem(k, '["world-war-1","chernobyl-disaster"]');
    localStorage.setItem('watchboard-seen-v1', JSON.stringify({ 'chernobyl-disaster': { before: [], seen: ['old-1'], at: 1 } }));
  }, FOLLOWS);
  await page.reload();
  const list = page.getByRole('region', { name: 'Lo que sigues' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  const [first, second] = [list.getByRole('listitem').nth(0), list.getByRole('listitem').nth(1)];
  await expect(first).toContainText('Un titular');
  await expect(first).toContainText('1 nueva');
  await expect(first.getByRole('link')).toHaveAttribute('href', /\/es\/chernobyl-disaster\/$/);
  await expect(second.locator('.followed-headline')).toHaveAttribute('lang', 'en');
  await expect(second).toContainText('21 dic');
});

test('no page asks for permission by itself, even with topics followed and news in them', async ({ page }) => {
  await page.addInitScript((k) => localStorage.setItem(k, '["iran-conflict","mexico"]'), FOLLOWS);
  for (const path of ['./', './es/', './today/', './iran-conflict/']) {
    await page.goto(path);
    await page.waitForTimeout(1500);
    expect(await asked(page), path).toBe(0);
  }
});

test('the edition ends by offering one alert a day, which needs no topic, and the weekly email', async ({ page }) => {
  await page.route('https://push.watchboard.dev/newsletter/status', (route) => route.fulfill({ json: { configured: true } }));
  await page.goto('./es/hoy/');
  const mail = page.getByRole('region', { name: 'Boletín semanal' });
  await expect(mail.getByLabel('Correo electrónico')).toBeEnabled();
  await expect(mail.locator('input[name="topics"]:checked')).toHaveCount(1);

  await page.getByRole('button', { name: 'Avísame cuando salga la próxima' }).click();
  const panel = page.getByRole('dialog', { name: 'Avisos en este navegador' });
  await expect(panel.getByRole('button', { name: /La edición del día/ })).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  await expect(panel.locator('.push-tracker-chip[aria-pressed="true"]')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Activar avisos' })).toBeEnabled();
  await panel.getByRole('button', { name: /La edición del día/ }).click();
  await expect(panel.getByRole('button', { name: 'Activar avisos' })).toBeDisabled();
  expect(await asked(page)).toBe(0);

  // Who already has it reads so.
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    localStorage.setItem('watchboard-push-prefs', JSON.stringify({ endpoint: 'x', trackers: [], categories: ['edition-es'] }));
    window.dispatchEvent(new Event('watchboard:push-changed'));
  });
  await expect(page.getByRole('button', { name: /^Recibes el aviso de cada edición/ })).toBeVisible();
});

test('a name that is no topic is followed from its page, with its alerts and its place in the list', async ({ page }) => {
  await page.route('**/api/names/Q22686.json', (r) => r.fulfill({ json: { slug: 'Q22686', name: 'Donald Trump', headline: 'A headline', headlineEs: 'Un titular suyo', day: '2026-12-22', ids: ['n1'] } }));
  await page.route('**/api/topics-now.json', (r) => r.fulfill({ json: NOW }));
  await page.goto('./es/entity/Q22686/');
  const button = page.locator('main button[data-follow-topic="Q22686"]').first();
  await button.click();
  await expect(button).toHaveText(/^Siguiendo\s/);
  await expect(page.getByText('Lo que nuestros temas cuenten de este nombre te espera en la portada.')).toBeVisible();
  await page.getByRole('button', { name: 'Avísame si pasa algo urgente' }).click();
  const names = page.getByTestId('push-names');
  await expect(names.getByRole('button', { name: 'Donald Trump' })).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  await page.keyboard.press('Escape');

  await page.goto('./es/');
  const row = page.getByTestId('followed').getByRole('link', { name: /Un titular suyo/ });
  await expect(row).toHaveAttribute('href', '/es/entity/Q22686/');
  expect(await asked(page)).toBe(0);
});
