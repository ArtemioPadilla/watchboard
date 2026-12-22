import { test, expect } from '@playwright/test';

// Plan E9: generated copy is labelled, claims carry an epistemic status,
// degraded sources are listed (or the block is absent when all is well).
test.describe('Provenance and honesty UI', () => {
  test('the opening text carries a provenance badge, missing provenance is shown not hidden', async ({ page }) => {
    await page.goto('./iran-conflict/');
    const badge = page.locator('.topic-provenance .provenance-badge');
    await expect(badge).toBeVisible();
    const kind = await badge.getAttribute('data-provenance');
    expect(['ai', 'heuristic', 'editorial', 'unknown']).toContain(kind);
    const text = (await badge.textContent())?.trim() ?? '';
    expect(text.length).toBeGreaterThan(0);
    if (kind === 'unknown') expect(text).toMatch(/no provenance recorded/i);
    if (kind === 'ai') expect(text).toMatch(/^AI/);
    await expect(badge).toHaveAttribute('title', /Provenance/);
  });

  // E6-01 / E6-02: the AI label links the methodology, and the footer links
  // both trust pages, which exist in English and Spanish.
  test('the AI label and the footer lead to the methodology and corrections pages', async ({ page }) => {
    await page.goto('./iran-conflict/');
    await expect(page.locator('.topic-provenance .ai-label a')).toHaveAttribute('href', /\/methodology\/$/);
    await expect(page.locator('footer [data-footer-link="methodology"]')).toHaveAttribute('href', /\/methodology\/$/);
    await expect(page.locator('footer [data-footer-link="corrections"]')).toHaveAttribute('href', /\/corrections\/$/);
    for (const path of ['./methodology/', './es/methodology/', './corrections/', './es/corrections/']) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBeLessThan(400);
      // Scoped to the page: under `astro dev` the dev toolbar adds its own <h1>s.
      await expect(page.locator('#main-content h1')).toBeVisible();
    }
    await page.goto('./methodology/');
    await expect(page.locator('.method-tiers tbody tr')).toHaveCount(4);
  });

  test('every claim shows a status, inferred as contested when the data has none', async ({ page }) => {
    await page.goto('./iran-conflict/');
    const claims = page.locator('#sec-contested .claim-card');
    const n = await claims.count();
    test.skip(n === 0, 'tracker has no claims section');
    for (let i = 0; i < Math.min(n, 5); i++) {
      const card = claims.nth(i);
      const status = await card.getAttribute('data-claim-status');
      expect(['confirmed', 'contested', 'unverifiable', 'retracted']).toContain(status);
      await expect(card.locator('.claim-status')).toHaveText(new RegExp(status!, 'i'));
    }
  });

  test('a digest gap reported by the health file shows the degraded-sources block', async ({ page }) => {
    const health = {
      lastBuild: new Date().toISOString(), healthy: false, digestGaps: ['iran-conflict'],
      trackers: { 'iran-conflict': { lastEvent: '2026-09-06', lastDigest: '2026-09-01', digestGap: 5, lastUpdated: '2026-09-06T00:00:00Z' } },
    };
    await page.route('**/_health/status.json', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(health) }));
    await page.goto('./iran-conflict/');
    const block = page.getByTestId('degraded-sources');
    await expect(block).toBeVisible({ timeout: 30_000 });
    await expect(block.locator('.degraded-summary')).toContainText(/degraded sources/i);
    await block.locator('summary').click();
    const digest = block.locator('.degraded-item[data-layer="digest"]');
    await expect(digest).toBeVisible();
    await expect(digest).toContainText(/gap/i);
    await expect(digest).toContainText(/5 days/);
  });

  test('a healthy tracker with no failing layer shows no degraded-sources block', async ({ page }) => {
    const health = { lastBuild: new Date().toISOString(), healthy: true, digestGaps: [], trackers: { 'iran-conflict': { lastEvent: '2026-09-07', lastDigest: '2026-09-07', digestGap: 0, lastUpdated: '2026-09-07T00:00:00Z' } } };
    await page.route('**/_health/status.json', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(health) }));
    // The map's live layers are off by default, but the page reads the alerts:
    // a build without `_hourly/alerts.json` (CI's has none) answers 404, which is a degraded source.
    const alerts = { version: 1, generated: new Date().toISOString(), windowHours: 72, entries: [] };
    await page.route('**/_hourly/alerts.json', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(alerts) }));
    await page.goto('./iran-conflict/');
    await page.waitForTimeout(2000);
    await expect(page.getByTestId('degraded-sources')).toHaveCount(0);
  });

  test('daily briefing shows provenance next to each digest summary', async ({ page }) => {
    const res = await page.goto('./briefing/');
    test.skip(!res || res.status() >= 400, 'no briefing index');
    const first = page.locator('a[href*="/briefing/20"]').first();
    test.skip(!(await first.count()), 'no briefing days');
    // The click returns when the day's page starts to arrive (~290 KB). Counted
    // before it was parsed there was no digest, and the test skipped itself.
    await first.click();
    await page.waitForURL(/\/briefing\/20\d\d-\d\d-\d\d\/?$/, { waitUntil: 'load' });
    const digest = page.locator('.group-digest');
    test.skip(!(await digest.count()), 'no digest on this day');
    await expect(digest.first().locator('.provenance-badge')).toBeVisible();
  });
});
