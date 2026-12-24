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

  const heading = page.locator('#gx-node-heading');
  await expect(heading).toHaveText('Iran');
  await expect(heading).toBeFocused();
  await expect(page).toHaveURL(/[?&]node=e:Q794/);
  await expect(page.getByTestId('graph-canvas')).toBeVisible();
  await expect(page.getByTestId('graph-events').locator('li').first()).toBeVisible();
  expect(await axeViolations(page), 'axe on a focused node').toEqual([]);

  // A connection opens the news that ties the two, each one a link (plan 8.2).
  const drawn = page.getByTestId('graph-canvas').locator('button.gx-node-t').first();
  const target = (await drawn.getAttribute('data-node'))!;
  await drawn.click();
  await expect(page).toHaveURL(new RegExp(`with=${target}`));
  const pair = page.getByTestId('graph-with');
  await expect(pair.locator('#gx-with-heading')).toBeFocused();
  await expect(pair.locator('a.gx-event-title').first()).toHaveAttribute('href', /\/events\//);
  await expect(pair.locator('.gx-event')).toHaveCount(10);
  await pair.getByTestId('graph-more-events').click();
  await expect(pair.locator('.gx-event')).toHaveCount(30);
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
  await page.getByTestId('graph-filter').click();
  await page.locator('select[data-filter="period"]').selectOption('1y');
  await expect(page).toHaveURL(/period=1y/);
  await expect(page.getByTestId('graph-filter-count')).toContainText(/[\d,]+ of [\d,]+ news items/);
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(/node=e:Q794/);
  await expect(heading).toHaveText('Iran');
});

test('a shared link opens the node, every connection and the story arcs', async ({ page }) => {
  await page.goto('./graph/?node=t:iran-conflict&view=list');
  await waitForExplorer(page);
  await expect(page.getByTestId('graph-node')).toHaveAttribute('data-node', 't:iran-conflict');
  await expect(page.locator('[data-view="list"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('graph-canvas')).toBeVisible();
  await expect(page.getByTestId('graph-neighbours').locator('.gx-nb-evidence').first()).toBeVisible();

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
      await expect(net.locator('button')).toHaveCount(8);
      const box = (await net.boundingBox())!;
      expect(box.y, `${node}: where the drawing starts`).toBeLessThan(420);
      await page.locator('[data-view="list"]').click();
      await net.locator('button').first().click();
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
