import { test, expect, devices, type Page } from '@playwright/test';
import { TOUR_DONE } from './helpers/hydration';

test.describe('Tracker Page', () => {
  test('iran-conflict page loads with hero headline', async ({ page }) => {
    await page.goto('./iran-conflict/');

    // The page should have a hero headline
    const headline = page.locator('.hero-kpi-headline');
    await expect(headline).toBeVisible();
    await expect(headline).not.toBeEmpty();

    // The header should show the operation name
    const header = page.locator('.site-header');
    await expect(header).toBeVisible();
  });

  test('KPI strip shows values', async ({ page }) => {
    await page.goto('./iran-conflict/');

    // KPI items should be visible in the hero section
    const kpiItems = page.locator('.hero-kpi-item');
    const count = await kpiItems.count();
    expect(count).toBeGreaterThan(0);

    // Each KPI should have a label and a value
    const firstKpi = kpiItems.first();
    const label = firstKpi.locator('.hero-kpi-label');
    const value = firstKpi.locator('.hero-kpi-value');
    await expect(label).toBeVisible();
    await expect(value).toBeVisible();
    await expect(value).not.toBeEmpty();
  });

  test('navigation links work (About, Globe)', async ({ page }) => {
    await page.goto('./iran-conflict/');

    // Header nav should have About and Globe links
    const aboutLink = page.locator('.about-nav-btn');
    await expect(aboutLink).toBeVisible();
    await expect(aboutLink).toContainText('About');

    const globeLink = page.locator('.globe-nav-btn');
    await expect(globeLink).toBeVisible();
    await expect(globeLink).toContainText('3D Globe');

    // Verify the href values are correct
    const aboutHref = await aboutLink.getAttribute('href');
    // Base-agnostic on purpose: these were pinned to '/watchboard/...' from the
    // days of a GitHub Pages subpath, and astro.config.mjs has had `base: '/'`
    // for long enough that this spec was parked as "not known to pass" rather
    // than fixed. Matching the tail survives the next base change too.
    expect(aboutHref).toMatch(/\/iran-conflict\/about\/$/);

    const globeHref = await globeLink.getAttribute('href');
    expect(globeHref).toMatch(/\/iran-conflict\/globe\/$/);
  });

  test('/es/iran-conflict/ loads Spanish version', async ({ page }) => {
    await page.goto('./es/iran-conflict/');

    // The page should load successfully with a hero headline
    const headline = page.locator('.hero-kpi-headline');
    await expect(headline).toBeVisible();
    await expect(headline).not.toBeEmpty();

    // The header should still be present
    const header = page.locator('.site-header');
    await expect(header).toBeVisible();

    // ...and speak Spanish whatever the browser does (review 2026-12, T-05):
    // the nav came from tracker.json in English and About was swapped in only
    // for readers who had used the language switcher.
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('.about-nav-btn')).toHaveText('Acerca de');
    await expect(page.locator('.header-nav')).toContainText('Cronología');
    await expect(page.locator('.header-nav')).not.toContainText('Timeline');
  });
});

// Audit round 2 (#1): the site footer (#658) is ~1,100 px of links, and
// without wrapping it pushed every event page to 755 px on a 412 px phone,
// taking the sticky "Open dashboard" bar, the push bell and the feedback
// button off screen. No page type may be wider than the viewport. Runs in
// both e2e jobs (dev server and the built site).
// `defaultBrowserType` cannot be set inside a describe; the rest of the
// Pixel 7 profile (412×915, touch, DPR 2.625) can.
const { defaultBrowserType: _browser, ...PIXEL_7 } = devices['Pixel 7'];
const NARROW_PAGES = [
  './',
  './iran-conflict/',
  './es/iran-conflict/',
  // A historical event page with media, AI label, footer and sticky CTA.
  './world-war-2/events/1940-06-10-italy-enters-war/',
];

