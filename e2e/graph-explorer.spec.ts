import { test, expect, devices, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { TOUR_DONE } from './helpers/hydration';

/**
 * The graph explorer (/graph/): search → focus → navigate → back, the URL
 * that carries the state, the keyboard path, the phone layout and
 * an axe check (WCAG 2.2 AA) with no violation allowed on the explorer.
 *
 * Reads the real /api/v1/graph/explorer/ files, so `npm run generate-api`
 * must have run (e2e.yml does it before the specs).
 */

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const { defaultBrowserType: _browser, ...IPHONE_13 } = devices['iPhone 13'];

/** The island is client:load: wait until it hydrated and the search index arrived. */
async function waitForExplorer(page: Page): Promise<void> {
  await expect(page.locator('astro-island:not([ssr]) [data-testid="graph-explorer"][data-ready="true"]')).toBeVisible({ timeout: 90_000 });
}

async function axeViolations(page: Page): Promise<string[]> {
  const res = await new AxeBuilder({ page }).include('.graph-page').withTags(TAGS).analyze();
  return res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
}

/** The kinds, the parts and the filters are behind one button. */
async function openFilters(page: Page): Promise<void> {
  const button = page.getByTestId('graph-filter');
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(TOUR_DONE);
});

test('search → focus → navigate → back, with the state in the URL', async ({ page }) => {
  await page.goto('./graph/');
  await waitForExplorer(page);
  expect(await axeViolations(page), 'axe on the start view').toEqual([]);

  const search = page.getByTestId('graph-search');
  await search.fill('irán');
  const option = page.locator('[role="option"][data-node="e:Q794"]');
  await expect(option).toBeVisible();
  await expect(search).toHaveAttribute('aria-expanded', 'true');
  // Keyboard path: the first option is active, Enter focuses it.
  await search.press('Enter');

  // Found in the whole graph first, and from there to its own network.
  await expect(page.locator('#gx-chosen-heading')).toBeFocused();
  await expect(page.locator('#gx-chosen-heading')).toHaveText('Iran');
  await page.getByTestId('graph-own-network').click();
  const heading = page.locator('#gx-node-heading');
  await expect(heading).toHaveText('Iran');
  await expect(heading).toBeFocused();
  await expect(page).toHaveURL(/[?&]node=e:Q794/);
  await expect(page.getByTestId('graph-canvas')).toBeVisible();
  await expect(page.getByTestId('graph-events').locator('li').first()).toBeVisible();
  expect(await axeViolations(page), 'axe on a focused node').toEqual([]);

  // A connection opens the news that ties the two, each one a link (plan 8.2).
  const drawn = page.getByTestId('graph-canvas').locator('button.gx-t[data-steps="1"]').first();
  const target = (await drawn.getAttribute('data-node'))!;
  await drawn.click();
  await expect(page).toHaveURL(new RegExp(`with=${target}`));
  const pair = page.getByTestId('graph-with');
  await expect(pair.locator('#gx-with-heading')).toBeFocused();
  await expect(pair.locator('a.gx-event-title').first()).toHaveAttribute('href', /\/events\//);
  await expect(pair.locator('.gx-event')).toHaveCount(10);
  await pair.getByTestId('graph-more-events').click();
  await expect.poll(() => pair.locator('.gx-event').count()).toBeGreaterThan(10);
  expect(await axeViolations(page), 'axe on an open connection').toEqual([]);
  await page.goBack();
  await expect(pair).toHaveCount(0);

  // From there to the other end's own network, and back.
  await drawn.click();
  await page.getByTestId('graph-explore-other').click();
  await expect(page.getByTestId('graph-node')).toHaveAttribute('data-node', target);
  await expect(heading).toBeFocused();
  await expect(pair).toHaveCount(0);

  // A filter replaces the history entry instead of adding one, and looks at every event.
  await page.locator('[data-span="all"]').last().click();
  await openFilters(page);
  await page.locator('select[data-filter="period"]').selectOption('1y');
  await expect(page).toHaveURL(/period=1y/);
  await expect(page.getByTestId('graph-filter-count')).toContainText(/[\d,]+ of [\d,]+ news items/);
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(/node=e:Q794/);
  await expect(heading).toHaveText('Iran');
});

test('past the first step: the way to a name, its own connections added, and the ways between two', async ({ page }) => {
  await page.goto('./es/graph/?node=e:Q5771800');
  await waitForExplorer(page);
  const canvas = page.getByTestId('graph-canvas');
  await expect(canvas.locator('button[data-steps="2"]').first()).toBeVisible();
  await openFilters(page);
  await page.locator('[data-depth="3"]').click();
  await expect(page).toHaveURL(/depth=3/);
  await expect(canvas.locator('button[data-steps="3"]').first()).toBeVisible();
  await page.locator('[data-depth="2"]').click();

  // The arrows walk the drawing, one Tab stop in all; Enter opens the way to where they stopped.
  await expect(canvas.locator('button[tabindex="0"]')).toHaveCount(1);
  await canvas.locator('button[tabindex="0"]').focus();
  await page.keyboard.press('End');
  const far = (await page.evaluate(() => document.activeElement!.getAttribute('data-node')))!;
  await expect(canvas.locator(`[data-node="${far}"]`)).toHaveAttribute('data-steps', '2');
  await page.keyboard.press('Enter');
  const ties = page.getByTestId('graph-with');
  await expect(ties.getByTestId('graph-way').locator('button')).toHaveCount(2);
  await expect(ties.locator('a.gx-event-title').first()).toBeVisible();
  await ties.getByTestId('graph-way').locator('button').first().click();
  await expect(ties.getByTestId('graph-with-count')).toBeVisible();

  // A kind left out is gone from the drawing.
  await openFilters(page);
  await page.locator('[data-kind="place"]').click();
  await expect(page).toHaveURL(/hide=place/);
  await expect(canvas.locator('.gx-place')).toHaveCount(0);
  await page.locator('[data-kind="place"]').click();

  // Added round a node, and in the link.
  const before = await canvas.locator('button').count();
  await canvas.locator('button[data-steps="1"]').first().click();
  await ties.getByTestId('graph-expand').click();
  await expect(page).toHaveURL(/more=/);
  expect(await canvas.locator('button').count()).toBeGreaterThan(before);

  // How two names are connected.
  await page.locator('.gx-crumbs').getByRole('button', { name: 'Claudia Sheinbaum' }).click();
  await page.getByTestId('graph-connect').click();
  await page.getByTestId('graph-connect-to').fill('netanyahu');
  await expect(page.locator('[role="option"][data-node="e:Q43723"]')).toBeVisible();
  await page.getByTestId('graph-connect-to').press('Enter');
  await expect(page).toHaveURL(/to=e:Q43723/);
  await expect(page.locator('#gx-node-heading')).toHaveText('De Claudia Sheinbaum a Benjamín Netanyahu');
  await page.getByTestId('graph-routes').locator('button').first().click();
  await expect(ties.locator('a.gx-event-title').first()).toBeVisible();
  expect(await axeViolations(page), 'axe on the ways between two').toEqual([]);
  await page.getByTestId('graph-routes-back').click();
  await expect(page.locator('#gx-node-heading')).toHaveText('Claudia Sheinbaum');
});

test('the whole graph: a region, a name in it, a selection, and back', async ({ page }) => {
  await page.goto('./es/graph/?span=all');
  await waitForExplorer(page);
  const whole = page.getByTestId('graph-whole');
  const map = page.getByTestId('graph-map');
  const names = async () => Number(await map.getAttribute('data-names'));
  await expect(whole).toHaveAttribute('data-scope', 'all');
  const all = await names();
  expect(all).toBeGreaterThan(500);
  await expect(map.locator('.gx-region').first()).toBeVisible();

  // A region pressed on the drawing is the only part left on it, and in the link.
  await map.locator('.gx-region').first().click();
  await expect(whole).toHaveAttribute('data-scope', 'group');
  await expect(page).toHaveURL(/group=[et]:/);
  await expect.poll(names).toBeLessThan(all / 3);
  await expect(map).toHaveAttribute('data-zoomed', 'false');
  expect(await axeViolations(page), 'axe on a region').toEqual([]);

  // Its most connected names: choose two, and look at them alone.
  const side = page.getByTestId('graph-whole-side');
  const first = await side.locator('.gx-names button').first().getAttribute('data-node');
  await side.locator('.gx-names button').first().click();
  await expect(page.getByTestId('graph-chosen')).toHaveAttribute('data-node', first!);
  await page.getByTestId('graph-pick').click();
  // From one to the news that tie it to another, and to that one by the trail.
  await page.getByTestId('graph-with-whom').locator('button').first().click();
  await expect(page).toHaveURL(/and=[et]:/);
  await expect(page.getByTestId('graph-with').locator('.gx-event').first()).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('graph-chosen')).toHaveAttribute('data-node', first!);
  await page.locator('.gx-crumbs nav button').nth(1).click();
  await side.locator('.gx-names button').nth(1).click();
  await expect(page.getByTestId('graph-chosen')).not.toHaveAttribute('data-node', first!);
  await page.getByTestId('graph-pick').click();
  await page.getByTestId('graph-pick-open').click();
  await expect(whole).toHaveAttribute('data-scope', 'pick');
  await expect(side.locator('a[href*="with="]')).toHaveCount(1);

  // Back to all of it, and out of the selection by the browser's own button.
  await page.locator('[data-part="all"]').click();
  await expect(whole).toHaveAttribute('data-scope', 'all');
  expect(await names()).toBe(all);
  await page.goBack();
  await expect(whole).toHaveAttribute('data-scope', 'pick');

  // A subject, and a kind left out.
  await page.locator('[data-part="all"]').click();
  await openFilters(page);
  await page.locator('select[data-part="subject"]').selectOption({ index: 1 });
  await expect(whole).toHaveAttribute('data-scope', 'subject');
  const subject = await names();
  await openFilters(page);
  await page.locator('[data-kind="place"]').click();
  await expect.poll(names).toBeLessThan(subject);
});

