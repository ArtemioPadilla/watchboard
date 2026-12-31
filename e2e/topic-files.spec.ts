import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/** What a reader takes from a topic (plan 10.4): spreadsheets, and the page on paper. */
test.describe('a topic to take away', () => {
  test('the figures and the events come as spreadsheets', async ({ page }) => {
    await page.goto('./sudan-conflict/');
    for (const [kind, first] of [['figures', 'figure,value,change,data_date,last_checked,source,source_url'], ['events', 'date,title,detail,type,status']] as const) {
      const [file] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-file="${kind}"]`).click()]);
      expect(file.suggestedFilename()).toBe(`watchboard-sudan-conflict-${kind}.csv`);
      const text = readFileSync(await file.path(), 'utf8');
      expect(text.startsWith(`\uFEFF${first}`)).toBe(true);
      expect(text.split('\r\n').length).toBeGreaterThan(4);
    }
  });

  test('on paper every fold is open and every chapter is there, and afterwards the page is as it was', async ({ page }) => {
    await page.goto('./es/world-war-2/');
    // The chapters' own list, which may load meanwhile, is hidden on paper and stays as it is.
    const closed = () => page.locator('main details:not([open])').evaluateAll((all) => all.filter((d) => !d.closest('.chap')).length);
    const folded = await closed();
    expect(folded).toBeGreaterThan(0);
    await page.waitForLoadState('load');
    await page.emulateMedia({ media: 'print' });
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    expect(await page.locator('.print-chapters h3').count()).toBeGreaterThan(5);
    expect(await closed()).toBe(0);
    await expect(page.locator('#sec-map')).toBeHidden();
    await expect(page.locator('.sh')).toBeHidden();
    await expect(page.locator('.print-only')).toContainText('/es/world-war-2/');
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('h1')!).color)).toBe('rgb(0, 0, 0)');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator('.print-chapters')).toHaveCount(0);
    expect(await closed()).toBe(folded);
  });

  test('with the data saver on, the map waits to be asked for', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '4g' } }));
    const asked: string[] = [];
    page.on('request', (r) => { if (/\/api\/data\//.test(r.url())) asked.push(r.url()); });
    await page.goto('./sudan-conflict/');
    const map = page.getByTestId('topic-map');
    await map.scrollIntoViewIfNeeded();
    const button = map.getByRole('button', { name: 'Load the map' });
    await expect(button).toBeVisible();
    await button.click();
    await expect(map.locator('.leaflet-container')).toBeVisible({ timeout: 30_000 });
    expect(asked.length).toBeGreaterThan(0);
  });
});
