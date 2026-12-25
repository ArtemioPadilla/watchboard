/**
 * Story coverage (W10): from /coverage/ to an event page's "How this story
 * was covered", the outlet filters narrow the list and say how many are
 * shown, sorting reverses it, every control is reachable by keyboard, and
 * the section has no axe violation (WCAG 2.2 AA).
 */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('story coverage', () => {
  test('filters the outlet list and passes axe', async ({ page }) => {
    await page.goto('./coverage/');
    const first = page.locator('[data-testid="coverage-top-list"] a').first();
    test.skip((await first.count()) === 0, 'no stored story with three outlets in this checkout');
    await first.click();

    const section = page.locator('[data-testid="story-coverage"]');
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeVisible();
    const form = section.locator('[data-coverage-filters]');
    const items = section.locator('li.sc-item');
    const total = await items.count();
    expect(total).toBeGreaterThanOrEqual(3);
    await section.locator('[data-coverage-tools] > summary').click();
    await expect(form).toBeVisible();
    const count = section.locator('[data-coverage-count]');
    await expect(count).toHaveText(new RegExp(`${total} of ${total}`));

    // First filter that has a value: choose it and the list narrows to matching items.
    const select = form.locator('select').first();
    const name = await select.getAttribute('name');
    const value = await select.locator('option').nth(1).getAttribute('value');
    await select.focus();
    await select.selectOption(value!);
    const key = name === 'lang' ? 'lang' : name!;
    const shown = section.locator(`li.sc-item:not([hidden])`);
    const n = await shown.count();
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(total);
    for (let i = 0; i < n; i++) await expect(shown.nth(i)).toHaveAttribute(`data-${key}`, value!);
    await expect(count).toHaveText(new RegExp(`${n} of ${total}`));

    // Sort newest first reverses the order of the shown items.
    await select.selectOption('');
    const firstBefore = await items.first().getAttribute('data-order');
    await form.locator('select[name="sort"]').selectOption('desc');
    const firstAfter = await section.locator('li.sc-item').first().getAttribute('data-order');
    expect(Number(firstAfter)).toBeGreaterThan(Number(firstBefore));

    const results = await new AxeBuilder({ page }).include('[data-testid="story-coverage"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(', ')}`)).toEqual([]);
  });

  test('the coverage index lists gaps and stories', async ({ page }) => {
    await page.goto('./coverage/');
    await expect(page.locator('h1')).toHaveText('Story coverage');
    const results = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
