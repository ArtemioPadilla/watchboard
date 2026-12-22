import { expect, test } from '@playwright/test';

/**
 * Acronyms explained where they are read (plan 5.1). The browser opens and
 * closes the note by itself; what a test must see is that it does so by
 * keyboard and by touch, inside the screen, and that the reading never moves.
 *
 * The page is a story written by hand (topic-stories.json), so no nightly
 * takes its acronym away.
 */
const cases = [
  { on: 'a computer, from the keyboard', path: './fox-presidency/', viewport: { width: 1280, height: 900 }, hasTouch: false, name: 'Institutional Revolutionary Party' },
  { on: 'a phone, by touch', path: './es/fox-presidency/', viewport: { width: 390, height: 844 }, hasTouch: true, name: 'Partido Revolucionario Institucional' },
];

for (const c of cases) {
  test.describe(() => {
    test.use({ viewport: c.viewport, hasTouch: c.hasTouch });
    test(`an acronym explains itself on ${c.on}`, async ({ page }) => {
      await page.goto(c.path);
      const term = page.locator('.topic-opening button.gloss', { hasText: 'PRI' });
      await term.scrollIntoViewIfNeeded();
      // The block the note belongs to, not the length of the whole page: that
      // can still change by itself while the rest loads.
      await page.evaluate(() => document.fonts.ready);
      const place = () => page.evaluate(() => {
        const box = document.querySelector('.topic-opening')!.getBoundingClientRect();
        return [window.scrollY, box.top, box.height];
      });
      const before = await place();
      if (c.hasTouch) await term.tap();
      else {
        await term.focus();
        await page.keyboard.press('Enter');
      }
      const note = page.locator('.gloss-note:popover-open');
      await expect(note).toContainText(c.name);
      const box = (await note.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(c.viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(c.viewport.height);
      expect(await place()).toEqual(before);
      await page.keyboard.press('Escape');
      await expect(note).toHaveCount(0);
      await expect(term).toBeFocused();
    });
  });
}
