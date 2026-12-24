import { test, expect } from '@playwright/test';

const TOUR_DONE = () => {
  try {
    localStorage.setItem('watchboard-tour-desktop-v1', 'done');
    localStorage.setItem('watchboard-tour-mobile-v1', 'done');
  } catch { /* storage blocked */ }
};

// Plan F3 (2D): coincident points share one numbered marker that opens as a
// list in the selection card, the first view frames the main group with a
// chip for what lies outside it, an empty map says so, and a tracker with
// almost nothing mapped offers no 3D globe.
test.describe('2D map declutter', () => {
  test.beforeEach(async ({ page }) => { await page.addInitScript(TOUR_DONE); });

  test('iran-conflict: a numbered marker opens its places as a list', async ({ page }) => {
    await page.goto('./iran-conflict/#map');
    const map = page.locator('.leaflet-container:visible').first();
    await expect(map).toBeVisible({ timeout: 30_000 });
    const clusters = map.locator('.map-cluster-icon');
    await expect(clusters.first()).toBeVisible({ timeout: 15_000 });

    // The biggest group, so the list is long enough to be a list.
    const counts = await clusters.locator('.map-cluster').allTextContents();
    const n = Math.max(...counts.map(Number));
    expect(n).toBeGreaterThan(1);
    const biggest = clusters.filter({ has: page.locator('.map-cluster', { hasText: new RegExp(`^${n}$`) }) }).first();
    await expect(biggest).toHaveAttribute('aria-label', new RegExp(`^${n} items near `));
    await biggest.dispatchEvent('click');

    const list = page.locator('.sel-card-list:visible').first();
    await expect(list).toBeVisible();
    // The number is of the dates chosen; what came before is a second list under it.
    await expect(list.locator('li')).toHaveCount(n);
  });

  test('gaza-war: the first view frames Gaza and a chip brings back the rest', async ({ page }) => {
    await page.goto('./gaza-war/#map');
    const map = page.locator('.leaflet-container:visible').first();
    await expect(map).toBeVisible({ timeout: 30_000 });
    const chip = map.locator('[data-testid="map-offmap-chip"]');
    await expect(chip).toBeVisible({ timeout: 15_000 });
    await expect(chip).toHaveText(/^\+\d+ off the map$/);
    await expect(chip).toHaveAttribute('title', /Show everything: /);
    await chip.click();
    await expect(chip).toBeHidden();
  });

  test('iran-conflict: "show everything" ends above the time bar, not behind it', async ({ page }) => {
    await page.goto('./iran-conflict/?from=2026-02-28&date=2026-03-02#map');
    const map = page.locator('.leaflet-container:visible').first();
    const chip = map.locator('[data-testid="map-offmap-chip"]');
    await expect(chip).toBeVisible({ timeout: 30_000 });
    // The base where the B-2s take off, 4,500 km south of the rest.
    await expect(chip).toHaveAttribute('title', /Diego Garcia/);
    await chip.click();
    await expect(chip).toBeHidden();
    const base = map.locator('[aria-label^="Diego Garcia"]').first();
    await expect(base).toBeVisible();
    const top = async (l: typeof base) => (await l.boundingBox())!;
    const [mark, bar] = [await top(base), await top(page.locator('.utl-bar:visible').first())];
    expect(mark.y + mark.height).toBeLessThanOrEqual(bar.y);
  });

  test('a tracker with nothing mapped says so and offers no 3D globe', async ({ page }) => {
    await page.goto('./sara-duterte-impeachment/#map');
    const map = page.locator('.leaflet-container:visible').first();
    await expect(map).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid="map-empty"]:visible').first()).toHaveText('No places are mapped for this tracker yet.');
    await expect(page.locator('a.globe-nav-btn')).toHaveCount(0);
  });

  test('the globe of a tracker with nothing mapped says so too', async ({ page }) => {
    await page.goto('./sara-duterte-impeachment/globe/');
    await expect(page.locator('[data-testid="globe-empty"]')).toHaveText('No places are mapped for this tracker yet.', { timeout: 60_000 });
  });

  test('a topic with places keeps its link to the globe', async ({ page }) => {
    await page.goto('./iran-conflict/#map');
    await expect(page.locator('a.topic-globe-link')).toHaveAttribute('href', /\/iran-conflict\/globe\/$/);
  });

  test('the Spanish chip speaks Spanish', async ({ page }) => {
    await page.goto('./es/gaza-war/#map');
    const map = page.locator('.leaflet-container:visible').first();
    await expect(map).toBeVisible({ timeout: 30_000 });
    await expect(map.locator('[data-testid="map-offmap-chip"]')).toHaveText(/^\+\d+ fuera del mapa$/, { timeout: 15_000 });
  });
});
