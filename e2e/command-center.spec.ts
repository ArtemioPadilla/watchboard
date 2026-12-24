import { test, expect } from '@playwright/test';

/**
 * The homepage command center.
 *
 * This spec sat outside the CI list as "not yet known to pass" from before the
 * E1 work. Measured on 2026-10-19: 7 of its 8 tests failed, all for the same
 * reason — the sidebar rows were renamed `.cc-tracker-row` → `.cc-feed-row`
 * (and `.cc-tracker-name` → `.cc-feed-name`) when the feed buckets landed, so
 * every test that began by clicking a row found nothing. Two assertions were
 * wrong in their own right: the open-dashboard href was still pinned to the
 * `/watchboard/` base the site stopped using, and the language toggle was
 * located by `title="Change language"`, which is neither its text nor stable —
 * the title is localised, so it changes under the test that clicks it.
 */
test.describe('Command Center', () => {
  /** The sidebar rows. Renamed once already; named once here. */
  const ROW = '.cc-feed-row';
  const EXPANDED = '.cc-tracker-expanded';

  test.beforeEach(async ({ page }) => {
    await page.goto('./map/', { waitUntil: 'networkidle' });
    // Hydration: the search input is interactive once React has attached.
    const searchInput = page.locator('.cc-search-input');
    await expect(searchInput).toBeVisible();
    await searchInput.focus();
    await searchInput.blur();
    // A tour overlay on first visit would swallow every click below.
    await page.evaluate(() => {
      try {
        localStorage.setItem('watchboard-tour-desktop-v1', JSON.stringify({ completed: true }));
        localStorage.setItem('watchboard-tour-mobile-v1', JSON.stringify({ completed: true }));
      } catch { /* private mode */ }
    });
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator(ROW).first()).toBeVisible();
  });

  test('page loads with globe and sidebar visible', async ({ page }) => {
    await expect(page.locator('.cc-globe')).toBeVisible();
    await expect(page.locator('.cc-sidebar')).toBeVisible();
    // Not an "application": a screen reader has to read the list as a list (plan 3.7).
    await expect(page.locator('.command-center-root')).not.toHaveAttribute('role', 'application');
  });

  test('search input filters tracker list', async ({ page }) => {
    const searchInput = page.locator('.cc-search-input');
    const initialCount = await page.locator(ROW).count();
    expect(initialCount).toBeGreaterThan(0);

    await searchInput.fill('iran');
    await expect.poll(() => page.locator(ROW).count()).toBeLessThan(initialCount);
    expect(await page.locator(ROW).count()).toBeGreaterThan(0);

    await searchInput.fill('');
    await expect.poll(() => page.locator(ROW).count()).toBe(initialCount);
  });

  test('clicking a tracker in sidebar expands it', async ({ page }) => {
    const firstRow = page.locator(ROW).first();
    const trackerName = (await firstRow.locator('.cc-feed-name').textContent())?.trim();
    expect(trackerName).toBeTruthy();
    await firstRow.click();

    const expanded = page.locator(EXPANDED);
    await expect(expanded).toBeVisible();
    await expect(expanded).toContainText(trackerName!);
  });

  test('expanded tracker offers a link to its dashboard', async ({ page }) => {
    await page.locator(ROW).first().click();
    const expanded = page.locator(EXPANDED);
    await expect(expanded).toBeVisible();

    const openLink = expanded.locator('.cc-open-link');
    await expect(openLink).toBeVisible();
    await expect(openLink).toContainText('Open the topic');

    // `base` is '/' — this used to assert the `/watchboard/` prefix the site
    // served from GitHub Pages' project path before the custom domain.
    const href = await openLink.getAttribute('href');
    expect(href).toMatch(/^\/[^/]+\/$/);
  });

  test('keyboard shortcut ? opens the help overlay, Escape closes it', async ({ page }) => {
    const helpTitle = page.getByText('Keyboard shortcuts');
    await expect(helpTitle).not.toBeVisible();

    // Focus has to leave the search input, or `?` is just a character.
    await page.locator(ROW).first().click();
    await expect(page.locator(EXPANDED)).toBeVisible();

    await page.keyboard.press('?');
    await expect(helpTitle).toBeVisible();
    await expect(page.getByText('Focus search')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(helpTitle).not.toBeVisible();
  });

  // The language is the URL's (review 2026-12, F-04/T-05): the site menu, the
  // one place to change it, moves to the same view in the next locale instead of re-labelling this page, which
  // left <html lang> and the server-rendered text in the old language.
  test('the languages of the site menu go / → /es/ → /fr/ → /pt/ → /, and stay on the map', async ({ page }) => {
    const searchInput = page.locator('.cc-search-input');
    await expect(searchInput).toHaveAttribute('placeholder', /Search topics/);

    const steps: Array<[RegExp, string, RegExp]> = [
      [/\/es\/mapa\/$/, 'es', /Buscar temas/],
      [/\/fr\/carte\/$/, 'fr', /Chercher un sujet/],
      [/\/pt\/mapa\/$/, 'pt', /Buscar temas/],
      [/:\d+\/map\/$/, 'en', /Search topics/],
    ];
    for (const [url, lang, placeholder] of steps) {
      await page.locator(`.lang-switch a[hreflang="${lang}"]`).click();
      await page.waitForURL(url);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.locator('.cc-search-input')).toHaveAttribute('placeholder', placeholder);
    }
  });

  test('follow button toggles star icon', async ({ page }) => {
    await page.locator(ROW).first().click();
    const expanded = page.locator(EXPANDED);
    await expect(expanded).toBeVisible();

    const followBtn = expanded.getByRole('button', { name: /Follow/ });
    await expect(followBtn).toBeVisible();
    await expect(followBtn).toContainText('☆'); // ☆

    await followBtn.click();

    const followedBtn = expanded.getByRole('button', { name: /Following/ });
    await expect(followedBtn).toBeVisible();
    await expect(followedBtn).toContainText('★'); // ★
  });
});


