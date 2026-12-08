import { test, expect, type Page } from '@playwright/test';
import { TOUR_DONE, waitForCommandCenter } from './helpers/hydration';

/**
 * A11Y-01 (+ F-05): the first-visit tour.
 *
 * Before: on desktop two tours were mounted (the desktop one and the mobile
 * bottom sheet the hidden story carousel rendered anyway), both
 * `aria-modal="true"` with the same `aria-labelledby`, each with a
 * window-level Tab trap. The traps fought over every Tab, so focus stayed on
 * "Take the 30-second tour" for ever and "Skip tour" was unreachable; the
 * page behind stayed in the accessibility tree; and the first visit opened
 * with a full-screen blurred modal over the hero.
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

  test('first visit: an invitation that does not block the page, one tour only', async ({ page }) => {
    await page.goto('./', { waitUntil: 'load' });
    await waitForCommandCenter(page);

    const invite = page.getByTestId('tour-invite');
    await expect(invite).toBeVisible();
    // Not modal, nothing inert, and the mobile sheet is not in the DOM.
    await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
    await expect(page.locator('[inert]')).toHaveCount(0);
    await expect(page.locator('[role="dialog"]').filter({ hasText: /1 \/ 3/ })).toHaveCount(0);

    // The hero (globe) is visible and on top at its centre — not under a backdrop.
    const globe = page.locator('#tour-globe');
    await expect(globe).toBeVisible();
    const onTop = await globe.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && el.contains(hit);
    });
    expect(onTop).toBe(true);

    // Focus is not stolen: the first Tab still reaches the skip link.
    await page.keyboard.press('Tab');
    expect((await activeInfo(page)).className).toContain('skip-link');
  });

  test('taking the tour: one modal, Tab cycles over its buttons, page behind inert', async ({ page }) => {
    await page.goto('./', { waitUntil: 'load' });
    await waitForCommandCenter(page);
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

  test('tour completed: no tour in the DOM and the first Tab is the skip link', async ({ page }) => {
    await page.addInitScript(TOUR_DONE);
    await page.goto('./', { waitUntil: 'load' });
    await waitForCommandCenter(page);
    await expect(page.getByTestId('tour-invite')).toHaveCount(0);
    await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
    await page.keyboard.press('Tab');
    expect((await activeInfo(page)).className).toContain('skip-link');
  });
});

test.describe('Onboarding tour accessibility (mobile)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('one bottom-sheet dialog, Tab stays in it, nothing floats over it', async ({ page }) => {
    await FEEDS(page);
    await page.goto('./', { waitUntil: 'load' });
    const dialog = page.getByTestId('tour-dialog');
    await expect(dialog).toBeVisible({ timeout: 90_000 });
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
