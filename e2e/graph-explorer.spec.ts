import { test, expect, devices, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { TOUR_DONE } from './helpers/hydration';

/**
 * The graph explorer (/graph/): search → focus → navigate → back, the URL
 * that carries the state, the keyboard path, the list-first phone layout and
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

  // Re-centre on a tracker neighbour from the list (the keyboard and screen-reader path).
  const tracker = page.getByTestId('graph-neighbours').locator('li.gx-nb-t').first();
  const target = await tracker.getAttribute('data-node');
  await tracker.locator('button').click();
  await expect(page).toHaveURL(new RegExp(`node=${target}`));
  await expect(page.getByTestId('graph-panel')).toHaveAttribute('data-node', target!);

  // A filter replaces the history entry instead of adding one.
  await page.locator('select[data-filter="period"]').selectOption('1y');
  await expect(page).toHaveURL(/period=1y/);

  await page.goBack();
  await expect(page).toHaveURL(/node=e:Q794/);
  await expect(heading).toHaveText('Iran');
});

test('a shared link opens the node, the list view and the story arcs', async ({ page }) => {
  await page.goto('./graph/?node=t:iran-conflict&view=list');
  await waitForExplorer(page);
  await expect(page.getByTestId('graph-panel')).toHaveAttribute('data-node', 't:iran-conflict');
  await expect(page.locator('[data-view="list"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('graph-canvas')).toHaveCount(0);
  await expect(page.getByTestId('graph-neighbours').locator('.gx-nb-evidence').first()).toBeVisible();

  await page.locator('[data-view="arcs"]').click();
  await expect(page).toHaveURL(/view=arcs/);
  await expect(page.getByTestId('graph-arcs')).toBeVisible();
  expect(await axeViolations(page), 'axe on the arcs view').toEqual([]);
});

test.describe('phone', () => {
  test.use({ ...IPHONE_13 });

  test('list first, Spanish labels', async ({ page }) => {
    await page.goto('./es/graph/?node=e:Q30');
    await waitForExplorer(page);
    await expect(page.locator('[data-view="list"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#gx-node-heading')).toHaveText('Estados Unidos');
    await expect(page.getByTestId('graph-canvas')).toHaveCount(0);
    expect(await axeViolations(page), 'axe on the phone list view').toEqual([]);
  });
});
