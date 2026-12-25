import { test, expect, type Page } from '@playwright/test';
import { TOUR_DONE, waitForCommandCenter, disableBroadcast } from './helpers/hydration';

const NOMINATIM = { display_name: 'Baghdad, Iraq', address: { city: 'Baghdad', country: 'Iraq', country_code: 'iq' } };
const WIKIDATA = { results: { bindings: [{ countryLabel: { value: 'Iraq' }, capitalLabel: { value: 'Baghdad' }, population: { value: '43533592' }, headOfStateLabel: { value: 'Test Head' }, article: { value: 'https://en.wikipedia.org/wiki/Iraq' } }] } };
const WIKI = { title: 'Iraq', extract: 'Fixture: Iraq is a country in West Asia.' };

test.describe('Place dossier (E4)', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('https://nominatim.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(NOMINATIM) }));
    await page.route('https://query.wikidata.org/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(WIKIDATA) }));
    await page.route('https://en.wikipedia.org/api/rest_v1/page/summary/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(WIKI) }));
    await page.addInitScript(TOUR_DONE);
  });

  test('right-click on the 2D map opens a dossier with place, facts and trackers', async ({ page }) => {
    await page.goto('./iran-conflict/?lat=33.3&lon=44.4&zoom=6');
    const map = page.locator('.leaflet-container:visible').first();
    await expect(map).toBeVisible({ timeout: 30_000 });
    await map.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await map.click({ button: 'right', position: { x: 300, y: 200 } });

    const panel = page.getByTestId('dossier-panel');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('dossier-title')).toContainText('Iraq', { timeout: 15_000 });
    await expect(panel).toContainText('Baghdad');
    await expect(page.getByTestId('dossier-extract')).toContainText('West Asia');
    await expect(panel).toContainText(/Trackers|trackers|topics/i);
    await expect(panel.locator('.dossier-list a.dossier-link').first()).toBeVisible();
    // Over the filters, above the time bar, with its × in reach.
    const [box, bar] = [(await panel.boundingBox())!, (await page.locator('.topic-map .utl-bar').boundingBox())!];
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);

    // "Nearby events" links: map points are not events, and every link built
    // as an event URL was a 404 (audit round 3, web #3). Each one now opens a
    // page that exists.
    const nearby = await panel.locator('.dossier-section').filter({ hasText: /Nearby|cercanos/i }).locator('a.dossier-link').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
    expect(nearby.length, 'Baghdad has nearby points').toBeGreaterThan(0);
    for (const href of nearby.slice(0, 5)) {
      const res = await page.request.get(href);
      expect(res.status(), href).toBe(200);
    }

    await panel.locator('.dossier-close').click();
    await expect(panel).toHaveCount(0);
  });

  test('while the site\'s own list is on its way the dossier says so, and completes itself when it arrives', async ({ page }) => {
    let deliver = () => {};
    const held = new Promise<void>((r) => { deliver = r; });
    await page.route('**/api/geo-index.json', async (route) => { await held; await route.continue(); });
    await page.goto('./iran-conflict/?lat=33.3&lon=44.4&zoom=6');
    const map = page.locator('.leaflet-container:visible').first();
    await expect(map).toBeVisible({ timeout: 30_000 });
    await map.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await map.click({ button: 'right', position: { x: 300, y: 200 } });

    // The place is known before the list: no "none here" in the meantime.
    const panel = page.getByTestId('dossier-panel');
    await expect(page.getByTestId('dossier-title')).toContainText('Iraq', { timeout: 15_000 });
    await expect(panel).not.toContainText(/No tracker covers|No curated events/);
    deliver();
    await expect(panel.locator('.dossier-list a.dossier-link').first()).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  });

  test('a failing geocoder degrades honestly instead of hiding the panel', async ({ page }) => {
    await page.route('https://nominatim.openstreetmap.org/**', route => route.fulfill({ status: 503, body: 'down' }));
    await page.goto('./iran-conflict/?lat=33.3&lon=44.4&zoom=6');
    const map = page.locator('.leaflet-container:visible').first();
    await expect(map).toBeVisible({ timeout: 30_000 });
    await map.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await map.click({ button: 'right', position: { x: 300, y: 200 } });
    const panel = page.getByTestId('dossier-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(/geocoder|geocodificador/i, { timeout: 15_000 });
    await expect(panel).toContainText(/Nearby|cercanos/i);
  });

  test('right-click on the homepage globe opens the dossier and closes the alerts panel', async ({ page }) => {
    // This used to right-click the fixed centre of the canvas and failed about
    // two runs in three: the centre is wherever the camera happens to be, and
    // GlobePanel only forwards right-clicks that reach the sphere or a country
    // polygon. A hub point, an event point, a ring or a live "unverified
    // candidate" pin from public/_hourly/alerts.json sitting there swallowed
    // the click, so the result depended on the day's data. Now the camera is
    // aimed at an empty spot through the dev-only hook and the click lands on
    // that spot's screen position. Event points are real, changing data, so
    // they are emptied too; what remains (hubs, rings, arcs, pins) sits at
    // tracker locations, the nearest of them about 40 degrees away.
    await page.route('**/api/event-points.json', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    await page.goto('./map/', { waitUntil: 'load' });
    await waitForCommandCenter(page);
    const globe = page.getByTestId('globe-canvas-wrap').locator('canvas').first();
    await expect(globe).toBeVisible({ timeout: 120_000 });
    // Broadcast fly-tos would move the camera after it is aimed, and turning
    // broadcast off re-enables auto-rotation — so aim only after this.
    await disableBroadcast(page);
    await page.getByTestId('alerts-toggle').click();
    await expect(page.getByTestId('alerts-panel')).toBeVisible();

    const target = await aimGlobeAt(page, POINT_NEMO);
    // Fail with what is in the way rather than a 15 s timeout on the panel.
    expect(target.hit, `the right-click would land on ${target.hit}, not the globe`).toBe('canvas');
    // globe.gl (three-render-objects) does not raycast at click time: a click
    // goes to the object its render loop last hovered, a raycast it runs at
    // most every 50 ms, read one frame after pointerup. A pointer that jumps
    // from the alerts toggle onto the globe and clicks at once can be judged
    // by the hover of where it was, a background right-click that opens
    // nothing (1 run in ~40, PR #750). Hover the spot first, long enough for
    // a fresh raycast there.
    await page.mouse.move(target.x, target.y);
    await page.evaluate(() => new Promise(r => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), 120)));
    await page.mouse.click(target.x, target.y, { button: 'right' });

    const panel = page.getByTestId('dossier-panel');
    await expect(panel).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('alerts-panel')).toHaveCount(0);
    await expect(page.getByTestId('dossier-title')).not.toHaveText('', { timeout: 15_000 });
    // The dossier is for the point that was clicked, not just any point.
    const coords = (await panel.locator('.dossier-coords').textContent()) ?? '';
    const [lat, lon] = coords.split(/[,·]/).map(Number);
    expect(Math.abs(lat - POINT_NEMO.lat), coords).toBeLessThan(2);
    expect(Math.abs(lon - POINT_NEMO.lng), coords).toBeLessThan(2);
  });
});

