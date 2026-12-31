import { expect, test } from '@playwright/test';

/** The menu, its "More" and the footer (src/lib/site-menu.ts). */
const HOMES = ['./', './es/', './fr/', './pt/'];
const visibleAt = (sel: string) => {
  const el = document.querySelector<HTMLElement>(sel)!;
  const b = el.getBoundingClientRect();
  return el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'default' }));
});

test('the search, the language, the bell and "More" can be pressed on a phone in the four languages', async ({ page }) => {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    for (const home of HOMES) {
      await page.goto(home, { waitUntil: 'load' });
      await expect(page.locator('.push-bell-btn')).toBeVisible();
      for (const sel of ['.sh [data-menu="search"]', '.sh a.lang-switch-item:not([hreflang="fr"], [hreflang="pt"])', '.sh .push-bell-btn', '.sh-more']) {
        expect(await page.evaluate(visibleAt, sel), `${home} ${width}px ${sel}`).toBe(true);
      }
    }
  }
});

test('the menu\'s words never go under the language, in the installed app, at the widths between phone and computer', async ({ page }) => {
  // The installed app adds a reload button to the menu. Between 481 and 540 px the words were drawn under the languages (a reader's screenshot, 2026-12-25).
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q: string) => (q === '(display-mode: standalone)' ? ({ matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList) : real(q));
  });
  for (const home of ['./topics/', './es/temas/']) {
    for (const width of [412, 481, 525, 600, 700, 768, 800]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(home, { waitUntil: 'load' });
      await expect(page.locator('.sh-nav .wb-refresh-btn')).toBeAttached();
      const fits = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>('.sh-nav')!;
        const spills = nav.scrollWidth > nav.clientWidth && getComputedStyle(nav).overflowX === 'visible';
        return !spills && nav.getBoundingClientRect().right <= document.querySelector('.sh-lang')!.getBoundingClientRect().left;
      });
      expect(fits, `${home} ${width}px`).toBe(true);
    }
  }
});

test('"More" opens and closes with the keyboard and a press outside, and leads to the pages', async ({ page }) => {
  await page.goto('./es/hoy/', { waitUntil: 'load' });
  const more = page.getByTestId('menu-more');
  const panel = page.locator('#site-more');
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(panel.locator('a:visible').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(more).toBeFocused();
  await more.click();
  await page.mouse.click(5, 700);
  await expect(panel).toBeHidden();
  await more.click();
  await panel.getByRole('link', { name: 'Cómo funciona' }).click();
  await expect(page).toHaveURL(/\/es\/acerca\/$/);
});

test('"Alerts" in "More" opens the alerts panel', async ({ page }) => {
  await page.goto('./es/hoy/', { waitUntil: 'load' });
  await page.getByTestId('menu-more').click();
  await page.locator('[data-more-link="alerts"]').click();
  await expect(page.locator('#site-more')).toBeHidden();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('"More" still opens, and the page has its footer', async ({ page }) => {
    await page.goto('./es/acerca/');
    await page.getByTestId('menu-more').click();
    await expect(page.locator('#site-more a[href="/es/entity/"]')).toBeVisible();
    await expect(page.locator('footer [data-footer-link="report"]')).toHaveAttribute('href', '/es/reportar/');
  });
});

test('menu, title and footer start on the same line in every page', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  const seen = new Set<string>();
  for (const path of ['./es/hoy/', './es/temas/', './es/acerca/', './es/methodology/', './sources/', './vote/', './es/search/', './es/coverage/']) {
    await page.goto(path, { waitUntil: 'load' });
    seen.add(await page.evaluate(() => ['.sh-brand', 'main h1', '.site-footer h2'].map((s) => Math.round(document.querySelector(s)!.getBoundingClientRect().left)).join(' ') + ' ' + getComputedStyle(document.querySelector('main h1')!).fontSize));
  }
  expect([...seen]).toEqual(['163 163 163 44px']);
});

test('the report form keeps what was written when it could not be sent, and thanks when it was', async ({ page }) => {
  let sent: unknown;
  let ok = false;
  await page.route('https://push.watchboard.dev/report', async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: ok ? 202 : 500, json: { ok }, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.goto('./es/reportar/?kind=photo', { waitUntil: 'load' });
  await expect(page.locator('select[name="kind"]')).toHaveValue('photo');
  await page.getByLabel('Qué está mal').fill('Esta foto es mía, por favor quítenla.');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page.locator('[data-report-status]')).toContainText('No se pudo enviar');
  await expect(page.getByLabel('Qué está mal')).toHaveValue(/Esta foto/);
  ok = true;
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page.locator('[data-report-status]')).toContainText('Recibido');
  expect(sent).toMatchObject({ kind: 'photo', locale: 'es', website: '' });
});
