import { test, expect, type Page } from '@playwright/test';
import { waitForCommandCenter } from './helpers/hydration';

/**
 * The guided tour of the map opens only when the reader asks for it (plan
 * 1.5): the ? panel on desktop, the replay button of the stories on a phone.
 * Once open it is one dialog that keeps the keyboard (A11Y-01).
 */

const FEEDS = async (page: Page) => {
  // Keep the homepage off the network-dependent feeds.
  await page.route('**/_hourly/alerts.json', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 1, generated: new Date().toISOString(), windowHours: 72, entries: [] }) }));
};

async function activeInfo(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return {
      text: (el?.textContent ?? '').trim(),
      tag: el?.tagName ?? '',
      className: typeof el?.className === 'string' ? el.className : '',
      inTourDialog: !!el?.closest('[data-testid="tour-dialog"]'),
    };
  });
}

test.describe('Onboarding tour accessibility (desktop)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test.beforeEach(async ({ page }) => {
    await FEEDS(page);
  });

  /** Opens the tour from the help panel, as a reader would. */
  async function openTour(page: Page) {
    await page.goto('./map/', { waitUntil: 'load' });
    await waitForCommandCenter(page);
    await page.getByTestId('help-toggle').click();
    await page.getByRole('button', { name: /Guide to the map/ }).click();
    await expect(page.getByTestId('tour-invite')).toBeVisible();
  }

  test('first visit: nothing opens by itself, and the first Tab is the skip link', async ({ page }) => {
    await page.goto('./map/', { waitUntil: 'load' });
    await waitForCommandCenter(page);
    await expect(page.getByTestId('tour-invite')).toHaveCount(0);
    await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
    await expect(page.locator('[inert]')).toHaveCount(0);
    await page.goto('./', { waitUntil: 'load' });
    await page.keyboard.press('Tab');
    expect((await activeInfo(page)).className).toContain('skip-link');
  });

  test('the help button offers the tour; its first step does not block the page', async ({ page }) => {
    await openTour(page);
    await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
    await expect(page.locator('[inert]')).toHaveCount(0);
  });

  test('taking the tour: one modal, Tab cycles over its buttons, page behind inert', async ({ page }) => {
    await openTour(page);
    await page.getByTestId('tour-invite').getByRole('button').last().click();

    const dialog = page.getByTestId('tour-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.locator('[aria-modal="true"]')).toHaveCount(1);
    // Labelled by its own visible title.
    const labelledBy = await dialog.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    await expect(page.locator(`[id="${labelledBy}"]`)).toBeVisible();

    // The page behind is out of reach.
    const searchInert = await page.locator('.cc-search-input').first().evaluate(el => !!el.closest('[inert]'));
    expect(searchInert).toBe(true);

    // Tab and Shift+Tab stay inside and visit every button, Skip included.
    const visited = new Set<string>();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      const info = await activeInfo(page);
      expect(info.inTourDialog, `Tab #${i + 1} left the dialog (on ${info.tag} "${info.text}")`).toBe(true);
      visited.add(info.text);
    }
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Shift+Tab');
      expect((await activeInfo(page)).inTourDialog).toBe(true);
    }
    expect(visited.size).toBeGreaterThanOrEqual(2);
    expect([...visited].some(t => /skip/i.test(t))).toBe(true);

    // Escape ends the tour and gives the page back.
    await page.keyboard.press('Escape');
    await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
    await expect(page.locator('[inert]')).toHaveCount(0);
  });
});

test.describe('Onboarding tour accessibility (mobile)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('one bottom-sheet dialog, Tab stays in it, nothing floats over it', async ({ page }) => {
    await FEEDS(page);
    await page.goto('./map/', { waitUntil: 'load' });
    await expect(page.getByTestId('mobile-tab-live')).toBeVisible({ timeout: 90_000 });
    const dialog = page.getByTestId('tour-dialog');
    await expect(dialog).toHaveCount(0);
    await page.getByTestId('help-toggle').click();
    await page.getByRole('button', { name: /Guide to the map/ }).click();
    await expect(dialog).toBeVisible();
    await expect(page.locator('[aria-modal="true"]')).toHaveCount(1);
    await expect(page.getByTestId('tour-invite')).toHaveCount(0);

    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      expect((await activeInfo(page)).inTourDialog).toBe(true);
    }

    // The feedback button and friends used to sit on top of the sheet.
    for (const name of [/next|siguiente/i, /skip|saltar/i]) {
      const button = dialog.getByRole('button', { name });
      // Polled: hydration re-renders the carousel once right after the sheet
      // appears; a covering element would still be there after it settles.
      await expect.poll(() => button.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        // `astro dev` draws its own toolbar over the bottom of the page; it
        // does not exist in the built site.
        if (hit?.closest('astro-dev-toolbar')) return true;
        return !!hit && el.contains(hit);
      }), { timeout: 5_000 }).toBe(true);
    }
  });
});
