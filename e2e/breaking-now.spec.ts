import { expect, test, type Page } from '@playwright/test';

/** "Last hours" on the home page and on /today/ (src/lib/breaking-live.ts). */
const item = (over: object = {}) => ({
  title: 'US and Israel launch strikes on Iran', lang: 'en', url: 'https://www.reuters.com/world/1', source: 'Reuters',
  at: new Date(Date.now() - 20 * 60_000).toISOString(), tracker: 'iran-conflict', topic: { en: 'Iran war', es: 'Irán' },
  eventPath: '/iran-conflict/events/2027-01-02-strikes/', ...over,
});

async function serve(page: Page, rows: object[] | null, up = false): Promise<void> {
  await page.route('**/_hourly/alerts.json', (r) => (rows ? r.fulfill({ json: { version: 1, generated: new Date().toISOString(), entries: [], breaking: { en: rows, es: rows } } }) : r.fulfill({ status: 503, body: '' })));
  await page.route('**/events/2027-01-02-strikes/', (r) => r.fulfill({ status: up ? 200 : 404, body: '' }));
}

for (const path of ['es/', 'es/hoy/']) {
  test(`/${path}: an alert is there with its outlet, and goes to our story once it is up`, async ({ page }) => {
    await serve(page, [item()]);
    await page.goto(path);
    const box = page.getByTestId('breaking-now');
    await expect(box).toBeVisible();
    await expect(box).toContainText('sin verificar');
    await expect(box).toContainText('Irán · Reuters · hace 20 minutos');
    const headline = box.locator('li > a');
    await expect(headline).toHaveAttribute('href', 'https://www.reuters.com/world/1');
    await expect(headline).toHaveAttribute('lang', 'en');

    await page.unrouteAll();
    await serve(page, [item()], true);
    await page.reload();
    await expect(box.locator('li > a')).toHaveAttribute('href', /\/es\/iran-conflict\/events\/2027-01-02-strikes\/$/);
    await expect(box).toContainText('ya está nuestra noticia');
  });
}

test('no block when there is nothing recent, and none when the alerts do not answer', async ({ page }) => {
  await serve(page, [item({ at: new Date(Date.now() - 7 * 3_600_000).toISOString() })]);
  const asked = () => page.waitForResponse((r) => r.url().endsWith('/_hourly/alerts.json'));
  await Promise.all([asked(), page.goto('')]);
  await expect(page.getByTestId('breaking-now')).toBeHidden();
  await page.unrouteAll();
  await serve(page, null);
  await Promise.all([asked(), page.reload()]);
  await expect(page.getByTestId('breaking-now')).toBeHidden();
});

test('a story of no topic names its outlet only', async ({ page }) => {
  await serve(page, [item({ tracker: undefined, topic: undefined, eventPath: undefined })]);
  await page.goto('es/');
  await expect(page.getByTestId('breaking-now').locator('li p')).toHaveText('Reuters · hace 20 minutos');
});

test('on a phone one alert leaves room for the headline of the day, and a press opens the others', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const long = 'EE. UU. e Israel lanzan nuevos ataques contra Irán con explosiones en Teherán y otras ciudades';
  await serve(page, [1, 2, 3].map((n) => item({ title: `${long} ${n}`, lang: 'es', tracker: `t${n}`, eventPath: undefined })));
  await page.goto('es/');
  const box = page.getByTestId('breaking-now');
  await expect(box.locator('li:visible')).toHaveCount(1);
  await expect(page.getByTestId('home-story').first().getByRole('heading')).toBeInViewport({ ratio: 0.9 });
  await box.getByRole('button', { name: '2 más' }).click();
  await expect(box.locator('li:visible')).toHaveCount(3);
  await expect(box.getByRole('button')).toBeHidden();
});

test('the block fits a 280 px phone', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 700 });
  await serve(page, [item({ title: 'Explosions in Tehran, Isfahan, Mashhad and other cities as the United States and Israel launch a new wave of strikes on Iran' })]);
  await page.goto('es/');
  await expect(page.getByTestId('breaking-now')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(280);
});
