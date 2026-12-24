import { expect, type Page } from '@playwright/test';

/**
 * The homepage CommandCenter is the island of the map's page
 * (`./map/`, `./es/mapa/`): its HTML (including
 * the alerts toggle) is server-rendered, so a click right after `load` can
 * land before React attaches any handler and silently do nothing. On a
 * loaded CI runner that race is lost every time. Astro removes the `ssr`
 * attribute from `<astro-island>` once the component has hydrated, which is
 * the one signal that the handlers exist.
 */
export async function waitForCommandCenter(page: Page, timeout = 90_000): Promise<void> {
  await expect(page.locator('astro-island:not([ssr]) .cc-search-input').first()).toBeVisible({ timeout });
}

/**
 * The /roadmap board is a `client:load` island, so its view-mode tabs exist in
 * the server-rendered HTML before React attaches any handler — a click in that
 * window is swallowed and the view never changes. That is what made
 * `roadmap.spec.ts` flaky on its very first two CI runs while passing six times
 * in a row locally: the loaded runner loses the race, my machine does not.
 *
 * Same signal as waitForCommandCenter: Astro drops the `ssr` attribute from
 * `<astro-island>` once the component has hydrated.
 */
export async function waitForRoadmapBoard(page: Page, timeout = 90_000): Promise<void> {
  await expect(page.locator('astro-island:not([ssr]) .rm-view-toggle').first()).toBeVisible({ timeout });
}

// Mark the first-visit tour done before the page scripts run (same keys as
// src/lib/onboarding.ts). Since plan 1.5 the tour no longer opens by itself;
// this keeps a test the same whatever a later change decides.
export const TOUR_DONE = () => {
  const done = JSON.stringify({ completed: true, completedAt: '2026-01-01T00:00:00.000Z', replayCount: 0 });
  localStorage.setItem('watchboard-tour-desktop-v1', done);
  localStorage.setItem('watchboard-tour-mobile-v1', done);
};

/**
 * Stops the tour of the globe and closes its card.
 *
 * The tour flies from topic to topic and keeps the globe turning, so anything
 * that clicks a fixed point on the canvas is racing the camera: by the time
 * the click lands, the sphere may no longer be under that point and the
 * handler never fires. That is what made `dossier.spec.ts` right-click flaky —
 * three failures and three passing re-runs of identical code in one day.
 *
 * Verifies rather than assumes: the button has to say it is paused.
 */
export async function disableBroadcast(page: Page): Promise<void> {
  const toggle = page.getByTestId('tour-toggle');
  if ((await toggle.count()) === 0) return; // a phone has no tour
  if ((await toggle.getAttribute('data-paused')) === null) await page.keyboard.press('b');
  await expect(toggle).toHaveAttribute('data-paused', 'true', { timeout: 10_000 });
  const close = page.locator('.broadcast-lt-close');
  if (await close.count()) await close.click();
  await expect(page.getByTestId('tour-card')).toHaveCount(0);
}