test('the days: a film that plays and stops, a day in the link, and a name with its own', async ({ page }) => {
  await page.goto('./es/graph/');
  await waitForExplorer(page);
  const time = page.getByTestId('graph-time');
  const day = async () => (await time.getAttribute('data-day'))!;
  await expect(time).toHaveAttribute('data-span', '7d');
  const last = await day();
  await expect(page.getByTestId('graph-when')).toContainText('–');

  // It does not start by itself; asked to, it goes from the first day and stops when told.
  await page.waitForTimeout(600);
  expect(await day()).toBe(last);
  await page.getByTestId('graph-play').click();
  await expect.poll(day, { timeout: 15_000 }).toMatch(/^2026-0[34]-/);
  const early = await day();
  await expect.poll(day).not.toBe(early);
  await page.getByTestId('graph-play').click();
  const stopped = await day();
  await expect(page).toHaveURL(new RegExp(`date=${stopped}`));
  expect(await axeViolations(page), 'axe on a day').toEqual([]);

  // The strip is a slider for the keyboard, and the link opens on the same day.
  await time.locator('input[type="range"]').press('ArrowRight');
  await expect.poll(day).not.toBe(stopped);
  await page.goto('./es/graph/?with=e:Q22686&date=2026-10-15&span=30d');
  await expect(time).toHaveAttribute('data-day', '2026-10-15');
  await expect(page.getByTestId('graph-news-now').locator('.gx-event').first()).toBeVisible();
  await page.locator('[data-span="all"]').last().click();
  await expect(page).toHaveURL(/span=all/);
  await expect(page.getByTestId('graph-play')).toHaveCount(0);
});

