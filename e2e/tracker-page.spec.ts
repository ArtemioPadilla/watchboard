import { test, expect, devices, type Page } from '@playwright/test';
import { TOUR_DONE } from './helpers/hydration';

// Plan 2.1: one page for every screen. What is happening and what changed come
// first, in plain sentences; the map, the figures and the detail follow.
test.describe('An event in Spanish (plan 3.2)', () => {
  test('opens from its topic in Spanish and pairs with its English page', async ({ page }) => {
    await page.goto('./es/iran-conflict/');
    // The newest events are translated within days; the topic's page lists up to twenty.
    const row = page.locator('main a[href*="/es/iran-conflict/events/"]').first();
    const href = (await row.getAttribute('href'))!;
    await page.goto(href);
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('main h1')).not.toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { name: 'Cómo lo sabemos' })).toBeVisible();
    await page.locator('.lang-switch a[hreflang="en"]').click();
    await expect(page).toHaveURL(new RegExp(`${href.replace('/es/', '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    await expect(page.getByRole('heading', { name: 'How we know' })).toBeVisible();
  });

  test('an address without a page in Spanish leads to the English one, if that exists', async ({ page }) => {
    const english = '/world-war-2/events/1940-06-10-made-up/';
    await page.route((url) => url.pathname === english, (r) => r.fulfill({ status: 200, body: '' }));
    expect((await page.goto(`./es${english}`))?.status()).toBe(404);
    await expect(page.getByRole('link', { name: 'Leerlo en inglés' })).toHaveAttribute('href', english);
    await expect(page.getByRole('link', { name: 'Ir al tema en español' })).toHaveAttribute('href', '/es/world-war-2/');
    await page.goto('./es/world-war-2/events/1940-06-10-in-neither/');
    await expect(page.getByRole('heading', { name: 'Página no encontrada' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Leerlo en inglés' })).toBeHidden();
  });
});

test.describe("A topic's page", () => {
  test('opens with its name, the headline, the summary and what changed', async ({ page }) => {
    await page.goto('./iran-conflict/');
    // Scoped to the page: under `astro dev` the dev toolbar adds its own <h1>s.
    await expect(page.locator('main h1')).toBeVisible();
    for (const block of ['.topic-headline', '.topic-summary > p', '#sec-latest h2']) await expect(page.locator(block).first()).toHaveText(/\S/);
    const rows = page.locator('#sec-latest [data-event-id]:visible');
    expect(await rows.count()).toBeGreaterThan(2);
    await expect(rows.first().locator('time:not([data-published])')).toHaveText(/\S/);
    await expect(rows.first().locator('a')).toHaveAttribute('href', /\/iran-conflict\/events\/\d{4}-\d{2}-\d{2}-/);
  });

  // Plan 2.2: what this reader has not seen yet, kept in their browser only.
  for (const [path, line, mark] of [['./iran-conflict/', /^2 new to you/, 'New'], ['./es/iran-conflict/', /^2 nuevas para ti/, 'Nueva']] as const) {
    test(`${path} marks what entered since the last visit, and nothing on the first`, async ({ page }) => {
      await page.goto(path);
      const note = page.locator('[data-topic-fresh]');
      await expect.poll(() => page.evaluate(() => localStorage.getItem('watchboard-seen-v1'))).toContain('iran-conflict');
      await expect(note).toBeEmpty();
      await expect(page.locator('.topic-new')).toHaveCount(0);

      // Three days later, with two events the reader had not seen.
      const gone = await page.locator('#sec-latest li[data-event-id]:visible').evaluateAll((els) => els.slice(0, 2).map((e) => (e as HTMLElement).dataset.eventId!));
      await page.evaluate((ids) => {
        const all = JSON.parse(localStorage.getItem('watchboard-seen-v1')!);
        const mine = all['iran-conflict'];
        mine.seen = mine.seen.filter((id: string) => !ids.includes(id));
        mine.at -= 3 * 86_400_000;
        localStorage.setItem('watchboard-seen-v1', JSON.stringify(all));
      }, gone);
      await page.reload();
      await expect(note).toHaveText(line);
      await expect(page.locator('#sec-latest .topic-new')).toHaveText([mark, mark]);
      for (const id of gone) await expect(page.locator(`#sec-latest li[data-event-id="${id}"] .topic-new`)).toBeVisible();

      // A reload is the same visit: the marks stay.
      await page.reload();
      await expect(note).toHaveText(line);
    });
  }

  // Plan 2.3: the history is read a chapter at a time, beside a map of it.
  test('the history is told in chapters, each with its map', async ({ page }) => {
    await page.goto('./es/crispr-gene-therapy/#chapter-2', { waitUntil: 'load' });
    const chapters = page.getByTestId('topic-chapters');
    await expect(chapters).toBeInViewport({ timeout: 30_000 });
    await expect(chapters.locator('.chap-count')).toHaveText(/^Capítulo 2 de \d+ · \S/);
    const map = page.getByTestId('chapter-map');
    await expect(map.locator('path.leaflet-interactive, .map-cluster').first()).toBeVisible({ timeout: 30_000 });
    // A picture of the chapter: nothing in it takes the keyboard or the wheel.
    await expect(map.locator('a, button, [tabindex="0"]')).toHaveCount(0);

    const name = chapters.locator('h3');
    const next = chapters.locator('.chap-next');
    const comes = await next.locator('b').textContent();
    await next.click();
    await expect(name).toHaveText(comes!);
    await expect(name).toBeFocused();
    await expect(name).toBeInViewport();
    await expect(page).toHaveURL(/#chapter-3$/);
    await expect(chapters.locator('[aria-current="step"] .chap-name')).toHaveText(comes!);

    const event = chapters.locator('.chap-events details').first();
    await event.locator('summary').click();
    await expect(event.locator('.chap-ev-sources')).toContainText(/nivel \d/);
  });

  test('each figure says what it is, and its source on a press', async ({ page }) => {
    await page.goto('./iran-conflict/');
    const figures = page.locator('#sec-figures .fig:visible');
    expect(await figures.count()).toBeGreaterThan(0);
    await expect(figures.first().locator('.fig-label')).toHaveText(/\S/);
    await expect(figures.first().locator('.fig-value')).toHaveText(/\S/);
    const more = figures.locator('.fig-more').first();
    await more.locator('summary').click();
    await expect(more.locator('p').last()).toBeVisible();
  });

  test('the bar of sections goes where it says and marks where the reader is', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./iran-conflict/', { waitUntil: 'load' });
    const bar = page.locator('.topic-bar');
    const link = bar.locator('a[href="#sec-contested"]');
    const steps = await page.evaluate(() => history.length);
    await link.click();
    // Going about a page adds no step to "Back".
    await expect(page).toHaveURL(/#sec-contested$/);
    expect(await page.evaluate(() => history.length)).toBe(steps);
    // At its top, not past it: the page grows on the way there, and the animated scroll used to end 500 px further down.
    await expect(link).toHaveAttribute('aria-current', 'true');
    await expect.poll(() => page.evaluate(() => {
      const top = Math.round(document.getElementById('sec-contested')!.getBoundingClientRect().top);
      return top >= 0 && top < 200;
    })).toBe(true);
    // Stuck to the top, still there to go somewhere else.
    await expect(bar).toBeInViewport();
    await expect(link).toHaveAttribute('aria-current', 'true');
    await expect(bar.locator('[aria-current]')).toHaveCount(1);
  });

  test('an address of the old page still arrives at its section', async ({ page }) => {
    await page.goto('./iran-conflict/#economic', { waitUntil: 'load' });
    await expect.poll(() => page.evaluate(() => Math.round(document.getElementById('sec-economic')!.getBoundingClientRect().top))).toBeLessThan(200);
  });

  test('an address keeps the reader at its section while the page loads, not after they go on without a gesture', async ({ page }) => {
    await page.goto('./iran-conflict/#map', { waitUntil: 'load' });
    // What a screen reader does to follow its reader: no wheel, key or touch.
    // The page used to pull back to the map up to three times.
    await page.evaluate(() => document.getElementById('sec-timeline')!.scrollIntoView({ behavior: 'instant' }));
    await expect(page.locator('#sec-timeline')).toBeInViewport();
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(400);
      await expect(page.locator('#sec-timeline')).toBeInViewport({ timeout: 100 });
    }
  });

  test('hydrates without a mismatch on a phone where a feed fails first', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message.slice(0, 300)));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(/alerts\.json|push\.watchboard\.dev\/alerts/, r => r.abort());
    // The list of failed sources arrives after they failed.
    await page.route(/DegradedSources/, async r => { await new Promise(done => setTimeout(done, 5_000)); await r.continue(); });
    await page.goto('./es/gaza-war/');
    await page.locator('#sec-map, [data-testid="topic-map"]').first().scrollIntoViewIfNeeded();
    await expect(page.getByTestId('degraded-sources')).toBeAttached({ timeout: 45_000 });
    expect(errors.filter(e => /#418|Hydration failed|didn't match/i.test(e))).toEqual([]);
  });

  test('links its page about itself and the globe', async ({ page }) => {
    await page.goto('./iran-conflict/');
    await expect(page.locator('.topic-about a')).toHaveAttribute('href', /\/iran-conflict\/about\/$/);
    await expect(page.locator('a.topic-globe-link')).toHaveAttribute('href', /\/iran-conflict\/globe\/$/);
  });

  test('/es/iran-conflict/ speaks Spanish whatever the browser does (review 2026-12, T-05)', async ({ page }) => {
    await page.goto('./es/iran-conflict/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('.topic-headline')).toHaveText(/\S/);
    await expect(page.locator('.topic-bar')).toContainText('Cómo se llegó aquí');
    await expect(page.locator('.topic-bar')).not.toContainText('How it got here');
    await expect(page.locator('#sec-latest h2')).toHaveText('Qué cambió');
    // A row nobody translated opens in place, with its sources; a translated
    // one links to its Spanish page. Either way the tiers are in Spanish.
    const row = page.locator('#sec-latest [data-event-id]').first();
    await expect(row).toBeVisible();
    if (await row.locator('details').count()) {
      await row.locator('summary').click();
      await expect(row.locator('.tl-sources')).toContainText(/nivel [1-4]/);
    } else {
      await row.locator('a.tl-row').click();
      await expect(page).toHaveURL(/\/es\/iran-conflict\/events\//);
      await expect(page.locator('html')).toHaveAttribute('lang', 'es');
      await expect(page.locator('main')).toContainText(/nivel [1-4]/);
    }
  });

  // Plan 2.4: a story that ended opens with its chapters, not with the last thing filed.
  test("a closed story's contents open the chapter they name", async ({ page }) => {
    await page.goto('./world-war-2/');
    const third = page.locator('.topic-contents a').nth(2);
    const name = await third.locator('.tc-name').innerText();
    await third.click();
    await expect(page).toHaveURL(/#chapter-3$/);
    const current = page.locator('.chap-nav [aria-current="step"]');
    await expect(current).toContainText(name);
    await expect(current).toBeInViewport();
    // Pressed again from the top, another chapter.
    await page.locator('.topic-contents a').nth(4).click();
    await expect(current).toContainText(await page.locator('.topic-contents a').nth(4).locator('.tc-name').innerText());
    await expect(current).toBeInViewport();
  });

  // Sections used to start at opacity 0 until a script saw them; the tall ones
  // never qualified and stayed blank (round-3 web audit). Now everything is in
  // the HTML as the reader gets it.
  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    test('every section is there to read', async ({ page }) => {
      await page.goto('./iran-conflict/');
      const blank = await page.locator('main .topic-section, #sec-latest, .topic-now').evaluateAll((els) => els
        .filter((el) => getComputedStyle(el).opacity !== '1' || el.getBoundingClientRect().height < 40 || !(el as HTMLElement).innerText.trim())
        .map((el) => el.id || el.className));
      expect(blank).toEqual([]);
      expect(await page.locator('main .topic-section').count()).toBeGreaterThan(8);
    });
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
  // One of each other kind of page (plan 2.4).
  './es/world-war-2/',
  './france/',
  './bts/',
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
