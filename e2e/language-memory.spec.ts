import { expect, test } from '@playwright/test';

test.describe('the language a reader chose', () => {
  test.use({ locale: 'fr-FR' });

  test('the browser chooses nothing; pressing a language does, until another is pressed', async ({ page }) => {
    await page.goto('./');
    await page.waitForTimeout(1500);
    expect(new URL(page.url()).pathname).toBe('/');
    await page.locator('.lang-switch a[hreflang="es"]').click();
    await page.waitForURL(/\/es\/$/);
    await page.goto('./?utm_source=x');
    await page.waitForURL(/\/es\/\?utm_source=x$/);
    await page.locator('.lang-switch a[hreflang="en"]').click();
    await page.waitForURL((u) => u.pathname === '/');
    await page.goto('./');
    await page.waitForTimeout(1000);
    expect(new URL(page.url()).pathname).toBe('/');
  });

  test('from French, a page in English only has the way back', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('./metrics/');
    await expect(page.locator('.lang-switch')).toBeHidden();
    await page.goto('./fr/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await page.waitForLoadState('load');
    await page.goto('./metrics/');
    await expect(page.locator('.lang-switch a[hreflang="fr"]')).toBeVisible();
    await expect(page.locator('.sh-brand')).toHaveAttribute('href', '/fr/');
  });
});
