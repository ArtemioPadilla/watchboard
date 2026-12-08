// tests/axe-baseline.test.ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  diffAgainstBaseline,
  normalizeSelector,
  serializeBaseline,
  signaturesOf,
  type AxeBaseline,
} from '../e2e/helpers/axe-baseline';

// The axe gate (e2e/a11y-axe.spec.ts) is only a ratchet if a signature means
// the same defect tomorrow as today: positions and attribute values churn
// with the data, the rule and the shape of the selector do not.

describe('normalizeSelector', () => {
  it('drops positions, so the 5th and the 6th feed row are one signature', () => {
    expect(normalizeSelector('.cc-sidebar > div:nth-child(5) > .cc-feed-row')).toBe('.cc-sidebar > div > .cc-feed-row');
    expect(normalizeSelector('li:nth-of-type(12) > a')).toBe('li > a');
    expect(normalizeSelector('tr:nth-last-child(2n+1) > td')).toBe('tr > td');
  });

  it('drops attribute values but keeps the attribute', () => {
    expect(normalizeSelector('a[href$="metrics/"]')).toBe('a[href]');
    expect(normalizeSelector('.cc-pending-pin[data-testid="pending-pin"][draggable="false"]')).toBe(
      '.cc-pending-pin[data-testid][draggable]',
    );
    expect(normalizeSelector("input[max='319']")).toBe('input[max]');
  });

  it('collapses React useId ids', () => {
    expect(normalizeSelector('#\\:r5\\: > span')).toBe('#react-id > span');
    expect(normalizeSelector('#«r1a» > span')).toBe('#react-id > span');
    expect(normalizeSelector('#main-content > h1')).toBe('#main-content > h1');
  });
});

describe('signaturesOf', () => {
  it('is one sorted, de-duplicated rule|selector per defect', () => {
    const sigs = signaturesOf([
      {
        id: 'nested-interactive',
        nodes: [
          { target: ['.cc-feed-row[data-tracker-slug="iran-conflict"]:nth-child(1)'] },
          { target: ['.cc-feed-row[data-tracker-slug="gaza-war"]:nth-child(2)'] },
        ],
      },
      { id: 'color-contrast', nodes: [{ target: [['iframe', '.inner']] }] },
    ]);
    expect(sigs).toEqual(['color-contrast|iframe >>> .inner', 'nested-interactive|.cc-feed-row[data-tracker-slug]']);
  });
});

describe('diffAgainstBaseline', () => {
  const baseline = ['color-contrast|.cc-footer > span', 'scrollable-region-focusable|.story-circles'];

  it('fails on what the baseline does not list', () => {
    const d = diffAgainstBaseline(['nested-interactive|.cc-feed-row', 'color-contrast|.cc-footer > span'], baseline);
    expect(d.added).toEqual(['nested-interactive|.cc-feed-row']);
  });

  it('reports what was fixed without failing', () => {
    const d = diffAgainstBaseline(['color-contrast|.cc-footer > span'], baseline);
    expect(d.added).toEqual([]);
    expect(d.fixed).toEqual(['scrollable-region-focusable|.story-circles']);
  });

  it('treats a page missing from the baseline as having no debt', () => {
    expect(diffAgainstBaseline(['select-name|select'], undefined).added).toEqual(['select-name|select']);
  });
});

describe('the committed baseline', () => {
  const path = fileURLToPath(new URL('../e2e/a11y-baseline.json', import.meta.url));
  const raw = readFileSync(path, 'utf8');
  const baseline = JSON.parse(raw) as AxeBaseline;

  it('is in its canonical form (so an --update diff shows only real changes)', () => {
    expect(serializeBaseline(baseline)).toBe(raw);
  });

  // The defects fixed by A11Y-04..07 must not be quietly re-admitted by
  // regenerating the baseline over a regression.
  it.each(['nested-interactive', 'color-contrast', 'select-name', 'aria-prohibited-attr', 'label-content-name-mismatch', 'target-size'])(
    'lists no %s violation',
    (rule) => {
      const hits = Object.values(baseline).flat().filter((s) => s.startsWith(`${rule}|`));
      expect(hits).toEqual([]);
    },
  );
});