test('a name is pressed on the canvas, and its own network leads back to the whole', async ({ page }) => {
  await page.goto('./es/graph/?group=e:Q96&span=all');
  await waitForExplorer(page);
  const map = page.getByTestId('graph-map');
  await expect(map).toHaveAttribute('data-zoomed', 'false');
  const box = (await map.boundingBox())!;
  // Somewhere on it there is a name under the pointer: the cursor says so.
  let at: [number, number] | undefined;
  for (let y = 0.2; y < 0.9 && !at; y += 0.03) for (let x = 0.1; x < 0.9 && !at; x += 0.02) {
    await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
    if ((await map.getAttribute('data-over')) === 'true') at = [box.x + box.width * x, box.y + box.height * y];
  }
  expect(at).toBeTruthy();
  await page.mouse.click(...at!);
  const chosen = page.getByTestId('graph-chosen');
  await expect(chosen).toBeVisible();
  const ref = (await chosen.getAttribute('data-node'))!;
  await page.getByTestId('graph-own-network').click();
  await expect(page.getByTestId('graph-node')).toHaveAttribute('data-node', ref);
  await page.getByTestId('graph-in-whole').click();
  await expect(page.getByTestId('graph-whole')).toHaveAttribute('data-scope', 'all');
  await expect(chosen).toHaveAttribute('data-node', ref);
});

