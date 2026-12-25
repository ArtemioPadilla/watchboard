import { expect, test } from '@playwright/test';

/** Storylines (plan 5.2): a story several topics share, told once and in order. */
test.describe('storylines', () => {
  test('from the list to a story, to one of its events and back', async ({ page }) => {
    await page.goto('./storylines/');
    const first = page.locator('main [data-storyline]').first();
    const title = (await first.getByRole('heading').innerText()).trim();
    await first.getByRole('link').first().click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    const steps = page.getByTestId('storyline-steps').locator('> li');
    expect(await steps.count()).toBeGreaterThanOrEqual(3);
    const days = await steps.locator('time').evaluateAll((l) => l.map((t) => t.getAttribute('datetime')!));
    expect(days).toEqual([...days].sort());

    // Newest first turns the list around, and the choice is kept.
    await page.getByRole('button', { name: 'Newest first' }).click();
    expect(await steps.locator('time').first().getAttribute('datetime')).toBe(days.at(-1));
    await page.reload();
    await expect(page.getByRole('button', { name: 'Newest first' })).toHaveAttribute('aria-pressed', 'true');
    await expect(steps.first()).toHaveAttribute('id', `step-${days.length}`);
    await page.getByRole('button', { name: 'Oldest first' }).click();
    await expect(steps.first()).toHaveAttribute('id', 'step-1');

    await steps.nth(1).getByRole('heading').getByRole('link').click();
    await expect(page).toHaveURL(/\/events\//);
    const line = page.getByTestId('event-storyline');
    await expect(line).toContainText('Step 2 of');
    await line.getByRole('link').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  });

  test('on a phone, in Spanish: it fits, and the jump lands on the latest step', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'es-MX' });
    const page = await context.newPage();
    await page.goto('./es/hilos/');
    // The longest story of the list: the only kind that offers the jump.
    const longest = await page.locator('main [data-storyline]').evaluateAll((l) =>
      l.map((x) => ({ href: x.querySelector('a')!.getAttribute('href')!, n: Number(/(\d+) pasos/.exec(x.textContent ?? '')?.[1] ?? 0) })).sort((a, b) => b.n - a.n)[0]);
    expect(longest.n).toBeGreaterThan(5);
    await page.goto(longest.href);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.getByRole('link', { name: 'Ir al paso más reciente' }).click();
    const last = page.getByTestId('storyline-steps').locator('> li').last();
    await expect(last).toBeInViewport();
    // Below the site's bar, not under it.
    const top = await last.evaluate((el) => el.getBoundingClientRect().top - (document.querySelector('header')?.getBoundingClientRect().bottom ?? 0));
    expect(top).toBeGreaterThanOrEqual(0);
    await context.close();
  });
});
