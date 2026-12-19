import { test, expect, devices, type Page } from '@playwright/test';
import { TOUR_DONE, waitForCommandCenter } from './helpers/hydration';

/**
 * What axe cannot see (A11Y-04/06/07, audit A4–A8 in
 * docs/reviews/2026-12/audits/accesibilidad-traducciones.md): where focus
 * goes, which names are too thin to mean anything, and how big the targets
 * are on a phone. The axe gate is e2e/a11y-axe.spec.ts.
 */

const { defaultBrowserType: _browser, ...IPHONE_13 } = devices['iPhone 13'];

/** Visible buttons whose whole name is ≤ 3 characters ("«", "QTR", "+6"). */
function thinNames(page: Page, scope: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(`${sel} button, ${sel} [role="button"]`)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (el.getAttribute('aria-label')?.trim() || el.getAttribute('aria-labelledby')) continue;
      const text = (el.textContent ?? '').replace(/\s+/g, '');
      if (text.length <= 3) out.push(el.outerHTML.slice(0, 120));
    }
    return out;
  }, scope);
}

/** Visible, enabled controls in the viewport smaller than 24×24 CSS px. */
function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const sel = 'a[href], button, input:not([type="hidden"]), select, [role="button"], [role="tab"], [role="radio"]';
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      if ((el as HTMLButtonElement).disabled || el.closest('[aria-hidden="true"], [inert]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.opacity === '0') continue;
      // WCAG 2.5.8 exempts targets inside a sentence or block of text.
      if (el.tagName === 'A' && cs.display === 'inline') continue;
      if (r.width < 23.5 || r.height < 23.5) {
        out.push(`${Math.round(r.width)}×${Math.round(r.height)} ${el.outerHTML.slice(0, 100)}`);
      }
    }
    return out;
  });
}

test.describe('skip link', () => {
  for (const path of ['./vote/', './iran-conflict/']) {
    test(`${path}: Enter on the skip link puts focus on <main>`, async ({ page }) => {
      await page.addInitScript(TOUR_DONE);
      await page.goto(path, { waitUntil: 'load' });
      // The module script from BaseLayout has run.
      await expect(page.locator('#main-content')).toHaveAttribute('tabindex', '-1');
      await page.keyboard.press('Tab');
      await expect(page.locator('.skip-link')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect.poll(() => page.evaluate(() => `${document.activeElement?.tagName}#${document.activeElement?.id}`)).toMatch(
        /^(MAIN|DIV)#main-content$/,
      );
    });
  }
});

test.describe('sidebar feed (A11Y-04)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('rows hold sibling controls, none nested, and Enter on the open button selects', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./', { waitUntil: 'load' });
    await waitForCommandCenter(page);
    const rows = page.locator('.cc-sidebar .cc-feed-row');
    await expect(rows.first()).toBeVisible();
    // The defect: role="button" rows wrapping the ☆/◇ buttons, 134 of them.
    await expect(page.locator('.cc-feed-row[role], .cc-feed-row[tabindex]')).toHaveCount(0);
    await expect(page.locator('.cc-feed-open button, .cc-feed-open [role="button"]')).toHaveCount(0);
    expect(await page.locator('.cc-sidebar .cc-feed-row .cc-feed-open').count()).toBe(await rows.count());

    const row = rows.nth(1);
    const slug = await row.getAttribute('data-tracker-slug');
    await row.locator('.cc-feed-open').focus();
    // Keyboard users can reach the follow/compare buttons, so they show.
    await expect(row.locator('.cc-feed-actions')).toHaveCSS('opacity', '1');
    await page.keyboard.press('Enter');
    const expanded = page.locator(`.cc-sidebar .cc-tracker-expanded[data-tracker-slug="${slug}"]`);
    await expect(expanded).toBeVisible();
    // The link the keyboard was on is gone (the card replaced the row); focus
    // moves to the card's "Open dashboard" link, so a second Enter opens the
    // tracker instead of doing nothing (audit round 2, #7).
    await expect(expanded.locator('.cc-open-link')).toBeFocused();
    await page.keyboard.press('Enter');
    await page.waitForURL((u) => u.pathname === `/${slug}/`, { timeout: 120_000 });
  });
});