test('a line is pressed: the news that tie its two ends; twice on a name: its own network', async ({ page }) => {
  await page.goto('./es/graph/?with=e:Q22686&span=30d');
  await waitForExplorer(page);
  const map = page.getByTestId('graph-map');
  const box = (await map.boundingBox())!;
  const find = async (what: 'data-line' | 'data-over'): Promise<[number, number]> => {
    for (let y = 0.2; y < 0.95; y += 0.04) for (let x = 0.05; x < 0.95; x += 0.02) {
      const at: [number, number] = [box.x + box.width * x, box.y + box.height * y];
      await page.mouse.move(...at);
      if ((await map.getAttribute(what)) !== 'true') continue;
      // Still there once the drawing rests: it glides to what was pressed, and on a slow machine the name had left.
      await page.waitForTimeout(600);
      await page.mouse.move(at[0] + 1, at[1]);
      await page.mouse.move(...at);
      if ((await map.getAttribute(what)) === 'true') return at;
    }
    throw new Error(`nothing with ${what}`);
  };
  await page.mouse.click(...await find('data-line'));
  await expect(page).toHaveURL(/and=[et]:/);
  await expect(page.getByTestId('graph-with').locator('.gx-event').first()).toBeVisible();
  expect(await axeViolations(page), 'axe on a tie').toEqual([]);
  await page.mouse.dblclick(...await find('data-over'));
  await expect(page.getByTestId('graph-node')).toBeVisible();
  await expect(page).toHaveURL(/node=[et]:.*span=30d/);
  await expect(page.getByTestId('graph-canvas').locator('.gx-node').first()).toBeVisible();
});

test('one screen: the page does not scroll, and the days and the drawing stay on it', async ({ page }) => {
  for (const [w, h] of [[1280, 720], [390, 844], [360, 640]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const q of ['', '?with=e:Q30', '?with=e:Q30&and=e:Q794&span=30d', '?node=e:Q30&span=7d', '?node=e:Q30&with=e:Q794']) {
      await page.goto(`./es/graph/${q}`);
      await waitForExplorer(page);
      if (q) await expect(page.getByTestId('graph-side').locator('.gx-event').first()).toBeVisible();
      const at = await page.evaluate(() => {
        const bottom = (s: string) => document.querySelector(s)!.getBoundingClientRect().bottom;
        return { page: document.documentElement.scrollHeight - innerHeight, foot: bottom('.gx-foot') - innerHeight, draw: document.querySelector('.gx-draw')!.getBoundingClientRect().height / innerHeight };
      });
      expect(at.page, `${w}×${h} ${q}: scrolls`).toBeLessThanOrEqual(1);
      expect(at.foot, `${w}×${h} ${q}: the days`).toBeLessThanOrEqual(1);
      expect(at.draw, `${w}×${h} ${q}: the drawing`).toBeGreaterThan(0.33);
    }
  }
});

