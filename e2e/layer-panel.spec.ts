import { test, expect } from '@playwright/test';

const TOUR_DONE = () => {
  try {
    localStorage.setItem('watchboard-tour-desktop-v1', 'done');
    localStorage.setItem('watchboard-tour-mobile-v1', 'done');
  } catch { /* storage blocked */ }
};

// Plan F2: the layer panel is split into "from this tracker", "live" and
// "reference", and every layer says where its data comes from and how old
// it is — the March no-fly zones say they are from March.
test.describe('2D layer panel groups', () => {
  test.beforeEach(async ({ page }) => { await page.addInitScript(TOUR_DONE); });

  test('iran-conflict: dated snapshots sit in the tracker group and say their date', async ({ page }) => {
    await page.goto('./iran-conflict/#map');
    const map = page.locator('.leaflet-container:visible').first();
    await expect(map).toBeVisible({ timeout: 30_000 });
    await page.locator('.map-layers-toggle:visible').first().click();
    const panel = page.locator('.map-layers-panel:visible').first();

    await expect(panel.locator('.map-layers-group')).toHaveCount(3);
    const tracker = panel.locator('.map-layers-group[data-group="tracker"]');
    const nfzRow = tracker.locator('.map-layer-row', { has: page.locator('[data-layer="noFlyZones"]') });
    await expect(nfzRow.locator('[data-layer-date="2026-03-01"]')).toBeVisible();
    await expect(panel.locator('.map-layers-group[data-group="live"] [data-layer="earthquakes"]')).toBeVisible();
    await expect(panel.locator('.map-layers-group[data-group="reference"] [data-layer="terminator"]')).toBeVisible();

    const info = nfzRow.locator('.layer-info-btn');
    await info.click();
    await expect(info).toHaveAttribute('aria-expanded', 'true');
    const note = nfzRow.locator('.layer-info');
    await expect(note).toContainText('2026');
    await expect(note).toContainText('NOTAM');
    await expect(note).toHaveAttribute('data-origin', 'snapshot');
  });

  test('a neutral tracker offers no snapshots, flights or fact cards', async ({ page }) => {
    await page.goto('./usmca-trade-rupture/#map');
    await expect(page.locator('.leaflet-container:visible').first()).toBeVisible({ timeout: 30_000 });
    await page.locator('.map-layers-toggle:visible').first().click();
    const panel = page.locator('.map-layers-panel:visible').first();
    await expect(panel.locator('.map-layers-group[data-group="live"]')).toBeVisible();
    await expect(panel.locator('.map-layers-group[data-group="tracker"]')).toHaveCount(0);
    await expect(panel.locator('[data-layer="flights"]')).toHaveCount(0);
    await expect(panel.locator('[data-layer="noFlyZones"]')).toHaveCount(0);
  });

  test('the Spanish page names the groups in Spanish', async ({ page }) => {
    await page.goto('./es/iran-conflict/#map');
    await expect(page.locator('.leaflet-container:visible').first()).toBeVisible({ timeout: 30_000 });
    await page.locator('.map-layers-toggle:visible').first().click();
    const panel = page.locator('.map-layers-panel:visible').first();
    await expect(panel.locator('.map-layers-group[data-group="tracker"] .map-layers-group-title')).toHaveText(/De este tema/i);
    await expect(panel.locator('.map-layers-group[data-group="live"] .map-layers-group-title')).toHaveText(/En vivo/i);
    await expect(panel.locator('[data-layer="noFlyZones"]')).toContainText('Zonas de exclusión aérea');
  });
});
