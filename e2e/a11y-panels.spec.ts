import { test, expect, type Page } from '@playwright/test';
import { TOUR_DONE, waitForCommandCenter } from './helpers/hydration';

/**
 * A11Y-02: the alerts and dossier panels move focus in when they open and
 * hand it back when they close, and the dossier can be opened without a
 * mouse. Before: focus stayed on <body> when a panel opened (Tab walked the
 * page behind), was not returned on close, and the dossier only opened on
 * right-click, long-press or a polygon click.
 */

const ALERTS = {
  version: 1,
  generated: new Date(Date.now() - 5 * 60_000).toISOString(),
  windowHours: 72,
  entries: [
    {
      id: 'a1', timestamp: new Date(Date.now() - 10 * 60_000).toISOString(), tracker: 'iran-conflict',
      title: 'Fixture: strike reported near Isfahan', url: 'https://example.test/a1', source: 'reuters',
      sourceTier: 2, score: 0.95, severity: 'critical', decision: 'update', feedOrigin: 'rss', scanType: 'light',
    },
  ],
};
const NOMINATIM = { display_name: 'Baghdad, Iraq', address: { city: 'Baghdad', country: 'Iraq', country_code: 'iq' } };
const WIKIDATA = { results: { bindings: [{ countryLabel: { value: 'Iran' }, capitalLabel: { value: 'Tehran' }, population: { value: '89000000' } }] } };
const WIKI = { title: 'Iran', extract: 'Fixture: a country in West Asia.' };

async function mockProviders(page: Page) {
  await page.route('**/_hourly/alerts.json', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ALERTS) }));
  await page.route('https://nominatim.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(NOMINATIM) }));
  await page.route('https://query.wikidata.org/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(WIKIDATA) }));
  await page.route('https://en.wikipedia.org/api/rest_v1/page/summary/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(WIKI) }));
}

const focusIsIn = (page: Page, testId: string) =>
  page.evaluate((id) => !!document.activeElement?.closest(`[data-testid="${id}"]`), testId);
const focusedTestId = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset?.testid ?? document.activeElement?.tagName);

test.describe('Panel focus management', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await mockProviders(page);
  });

  test('alerts: A moves focus into the panel, Escape returns it to the ⚠ button', async ({ page }) => {
    await page.goto('./map/', { waitUntil: 'load' });
    await waitForCommandCenter(page);

    await page.keyboard.press('a');
    await expect(page.getByTestId('alerts-panel')).toBeVisible();
    await expect.poll(() => focusIsIn(page, 'alerts-panel')).toBe(true);
    // The next Tab walks the panel, not the page behind it.
    await page.keyboard.press('Tab');
    expect(await focusIsIn(page, 'alerts-panel')).toBe(true);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('alerts-panel')).toHaveCount(0);
    await expect.poll(() => focusedTestId(page)).toBe('alerts-toggle');
  });

  test('alerts: opened from the button and closed with ×, focus goes back to the button', async ({ page }) => {
    await page.goto('./map/', { waitUntil: 'load' });
    await waitForCommandCenter(page);

    await page.getByTestId('alerts-toggle').focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => focusIsIn(page, 'alerts-panel')).toBe(true);
    await page.getByTestId('alerts-panel').getByRole('button', { name: /close|cerrar/i }).click();
    await expect.poll(() => focusedTestId(page)).toBe('alerts-toggle');
  });

  test('dossier from the keyboard on the homepage: Enter on a country in the GEO view', async ({ page }) => {
    await page.goto('./map/#geo', { waitUntil: 'load' });
    await waitForCommandCenter(page);

    const region = page.locator('[role="button"][aria-expanded]').filter({ hasText: 'Middle East' }).first();
    await expect(region).toBeVisible();
    await region.focus();
    await page.keyboard.press('Enter');
    await expect(region).toHaveAttribute('aria-expanded', 'true');

    // Countries are the region's next-level buttons; take the first one.
    const country = region.locator('xpath=following-sibling::*[1]').locator('[role="button"]').first();
    await expect(country).toBeVisible();
    const countryLabel = (await country.textContent())?.trim();
    await country.focus();
    await page.keyboard.press('Enter');

    const panel = page.getByTestId('dossier-panel');
    await expect(panel, `Enter on "${countryLabel}" did not open the dossier`).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => focusIsIn(page, 'dossier-panel')).toBe(true);

    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    // Back on the country the visitor came from.
    await expect.poll(() => country.evaluate(el => el === document.activeElement)).toBe(true);
  });

  test('dossier from the keyboard on a tracker map: Shift+Enter on the focused map, which has a name', async ({ page }) => {
    await page.goto('./iran-conflict/?lat=33.3&lon=44.4&zoom=6');
    const map = page.locator('.leaflet-container:visible').first();
    await expect(map).toBeVisible({ timeout: 60_000 });
    await expect(map).toHaveAttribute('aria-keyshortcuts', 'Shift+Enter', { timeout: 30_000 });
    await expect(map).toHaveRole('region');
    await expect(map).toHaveAttribute('aria-label', /^Map: \d+ marks/);
    await map.focus();
    // Enter alone, pressed to find out what this is, opens nothing.
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('dossier-panel')).toHaveCount(0);
    await page.keyboard.press('Shift+Enter');

    const panel = page.getByTestId('dossier-panel');
    await expect(panel).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => focusIsIn(page, 'dossier-panel')).toBe(true);

    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect.poll(() => map.evaluate(el => el === document.activeElement)).toBe(true);
  });
});
