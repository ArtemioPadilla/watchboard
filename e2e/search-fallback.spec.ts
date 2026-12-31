import { test, expect } from '@playwright/test';

/**
 * The search without its index, which only the built site has: in dev the
 * names of the topics and the people still answer, and that is what a visitor
 * sees when the index cannot be had. With it: e2e/search-facets.spec.ts.
 * Also the 404 page, which leads to the search or past it.
 */
test.describe('search page without an index', () => {
  // The first ask for the names of the people reads the whole corpus on a dev server; the built site has the file.
  test.setTimeout(120_000);
  test.skip(process.env.E2E_TARGET === 'dist', 'the built site has the index');

  test('lists the topics, finds them by any of their names and keeps the words in the address', async ({ page }) => {
    await page.goto('./es/search/');
    await expect(page.locator('[data-search-closed]')).toBeVisible({ timeout: 60_000 });
    const items = page.locator('.sr-hits h2 a');
    expect(await items.count()).toBeGreaterThan(20);

    const input = page.locator('#sr-q');
    for (const [said, href] of [['migra', '/es/ice-history/'], ['Volodymyr Zelensky', '/es/entity/Q3874799/'], ['futbol', '/es/world-cup-2026/']]) {
      await input.fill(said);
      await expect(items.first(), said).toHaveAttribute('href', href);
    }
    await expect(page.locator('[data-search-count]')).toHaveText(/^\d+ resultados?$/);
    await expect(page).toHaveURL(/\?q=futbol$/);
    await page.reload();
    await expect(input).toHaveValue('futbol');
    await expect(items.first()).toHaveAttribute('href', '/es/world-cup-2026/');

    await input.fill('zzzzzzzz');
    await expect(page.locator('[data-search-count]')).toHaveText('Nada en el sitio dice «zzzzzzzz».');
    await expect(items).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Más resultados' })).toBeHidden();
  });

  test('no tracker name is serialised into a script element', async ({ page }) => {
    // Names are written by an agent from an operator-supplied topic: they must
    // never be script text, where `</script>` would end it.
    await page.goto('./search/');
    await expect(page.locator('[data-search-closed]')).toBeVisible({ timeout: 60_000 });
    const names = await page.locator('.sr-hits h2 a').allTextContents();
    expect(names.length).toBeGreaterThan(20);
    const inline = (await page.locator('script').evaluateAll((els) => els.map((el) => el.textContent ?? ''))).join('\n');
    expect(names.filter((n) => n.length > 6 && inline.includes(n))).toEqual([]);
  });
});

test.describe('an address that has no page', () => {
  for (const [from, to] of [['/hoy/', '/es/hoy/'], ['/temas/', '/es/temas/'], ['/mapa/', '/es/mapa/'], ['/es/today/', '/es/hoy/'], ['/es/topics/', '/es/temas/'], ['/es/about/', '/es/acerca/'], ['/fr/ukraine/about/', '/ukraine/about/'], ['/es/ukraine/globe/', '/ukraine/globe/']]) {
    test(`${from} leads to ${to}`, async ({ page }) => {
      await page.goto(`.${from}`);
      await page.waitForURL((u) => u.pathname === to);
    });
  }

  test('speaks the language of the address and offers the topic most like it', async ({ page }) => {
    // The whole name of a topic leads to it; what is only like it is offered.
    await page.goto('./es/ice/');
    await page.waitForURL(/\/es\/ice-history\/$/);
    await page.goto('./es/migra-ice/');
    await expect(page).toHaveTitle('Página no encontrada — Watchboard');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Página no encontrada');
    await expect(page.locator('.sh-nav:visible a')).toHaveText([/Hoy/, /Temas/, /Mapa/, /Red/, /Buscar/]);
    await expect(page.locator('.lang-switch:visible a[hreflang="en"]')).toHaveCount(1);
    await expect(page.locator('[data-missing-topic]:visible a')).toHaveAttribute('href', '/es/ice-history/');
    await page.getByRole('main').getByRole('button', { name: 'Buscar' }).click();
    await page.waitForURL(/\/es\/search\/\?q=migra(\+|%20)ice$/);
  });
});
