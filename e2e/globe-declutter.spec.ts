import { test, expect, devices } from '@playwright/test';

/**
 * Audit F3 on the tracker globe: less on screen, and what is there says
 * what it is. The point and overlay labels' placement is canvas work that
 * the unit tests of map-declutter.ts and globe-label-size.ts cover; this
 * checks the chrome around it.
 */
const TOUR_DONE = JSON.stringify({ completed: true, completedAt: '2026-01-01T00:00:00.000Z', replayCount: 0 });

test.beforeEach(async ({ page }) => {
  await page.addInitScript((v) => {
    localStorage.setItem('watchboard-tour-desktop-v1', v);
    localStorage.setItem('watchboard-tour-mobile-v1', v);
  }, TOUR_DONE);
});

test.describe('Tracker globe chrome (desktop)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('coordinates are off until asked for, KPIs are one line each, Intel is one button', async ({ page }) => {
    await page.goto('./iran-conflict/globe/');
    await expect(page.locator('.globe-toolbar')).toBeVisible({ timeout: 45_000 });

    // The MGRS/DMS readout and the altitude/sun block are hidden by default.
    await expect(page.locator('.hud-bottom-left')).toHaveCount(0);
    // "NORMAL" said nothing: the sensor look is named only when one is on.
    await expect(page.locator('.hud-mode-label')).toHaveCount(0);

    await page.locator('.globe-toolbar-icon[title="Camera and readouts"]').click();
    const coords = page.getByTestId('globe-coords-toggle');
    await expect(coords).toHaveAttribute('aria-pressed', 'false');
    await coords.click();
    await expect(coords).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.hud-bottom-left')).toBeVisible();

    // One line per KPI chip, with the whole value and its date in the tooltip.
    const chips = page.locator('.globe-kpi');
    await expect(chips.first()).toBeVisible();
    const n = await chips.count();
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(4);
    for (let i = 0; i < n; i++) {
      const chip = chips.nth(i);
      const box = await chip.boundingBox();
      expect(box!.height).toBeLessThan(32);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(await chip.getAttribute('title')).toMatch(/: /);
    }

    // A single Intel control (no "Intel" pill wrapping the feed's own button).
    const intel = page.getByTestId('globe-intel-toggle');
    await expect(intel).toHaveCount(1);
    await expect(page.getByRole('button', { name: /Expand Events panel/ })).toHaveCount(0);
    await intel.click();
    await expect(page.locator('.globe-events-panel')).toBeVisible();
  });

  test('a neutral tracker shows its KPI chips inside the screen and no stray controls', async ({ page }) => {
    await page.goto('./mrna-revolution/globe/');
    await expect(page.locator('.globe-toolbar')).toBeVisible({ timeout: 45_000 });
    const chips = page.locator('.globe-kpi');
    await expect(chips.first()).toBeVisible();
    for (let i = 0; i < await chips.count(); i++) {
      const box = await chips.nth(i).boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
    }
    // The toolbar no longer sits in a collapsible panel with an unlabelled arrow.
    await expect(page.getByRole('button', { name: /Collapse Controls panel/ })).toHaveCount(0);
    // No military HUD and no sensor looks on a neutral tracker, and the
    // toolbar does not promise one (plan F5).
    const toolbar = page.locator('.globe-toolbar-icons');
    await expect(toolbar.getByRole('button', { name: 'Camera', exact: true })).toHaveAttribute('aria-expanded', 'false');
    await expect(toolbar.getByRole('button', { name: /readouts/ })).toHaveCount(0);
    await expect(toolbar.getByRole('button', { name: /^Look$/ })).toHaveCount(0);
  });
});

test.describe('The globe tells the truth (plan 3.5)', () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test('the guided tour starts at its first stop, advances and ends', async ({ page }) => {
    // Playing on its own needs the motion preference on.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('./ukraine-war/globe/');
    const tour = page.getByRole('button', { name: 'Guided tour', exact: true });
    await expect(tour).toBeVisible({ timeout: 45_000 });
    await tour.click();
    const count = page.getByTestId('replay-count');
    await expect(count).toHaveText(/^1 of \d+$/);
    await expect(count).toHaveText(/^2 of \d+$/, { timeout: 20_000 });
    await page.getByTestId('replay-close').click();
    await expect(page.getByTestId('replay-bar')).toHaveCount(0);
    await expect(tour).toHaveAttribute('aria-pressed', 'false');
  });

  test('clocks give the hour of their city, today', async ({ page }) => {
    await page.goto('./ukraine-war/globe/');
    const clock = page.locator('.utl-clock', { hasText: 'Kyiv' });
    await expect(clock).toBeVisible({ timeout: 45_000 });
    const kyiv = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit' }).format(Date.now());
    await expect.poll(async () => (await clock.innerText()).replace(/^Kyiv\s+/, '') === kyiv()).toBe(true);
  });

  test('Artemis: the events can be read, and nothing is invented outside the flight', async ({ page }) => {
    await page.goto('./artemis-2/globe/?date=2026-04-02');
    const bar = page.locator('.mission-bar-now');
    await expect(bar).toContainText('Altitude no data', { timeout: 60_000 });
    await expect(bar).toContainText('Speed no data');
    await page.getByTestId('globe-intel-toggle').click();
    const panel = page.locator('.globe-events-panel');
    await expect(panel).toBeVisible();
    await expect(page.locator('.mission-figures')).toHaveCount(0);
    expect((await panel.boundingBox())!.height).toBeGreaterThan(200);

    // After the mission, "Follow it" goes to the Pacific off San Diego.
    await page.goto('./artemis-2/globe/');
    await page.getByRole('button', { name: 'Follow it' }).click({ timeout: 60_000 });
    await expect.poll(() => Number(new URL(page.url()).searchParams.get('lon')), { timeout: 20_000 }).toBeCloseTo(-117.8, 0);
    expect(Number(new URL(page.url()).searchParams.get('lat'))).toBeCloseTo(32.3, 0);
  });

  test('no radio towers are offered where nobody has mapped one', async ({ page }) => {
    await page.goto('./yemen-conflict/globe/');
    await page.getByRole('button', { name: 'Layers', exact: true }).click({ timeout: 45_000 });
    const layers = page.locator('.globe-toolbar-flyout');
    await expect(layers.getByText('Radio stations')).toBeVisible();
    await expect(layers.getByText('Radio towers')).toHaveCount(0);
  });
});

test.describe('Tracker globe chrome (phone)', () => {
  const { defaultBrowserType: _ignored, ...iphone } = devices['iPhone 13'];
  test.use(iphone);

  test('the sheet opens low and the page links stay clear of it', async ({ page }) => {
    await page.goto('./iran-conflict/globe/');
    const sheet = page.locator('.globe-mobile-sheet');
    await expect(sheet).toBeVisible({ timeout: 45_000 });
    await expect(sheet).toHaveAttribute('data-sheet-state', 'peek');

    const back = page.locator('.globe-back-link');
    await expect(back).toBeVisible();
    const link = (await back.boundingBox())!;
    const tabs = (await page.locator('.mobile-sheet-tabs').boundingBox())!;
    // The links sit near the top, well above the sheet's tab bar.
    expect(link.y + link.height).toBeLessThan(tabs.y);
    expect(link.y).toBeLessThan(160);
  });
});
