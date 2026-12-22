import { test, expect, type Page } from '@playwright/test';
import { TOUR_DONE, disableBroadcast, waitForCommandCenter } from './helpers/hydration';

// Plan F3 (homepage globe): trackers that share a place are one marker with
// a counter that lists them; the selected tracker's own places are the only
// event dots; unverified candidates at one place are one pin in the colour
// of the worst severity. Needs `window.__watchboardGlobe` (dev server only).

async function aim(page: Page, lat: number, lng: number, altitude: number): Promise<void> {
  await page.waitForFunction(() => Boolean((window as any).__watchboardGlobe), null, { timeout: 60_000 });
  await page.evaluate(async ({ lat, lng, altitude }) => {
    const g = (window as any).__watchboardGlobe;
    const controls = g.controls();
    // The damping would carry the last turn on for dozens of frames: on a slow
    // runner the pins kept moving for longer than a click waits for one to be still.
    if (controls) { controls.autoRotate = false; controls.enableDamping = false; }
    g.pointOfView({ lat, lng, altitude }, 0);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, { lat, lng, altitude });
  // The markers are grouped again for the new altitude once React has drawn it.
  const groups = () => page.evaluate(() => (window as any).__watchboardGlobe.pointsData().length as number);
  let last = -1;
  await expect.poll(async () => { const n = await groups(); const same = n === last; last = n; return same; }, { intervals: [500], timeout: 30_000 }).toBe(true);
}

const globePoints = (page: Page) => page.evaluate(() => {
  const pts: Array<{ type: string; slug: string; members?: string[] }> = (window as any).__watchboardGlobe.pointsData();
  return {
    events: pts.filter(p => p.type === 'event').map(p => p.slug),
    hubs: pts.filter(p => p.type === 'hub').map(p => p.members ?? [p.slug]),
  };
});

test.describe('Homepage globe markers', () => {
  test.beforeEach(async ({ page }) => { await page.addInitScript(TOUR_DONE); });

  test('a shared place is one marker whose list selects a tracker', async ({ page }) => {
    await page.goto('./#map', { waitUntil: 'load' });
    await waitForCommandCenter(page);
    await disableBroadcast(page);
    await aim(page, 19.4, -99.1, 1.2);

    // Nothing selected: no event dots at all (there were ~2,500).
    const before = await globePoints(page);
    expect(before.events).toHaveLength(0);
    // Every tracker sits on exactly one marker.
    const all = before.hubs.flat();
    expect(new Set(all).size).toBe(all.length);
    const mexico = before.hubs.find(m => m.includes('sheinbaum-presidency'));
    expect(mexico?.length).toBeGreaterThan(1);

    const cluster = page.locator('.cc-cluster').filter({ has: page.locator('[data-slug="sheinbaum-presidency"]') });
    const counter = cluster.getByTestId('globe-cluster');
    await expect(counter).toHaveAttribute('aria-expanded', 'false');
    await expect(counter).toHaveAttribute('aria-label', new RegExp(`${mexico!.length} trackers`));
    await counter.click();
    await expect(counter).toHaveAttribute('aria-expanded', 'true');
    const items = cluster.locator('.cc-cluster-item');
    await expect(items).toHaveCount(mexico!.length);

    await cluster.locator('.cc-cluster-item[data-slug="sheinbaum-presidency"]').click();
    await expect(page.getByTestId('globe-reticle-selected')).toContainText('Sheinbaum');
    await expect.poll(async () => (await globePoints(page)).events.length, { timeout: 15_000 }).toBeGreaterThan(0);
    const after = await globePoints(page);
    expect(after.events.length).toBeLessThanOrEqual(20);
    expect(new Set(after.events)).toEqual(new Set(['sheinbaum-presidency']));
  });

  test('no counter covers another, however late the machine draws them', async ({ page }) => {
    // On a phone the globe is small and its groups close. The counters used to
    // be placed 60 ms after asking for them; a slow machine had not drawn them
    // yet, and with a still camera nothing placed them again.
    await page.setViewportSize({ width: 390, height: 664 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('./#map', { waitUntil: 'load' });
    await aim(page, 31, 35, 1.95);
    await expect.poll(() => page.locator('.cc-cluster').count(), { timeout: 30_000 }).toBeGreaterThan(4);
    // Nothing else left to place them: the last regrouping of the page load is over.
    await page.waitForTimeout(2_000);
    // The late machine, without waiting for one: the camera is still, and the
    // globe puts its counters in the page after everything else has finished.
    await page.evaluate(() => {
      const wraps = [...document.querySelectorAll<HTMLElement>('.cc-cluster')];
      for (const el of wraps) el.classList.remove('cc-cluster--crowded');
      const last = wraps.at(-1)!;
      last.parentElement!.append(last);
    });
    const nearest = () => page.evaluate(() => {
      const at = [...document.querySelectorAll<HTMLElement>('.cc-cluster-count')]
        .filter((el) => getComputedStyle(el).visibility === 'visible' && getComputedStyle(el.parentElement!).display !== 'none')
        .map((el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      const gaps = at.flatMap((a, i) => at.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y)));
      return at.length > 1 ? Math.min(...gaps) : -1;
    });
    await expect.poll(nearest, { timeout: 15_000 }).toBeGreaterThanOrEqual(24);
  });

  test('unverified candidates at one place merge into one pin of the worst severity', async ({ page }) => {
    const now = Date.now();
    const entry = (id: string, severity: string, minutes: number) => ({
      id, timestamp: new Date(now - minutes * 60_000).toISOString(), tracker: 'ukraine-war',
      title: `Fixture ${id}: explosion reported in Kharkiv`, url: `https://example.test/${id}`, source: 'reuters',
      sourceTier: 2, score: 0.9, severity, decision: 'update', feedOrigin: 'rss', scanType: 'light',
      geo: { lat: 49.99, lon: 36.23, place: 'Kharkiv', method: 'gazetteer' },
    });
    const fixture = {
      version: 1, generated: new Date(now - 5 * 60_000).toISOString(), windowHours: 72,
      entries: [entry('m1', 'high', 10), entry('m2', 'critical', 20)],
    };
    await page.route('**/_hourly/alerts.json', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) }));
    await page.goto('./#map', { waitUntil: 'load' });
    await waitForCommandCenter(page);
    await disableBroadcast(page);
    await aim(page, 49.99, 36.23, 1.6);

    const pins = page.locator('.cc-pending-pin');
    await expect(pins).toHaveCount(1, { timeout: 60_000 });
    await expect(pins).toHaveAttribute('data-count', '2');
    await expect(pins).toHaveAttribute('data-severity', 'critical');
    await expect(pins).toHaveAttribute('title', /×2/);

    // The click selects the candidate's tracker and the globe behind the
    // pin does not take it back a frame later.
    await pins.click();
    await expect(page.getByTestId('globe-reticle-selected')).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page.getByTestId('globe-reticle-selected')).toBeVisible();
  });
});
