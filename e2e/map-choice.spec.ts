import { test, expect, type Page } from '@playwright/test';
import { TOUR_DONE, waitForCommandCenter } from './helpers/hydration';

/** Plan 3.4: a topic chosen on the map has one card, nothing covers its place, and the list is the reader's. */
const top = (page: Page) => page.locator('.cc-sidebar-inner').evaluate((e) => e.scrollTop);

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1366, height: 768 } });
  test.beforeEach(async ({ page }) => { await page.addInitScript(TOUR_DONE); });

  test('the chosen topic is only in the list, its place is in sight, and Escape forgets it', async ({ page }) => {
    await page.goto('./es/mapa/?tracker=hormuz-food-security-crisis');
    await waitForCommandCenter(page);
    await expect(page.getByTestId('topic-card')).toHaveCount(1);
    await expect(page.getByTestId('tour-card')).toHaveCount(0);
    await expect(page.locator('.feedback-fab')).toHaveCount(0);
    const mark = page.getByTestId('globe-reticle-selected');
    await expect(mark).toBeVisible({ timeout: 90_000 });
    // In the middle of the part of the globe that is seen, with nothing over it.
    await expect.poll(() => page.evaluate(() => {
      const r = document.querySelector('[data-testid="globe-reticle-selected"]')!.getBoundingClientRect();
      const g = document.querySelector('.cc-globe')!.getBoundingClientRect();
      const over = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return Math.abs(r.x + r.width / 2 - (g.x + g.width / 2)) < g.width / 5 && !!over?.closest('.cc-globe-canvas');
    }), { timeout: 30_000 }).toBe(true);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('topic-card')).toHaveCount(0);
    // F followed the topic that Escape had closed.
    await page.keyboard.press('f');
    expect(await page.evaluate(() => localStorage.getItem('watchboard-follows'))).toBeNull();
  });

  test('the list stays where it is while the tour goes on, and a search begins at its start', async ({ page }) => {
    await page.goto('./map/');
    await waitForCommandCenter(page);
    await page.locator('.cc-sidebar-inner').evaluate((e) => { e.scrollTop = 900; });
    const first = await page.locator('.broadcast-lt-name').textContent();
    await expect.poll(() => page.locator('.broadcast-lt-name').textContent(), { timeout: 40_000 }).not.toBe(first);
    expect(await top(page)).toBe(900);
    await page.locator('.cc-search-input').fill('ukraine');
    await expect.poll(() => top(page)).toBe(0);
    await expect(page.locator('.cc-feed-row').first()).toBeInViewport();
  });

  test('one button for the tour, which says what it does', async ({ page }) => {
    await page.goto('./es/mapa/');
    await waitForCommandCenter(page);
    const button = page.getByTestId('tour-toggle');
    await expect(button).toHaveText(/Pausar el recorrido/);
    await button.click();
    await expect(button).toHaveText(/Reanudar el recorrido/);
    await expect(page.locator('.cc-globe').getByTestId('motion-toggle')).toHaveCount(0);
  });

  test('compare puts side by side what both have', async ({ page }) => {
    await page.goto('./es/mapa/');
    await waitForCommandCenter(page);
    for (const slug of ['ukraine-war', 'saudi-arabia']) {
      const row = page.locator(`.cc-feed-row[data-tracker-slug="${slug}"]`);
      await row.hover();
      await row.locator('.cc-feed-compare').click();
    }
    const panel = page.getByTestId('compare-panel');
    await expect(panel.locator('tr[data-row="newest"] td')).toHaveCount(2);
    await expect(panel).not.toContainText('—');
    await expect(panel.locator('tr[data-row="dates"]')).toContainText('desde');
  });

  test('a keyboard leaves the map in two presses, and the buttons say of what topic they are', async ({ page }) => {
    await page.goto('./es/mapa/');
    await waitForCommandCenter(page);
    await page.locator('.home-map-skip').first().focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#map-exit')).toBeFocused();
    await expect(page.locator('#map-exit')).toHaveAttribute('href', '/es/temas/');
    const labels = await page.locator('.cc-feed-follow').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain('Seguir Conflicto en Yemen');
  });
});

test('the page arrives in its language, before any script', async ({ request }) => {
  // The dev server writes the stylesheets, comments included, into the page.
  const html = (await (await request.get('./es/mapa/')).text()).replace(/<style[\s\S]*?<\/style>/g, '');
  for (const text of ['Share view', 'City lights', 'Radio stations', 'Pause motion', 'Initializing globe', 'Pause the tour']) expect(html, text).not.toContain(text);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test.beforeEach(async ({ page }) => { await page.addInitScript(TOUR_DONE); });

  test('a topic of the list opens its card under the globe, and closing it goes back', async ({ page }) => {
    await page.goto('./es/mapa/');
    await page.getByTestId('mobile-tab-trackers').click();
    const row = page.locator('.cc-feed-row').nth(2);
    const name = (await row.locator('.cc-feed-name').textContent())!;
    // The star is there without a mouse, and big enough for a finger.
    const star = row.locator('.cc-feed-follow');
    await expect(row.locator('.cc-feed-actions')).toHaveCSS('opacity', '1');
    expect((await star.boundingBox())!.height).toBeGreaterThanOrEqual(40);

    await row.locator('.cc-feed-open').click();
    const card = page.getByTestId('story-card');
    await expect(card).toHaveAttribute('data-selected', '');
    await expect(card.locator('.story-name')).toHaveText(name);
    await expect(card.locator('.story-open-link')).toBeInViewport();
    // Nothing passes by itself while a topic is chosen.
    await page.waitForTimeout(11_000);
    await expect(card.locator('.story-name')).toHaveText(name);
    await card.getByRole('button', { name: 'Cerrar este tema' }).click();
    await expect(page.locator('.cc-sidebar')).toBeVisible();
  });

  test('a number of the globe lists every topic of its group on the whole map', async ({ page }) => {
    await page.goto('./es/mapa/');
    const count = page.locator('.cc-cluster:not(.cc-cluster--crowded) .cc-cluster-count').first();
    await expect(count).toBeAttached({ timeout: 90_000 });
    await page.getByTestId('story-toggle').click();
    await count.evaluate((b) => (b as HTMLElement).click());
    const group = page.getByTestId('topic-group');
    const n = Number(/^\d+/.exec((await group.locator('h2').textContent())!)![0]);
    await expect(group.locator('li')).toHaveCount(n);
    expect((await group.boundingBox())!.width).toBe(390);
    await expect(group.locator('li').first()).toBeInViewport();
    await group.locator('li a').first().click();
    await expect(page.getByTestId('story-card')).toHaveAttribute('data-selected', '');
  });

  test('with large type the topic can still be opened, and the list scrolls whole', async ({ page }) => {
    await page.setViewportSize({ width: 300, height: 650 });
    await page.goto('./es/mapa/');
    await expect(page.getByTestId('story-card').locator('.story-open-link')).toBeInViewport();
    await page.getByTestId('mobile-tab-trackers').click();
    const box = page.locator('.cc-sidebar-inner');
    await box.evaluate((e) => { e.scrollTop = 600; });
    await expect(page.locator('.cc-search-input')).toBeInViewport();
    await box.evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await expect(page.locator('.cc-feed-row').last()).toBeInViewport();
  });
});