/**
 * F-04 / T-05: the islands speak the URL's language, not the browser's.
 * With an English browser, /es/ used to render its islands in English under
 * <html lang="es">; with a Spanish browser, / rendered Spanish under lang="en".
 */
test.describe('UI language follows the URL', () => {
  async function skipTour(page: import('@playwright/test').Page) {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('watchboard-tour-desktop-v1', JSON.stringify({ completed: true }));
        localStorage.setItem('watchboard-tour-mobile-v1', JSON.stringify({ completed: true }));
      } catch { /* private mode */ }
    });
  }

  test.describe('English browser on /es/', () => {
    test.use({ locale: 'en-US' });

    test('H1 and islands are Spanish', async ({ page }) => {
      await skipTour(page);
      await page.goto('./es/mapa/', { waitUntil: 'networkidle' });
      await expect(page.locator('html')).toHaveAttribute('lang', 'es');
      await expect(page.locator('main h1')).toHaveText('Mapa de todos los temas');
      await expect(page.locator('.cc-search-input')).toHaveAttribute('placeholder', /Buscar temas/);
      await expect(page.getByTestId('locale-suggestion')).toHaveCount(0);
    });
  });

  test.describe('Spanish browser on /', () => {
    test.use({ locale: 'es-MX' });

    test('stays English and offers the Spanish page', async ({ page }) => {
      await skipTour(page);
      await page.goto('./map/', { waitUntil: 'networkidle' });
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      await expect(page.locator('.cc-search-input')).toHaveAttribute('placeholder', /Search topics/);
      const offer = page.getByTestId('locale-suggestion');
      await expect(offer).toHaveAttribute('lang', 'es');
      await expect(offer.getByRole('link')).toHaveText('Ver en español');
      await expect(offer.getByRole('link')).toHaveAttribute('href', /\/es\/mapa\/$/);
    });

    test('a topic and the edition offer theirs, at the address each has in Spanish', async ({ page }) => {
      for (const [from, to] of [['./iran-conflict/', '/es/iran-conflict/'], ['./today/', '/es/hoy/']]) {
        await page.goto(from);
        await expect(page.getByTestId('locale-suggestion').getByRole('link')).toHaveAttribute('href', to);
      }
      await page.getByTestId('locale-suggestion').getByRole('button').click();
      await page.goto('./topics/');
      await expect(page.getByTestId('locale-suggestion')).toHaveCount(0);
    });
  });
});