test('the drawing zooms with its buttons and names stay legible', async ({ page }) => {
  await page.goto('./graph/?node=e:Q22686&depth=3');
  await waitForExplorer(page);
  const canvas = page.getByTestId('graph-canvas');
  await expect(canvas).toHaveAttribute('data-walking', 'false');
  const named = canvas.locator('.gx-node:not([hidden]) .gx-node-name');
  await expect(named.first()).toBeVisible();
  const size = () => named.first().evaluate((e) => [getComputedStyle(e).fontSize, e.getBoundingClientRect().height]);
  const at = await size();
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(canvas).toHaveAttribute('data-zoomed', 'true');
  expect(await size()).toEqual(at);
  await page.getByRole('button', { name: 'See it all' }).click();
  await expect(canvas).toHaveAttribute('data-zoomed', 'false');
  // The names that are drawn do not cover each other.
  const over = () => named.evaluateAll((els) => {
    const r = els.map((e) => e.getBoundingClientRect());
    return r.flatMap((a, i) => r.slice(i + 1).filter((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)).length;
  });
  // Once they have walked back to their places.
  await expect.poll(over).toBe(0);
});

test('a shared link opens the node, every connection and the story arcs', async ({ page }) => {
  await page.goto('./graph/?node=t:iran-conflict&view=list');
  await waitForExplorer(page);
  await expect(page.getByTestId('graph-node')).toHaveAttribute('data-node', 't:iran-conflict');
  await expect(page.locator('[data-view="list"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('graph-canvas')).toBeVisible();
  await expect(page.getByTestId('graph-neighbours').locator('.gx-nb-evidence').first()).toBeVisible();

  await openFilters(page);
  await page.locator('[data-view="arcs"]').click();
  await expect(page).toHaveURL(/view=arcs/);
  await expect(page.getByTestId('graph-arcs')).toBeVisible();
  expect(await axeViolations(page), 'axe on the arcs view').toEqual([]);
});

test.describe('phone', () => {
  test.use({ ...IPHONE_13 });

  /**
   * Plan 8.1: on a phone "Red" drew its names at 6 px, seven screens down, and
   * the shared facts pushed the page to 799 px. Measured on what is drawn, so a
   * drawing that is scaled down fails whatever its font-size says.
   */
  test('the network is on the first screen, legible and no wider than it', async ({ page }) => {
    for (const node of ['e:Q22686', 't:bad-bunny', 'e:Q30']) {
      await page.goto(`./es/graph/?node=${node}`);
      await waitForExplorer(page);
      const net = page.getByTestId('graph-canvas');
      await expect.poll(() => net.locator('button').count()).toBeGreaterThan(20);
      const box = (await net.boundingBox())!;
      expect(box.y, `${node}: where the drawing starts`).toBeLessThan(420);
      await page.locator('[data-view="list"]').click();
      await net.locator('button[data-steps="1"]').first().click();
      await expect(page.getByTestId('graph-with').locator('.gx-event').first()).toBeVisible();
      const wrong = await page.evaluate(() => {
        const out: string[] = [];
        const walk = document.createTreeWalker(document.querySelector('.graph-page')!, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          const text = walk.currentNode as Text, e = text.parentElement!;
          if (!text.data.trim() || e.closest('.sr-only, title, option') || !e.checkVisibility()) continue;
          const svg = e.closest('svg');
          const scale = svg ? svg.getBoundingClientRect().width / (svg.viewBox.baseVal.width || svg.clientWidth) : 1;
          const px = parseFloat(getComputedStyle(e).fontSize) * scale;
          if (px < 11.99) out.push(`${px.toFixed(1)} px: ${text.data.trim().slice(0, 40)}`);
          const range = document.createRange();
          range.selectNodeContents(text);
          if (range.getBoundingClientRect().right > window.innerWidth + 1) out.push(`past the edge: ${text.data.trim().slice(0, 40)}`);
        }
        if (parseFloat(getComputedStyle(document.querySelector('.gx-node-name')!).fontSize) < 14) out.push('a name of the drawing under 14 px');
        const bell = document.querySelector('.push-bell-btn')?.getBoundingClientRect();
        if (!bell || bell.right > window.innerWidth) out.push('the bell is off the screen');
        return out;
      });
      expect(wrong, node).toEqual([]);
    }
    expect(await axeViolations(page), 'axe on the phone').toEqual([]);
  });

  test('the detail is pulled up over the drawing, which does not move', async ({ page }) => {
    await page.goto('./es/graph/?with=e:Q30');
    await waitForExplorer(page);
    const side = page.getByTestId('graph-side');
    const drawn = async () => Math.round((await page.locator('.gx-draw').boundingBox())!.height);
    const before = await drawn();
    const low = (await side.boundingBox())!.height;
    await page.locator('.gx-grip').click();
    await expect.poll(async () => (await side.boundingBox())!.height).toBeGreaterThan(low * 1.8);
    expect(await drawn()).toBe(before);
    await page.locator('.gx-grip').click();
    await expect.poll(async () => (await side.boundingBox())!.height).toBeCloseTo(low, 0);
  });

  test('Spanish titles go to Spanish pages', async ({ page }) => {
    await page.goto('./es/graph/?node=e:Q22686&with=e:Q3874799');
    await waitForExplorer(page);
    await expect(page.locator('#gx-with-heading')).toContainText('Zelenski');
    await expect(page.getByTestId('graph-with').locator('a.gx-event-title[href^="/es/"]:not([lang])').first()).toBeVisible();
  });
});

test('the index of names filters by name without accents, and by kind', async ({ page }) => {
  await page.goto('./es/entity/');
  await page.locator('#entity-q').fill('zelenski');
  const shown = page.locator('[data-entity-group] li:visible');
  await expect(shown).toHaveCount(1);
  await expect(page.locator('[data-entity-count]')).toHaveText('1 nombre');
  // Folded under the first eight, and found by another of his names.
  await page.locator('#entity-q').fill('amlo');
  await expect(shown.first()).toContainText('López Obrador');
  await page.locator('#entity-q').fill('');
  await page.locator('[data-kind="armed_group"]').click();
  await expect(page.locator('[data-entity-group]:visible')).toHaveCount(1);
});
