import { test, expect, type Page } from '@playwright/test';

// Fixed data, so the test checks the panel and not what the site did this week.
const DAY = 86_400_000;
const days = Array.from({ length: 110 }, (_, i) => ({
  date: new Date(Date.UTC(2026, 8, 2) + i * DAY).toISOString().slice(0, 10),
  visits: 10, pageviews: 14, channels: { direct: 6, search: 4 }, automated: { direct: 1 },
})); // 2 Sep to 20 Dec 2026, a Sunday
const history = { version: 1, updatedAt: '2026-12-21T05:41:00Z', firstDay: '2026-09-02', automatedRule: 'test rule.', days, notes: [] };

async function open(page: Page) {
  await page.route('**/_metrics/traffic-history.json', (r) => r.fulfill({ json: history }));
  await page.goto('./metrics/', { waitUntil: 'domcontentloaded' });
  const panel = page.getByTestId('history-panel');
  await expect(panel.getByTestId('history-visits')).toBeVisible({ timeout: 45_000 });
  return panel.getByTestId('history-visits');
}

test('visits history: opens on the last whole week, and the keyboard moves through it', async ({ page }) => {
  const visits = await open(page);
  await expect(visits).toContainText('70 visits · Week of 14 Dec');
  const chart = visits.getByRole('slider');
  await chart.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(visits).toContainText('Week of 7 Dec');
  await page.keyboard.press('Home');
  await expect(chart).toHaveAttribute('aria-valuenow', '1');
  await page.getByTestId('history-panel').getByRole('button', { name: '30 days' }).click();
  await expect(visits).toContainText('Visits per day');
  await expect(chart).toHaveAttribute('aria-valuemax', '30');
});

test('visits history: pointing at a bar reads it, and a phone gets no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const visits = await open(page);
  const box = (await visits.getByRole('slider').boundingBox())!;
  await visits.getByRole('slider').hover({ position: { x: 50, y: box.height / 2 } });
  await expect(visits.getByRole('slider')).toHaveAttribute('aria-valuenow', '1');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