async function overflow(page: Page) {
  const deviceWidth = page.viewportSize()!.width;
  return page.evaluate((vw) => {
    const wide = [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => getComputedStyle(el).position !== 'fixed' && el.getBoundingClientRect().right > vw + 1)
      .slice(0, 5)
      .map((el) => `${el.tagName}.${(el.getAttribute('class') ?? '').slice(0, 40)} right=${Math.round(el.getBoundingClientRect().right)}`);
    return { innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, wide };
  }, deviceWidth);
}

// Round-3 web audit: `.fade-in` starts at opacity 0 and the observer asked
// for 8 % of the element, which a section taller than ~9,500 px can never
// reach: on desktop the humanitarian, economic and political sections of
// /iran-conflict/ were blank for every reader.
test.describe('fade-in sections are revealed on desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  for (const path of ['./iran-conflict/', './gaza-war/', './es/iran-conflict/']) {
    test(`${path}: no section is left invisible after scrolling the page`, async ({ page }) => {
      await page.addInitScript(TOUR_DONE);
      await page.goto(path);
      const total = await page.locator('.fade-in').count();
      expect(total, 'the page has fade-in sections to check').toBeGreaterThan(0);
      // Stop at each section, as a reader does, and wait for it to show. (A
      // scripted sweep through the page is no test: on a loaded runner the
      // browser paints few frames during it, and the observer only looks at
      // paint time.)
      const hidden: string[] = [];
      for (let i = 0; i < total; i++) {
        const el = page.locator('.fade-in').nth(i);
        // display:none subtrees (the other viewport's layout) are not what a reader sees.
        if (!(await el.evaluate((n) => (n as HTMLElement).offsetParent !== null))) continue;
        await el.evaluate((n) => n.scrollIntoView({ block: 'start' }));
        const shown = await expect.poll(
          () => el.evaluate((n) => n.classList.contains('visible')),
          { timeout: 5_000 },
        ).toBe(true).then(() => true, () => false);
        if (!shown) {
          hidden.push(await el.evaluate((n) => `${n.id || n.className} (${Math.round(n.getBoundingClientRect().height)} px tall)`));
        }
      }
      expect(hidden).toEqual([]);
    });
  }

  // The animation must not decide whether the content is readable: with no
  // JavaScript (or a reveal script that failed to load) nothing may stay at
  // opacity 0.
  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('every section is visible as rendered', async ({ page }) => {
      await page.goto('./iran-conflict/');
      const opacities = await page.locator('.fade-in').evaluateAll((els) => els
        .filter((n) => (n as HTMLElement).offsetParent !== null)
        .map((n) => `${n.id || n.className}:${getComputedStyle(n).opacity}`));
      expect(opacities.length).toBeGreaterThan(0);
      expect(opacities.filter((o) => !o.endsWith(':1'))).toEqual([]);
    });
  });
});

test.describe('no horizontal overflow at 412 px (Pixel 7)', () => {
  test.use(PIXEL_7);
  for (const path of NARROW_PAGES) {
    test(`${path} fits the viewport`, async ({ page }) => {
      await page.addInitScript(TOUR_DONE);
      const res = await page.goto(path);
      expect(res?.status(), path).toBeLessThan(400);
      await page.waitForLoadState('load');
      // Fonts and late islands can widen a line after load.
      await page.waitForTimeout(1_500);
      const r = await overflow(page);
      // Against the device width, not innerWidth: on a mobile viewport Chrome
      // widens the layout viewport to the content (the audit measured
      // innerWidth 755 on a 412 px phone), so scrollWidth ≤ innerWidth holds
      // even while the page overflows.
      const vw = page.viewportSize()!.width;
      expect(r.innerWidth, `${path}: ${JSON.stringify(r)}`).toBe(vw);
      expect(r.scrollWidth, `${path}: ${JSON.stringify(r)}`).toBeLessThanOrEqual(vw);
    });
  }

  test('the event page keeps its sticky dashboard bar on screen', async ({ page }) => {
    await page.goto('./world-war-2/events/1940-06-10-italy-enters-war/');
    const cta = page.locator('.event-sticky-cta');
    await expect(cta).toBeVisible();
    const box = await cta.boundingBox();
    const vw = page.viewportSize()!.width;
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(vw + 1);
  });
});