/** The oceanic pole of inaccessibility: as far from any land, and so any tracker, as the globe gets. */
const POINT_NEMO = { lat: -48.88, lng: -123.39 };

/**
 * Points the homepage globe at `spot` with auto-rotation off and returns that
 * spot's viewport position, plus what the browser would hit there.
 * Needs `window.__watchboardGlobe`, which GlobePanel sets on the dev server only.
 */
async function aimGlobeAt(page: Page, spot: { lat: number; lng: number }): Promise<{ x: number; y: number; hit: string }> {
  await page.waitForFunction(() => Boolean((window as any).__watchboardGlobe), null, { timeout: 60_000 });
  return page.evaluate(async ({ lat, lng }) => {
    const g = (window as any).__watchboardGlobe;
    const controls = g.controls();
    if (controls) controls.autoRotate = false;
    g.pointOfView({ lat, lng, altitude: 2.2 }, 0);
    // Two frames: one for the controls to apply the move, one to render it.
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const canvas: HTMLCanvasElement = g.renderer().domElement;
    const rect = canvas.getBoundingClientRect();
    const local = g.getScreenCoords(lat, lng);
    const x = rect.left + local.x;
    const y = rect.top + local.y;
    const el = document.elementFromPoint(x, y);
    const hit = el === canvas ? 'canvas' : el ? `${el.tagName.toLowerCase()}.${(el as HTMLElement).className}` : 'nothing';
    return { x, y, hit };
  }, spot);
}
