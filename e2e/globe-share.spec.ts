import { test, expect } from '@playwright/test';

/**
 * E1 acceptance: a globe URL with camera + layers reproduces that view, and
 * the URL is rewritten from the real camera after it settles. Because the
 * writer round-trips through Cesium's camera, the parameters coming back
 * prove the camera actually landed there (within rounding), which is the
 * regression the plan guards against: a share link that silently drops
 * its location.
 */
test.describe('Globe shareable view state', () => {
  test('restores camera and layers from the URL and keeps them in sync', async ({ page }) => {
    await page.goto('./iran-conflict/globe/?lat=33.3&lon=44.4&alt=250000&heading=90&pitch=-45&layers=flights,quakes');

    await expect(page.locator('.globe-toolbar')).toBeVisible({ timeout: 45_000 });

    // A live tracker's link carries no date until the reader moves the time
    // (plan F4): picking a window adds `from`, which the navigation URL did
    // not carry. That is the real readiness gate of the writer.
    await page.locator('.globe-slot--bottom [data-preset="30d"]').click();
    await page.waitForFunction(() => new URLSearchParams(location.search).has('from'), null, { timeout: 45_000 });
    await page.waitForTimeout(800);

    const params = new URLSearchParams(new URL(page.url()).search);
    const lat = Number(params.get('lat'));
    const lon = Number(params.get('lon'));
    const alt = Number(params.get('alt'));
    expect(Math.abs(lat - 33.3)).toBeLessThan(0.34);   // 1 %
    expect(Math.abs(lon - 44.4)).toBeLessThan(0.45);
    expect(Math.abs(alt - 250_000) / 250_000).toBeLessThan(0.05);
    expect(params.get('layers')).toBe('flights,quakes');
    expect(params.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // The window ends today: no `date`, so the link opens on the day it is read.
    expect(params.has('date')).toBe(false);
  });

  test('a past window keeps its dates in the link', async ({ page }) => {
    await page.goto('./iran-conflict/globe/?from=2026-03-01&date=2026-03-10');
    await expect(page.locator('.globe-toolbar')).toBeVisible({ timeout: 45_000 });
    await page.waitForFunction(() => new URLSearchParams(location.search).has('lat'), null, { timeout: 45_000 });
    const params = new URLSearchParams(new URL(page.url()).search);
    expect(params.get('from')).toBe('2026-03-01');
    expect(params.get('date')).toBe('2026-03-10');
  });

  test('a category turned off stays off in the link', async ({ page }) => {
    await page.goto('./iran-conflict/globe/?hide=strike');
    await page.getByRole('button', { name: 'Filters', exact: true }).click({ timeout: 45_000 });
    const filters = page.locator('.globe-toolbar-flyout [data-cat]');
    await expect(page.locator('.globe-toolbar-flyout [data-cat="strike"]')).toHaveAttribute('aria-pressed', 'false');
    const other = filters.and(page.locator('[aria-pressed="true"]')).first();
    const id = await other.getAttribute('data-cat');
    await other.click();
    await page.waitForFunction((c) => new URLSearchParams(location.search).get('hide')?.split(',').sort().join() === ['strike', c].sort().join(), id, { timeout: 20_000 });
    // The hollow marks are explained where the shapes are.
    await expect(page.locator('.globe-toolbar-flyout')).toContainText('Hollow mark: approximate place');
  });

  test('a broken parameter does not break the page', async ({ page }) => {
    await page.goto('./iran-conflict/globe/?lat=abc&lon=999&layers=bogus');
    await expect(page.locator('.globe-toolbar')).toBeVisible({ timeout: 45_000 });
    // The writer replaced 'abc' with the real camera.
    await page.waitForFunction(() => Number.isFinite(Number(new URLSearchParams(location.search).get('lat'))), null, { timeout: 45_000 });
    await page.waitForTimeout(800);
    const params = new URLSearchParams(new URL(page.url()).search);
    // The writer replaced the junk with the real camera and dropped the unknown layer.
    expect(Number.isFinite(Number(params.get('lat')))).toBe(true);
    expect(params.get('layers') ?? '').not.toContain('bogus');
  });
});
