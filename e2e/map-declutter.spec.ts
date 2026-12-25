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

  // BTS keeps its map off, so a day's news does not put a place on it. The
  // topic used here before got its first two places on 2026-12-25.
  test('a topic with nothing mapped has no empty map and offers no 3D globe', async ({ page }) => {
    await page.goto('./bts/#map');
    await expect(page.locator('#sec-latest')).toBeVisible();
    await expect(page.locator('#sec-map')).toHaveCount(0);
    await expect(page.locator('a.topic-globe-link')).toHaveCount(0);
  });

  // Its globe still draws the recent events placed from their titles (a concert
  // in Singapore), and no topic with a globe is empty for long, so the test
  // takes the places out of the answer itself.
  test('the globe of a tracker with nothing mapped says so too', async ({ page }) => {
    await page.route('**/api/data/bts.json*', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), mapPoints: [], mapLines: [], eventPlaces: [] } });
    });
    await page.goto('./bts/globe/');
    await expect(page.locator('[data-testid="globe-empty"]')).toHaveText('No places are mapped for this topic yet.', { timeout: 60_000 });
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