test.describe('homepage tracker links and layout (audit 2026-12-19)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('every sidebar row is a link to its dashboard in the page locale; a plain click still selects', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./es/', { waitUntil: 'load' });
    await waitForCommandCenter(page);
    const opens = page.locator('.cc-sidebar .cc-feed-row a.cc-feed-open');
    await expect(opens.first()).toBeVisible();
    const hrefs = await opens.evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
    expect(hrefs.length).toBeGreaterThan(20);
    for (const h of hrefs) expect(h).toMatch(/^\/es\/[a-z0-9-]+\/$/);
    const row = page.locator('.cc-sidebar .cc-feed-row').nth(1);
    const slug = await row.getAttribute('data-tracker-slug');
    await row.locator('.cc-feed-open').click();
    await expect(page.locator(`.cc-sidebar .cc-tracker-expanded[data-tracker-slug="${slug}"]`)).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/es/');
  });

  test('the globe keeps its width when the sidebar opens at hydration (CLS)', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./', { waitUntil: 'domcontentloaded' });
    const globe = page.locator('.cc-globe').first();
    await expect(globe).toBeAttached();
    const before = await globe.evaluate((e) => e.getBoundingClientRect().width);
    await waitForCommandCenter(page);
    await expect(page.locator('.cc-sidebar[data-sidebar-default]')).toHaveCount(0);
    await expect(page.locator('.cc-sidebar .cc-feed-row').first()).toBeVisible();
    const after = await globe.evaluate((e) => e.getBoundingClientRect().width);
    expect(Math.abs(after - before)).toBeLessThan(1);
  });
});

test.describe('tracker map (A11Y-06)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('base markers are named by their label, not by the ⬟ glyph', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./iran-conflict/', { waitUntil: 'load' });
    const markers = page.locator('.map-container .leaflet-marker-icon.base-marker');
    await expect(markers.first()).toBeAttached({ timeout: 60_000 });
    const names = await markers.evaluateAll((els) =>
      els.map((el) => ({
        title: el.getAttribute('title') ?? '',
        glyphHidden: el.querySelector('.base-marker-inner')?.getAttribute('aria-hidden') === 'true',
      })),
    );
    for (const n of names) {
      expect(n.title.trim().length).toBeGreaterThan(3);
      expect(n.glyphHidden).toBe(true);
    }
  });
});

test.describe('globe page (A11Y-06)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('has one <h1>, a named canvas, and no thin-named timeline button', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./iran-conflict/globe/', { waitUntil: 'load' });
    await expect(page.locator('.utl-bar')).toBeVisible({ timeout: 120_000 });
    // querySelectorAll, not locator('h1'): Playwright pierces shadow roots,
    // and the astro dev toolbar carries headings of its own.
    expect(await page.evaluate(() => document.querySelectorAll('h1').length)).toBe(1);
    await expect(page.locator('canvas[role="img"][aria-label]').first()).toBeAttached({ timeout: 60_000 });
    const zoom = page.locator('.utl-zoom-btn');
    if (await zoom.count()) await expect(page.locator('.utl-zoom-btn[aria-pressed="true"]')).toHaveCount(1);
    expect(await thinNames(page, '.utl-bar')).toEqual([]);
    expect(await thinNames(page, '.globe-kpi-strip')).toEqual([]);
  });
});

test.describe('touch targets on an iPhone 13 (A8)', () => {
  test.use(IPHONE_13);

  test('home header: every control at least 24×24', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./', { waitUntil: 'load' });
    // The mobile tab bar exists once the island hydrated and ran its viewport check.
    await expect(page.getByTestId('mobile-tab-live')).toBeVisible({ timeout: 90_000 });
    const nav = await page.evaluate(() => {
      const banner = document.querySelector('[role="banner"]');
      if (!banner) return ['no banner'];
      return [...banner.querySelectorAll<HTMLElement>('a[href], button')]
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 0 && (r.width < 23.5 || r.height < 23.5))
        .map(({ el, r }) => `${Math.round(r.width)}×${Math.round(r.height)} ${el.outerHTML.slice(0, 100)}`);
    });
    expect(nav).toEqual([]);
  });

  test('globe: no control under 24×24', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./iran-conflict/globe/', { waitUntil: 'load' });
    await expect(page.locator('.utl-bar')).toBeVisible({ timeout: 120_000 });
    await page.waitForTimeout(1_500);
    expect(await smallTargets(page)).toEqual([]);
  });
});
