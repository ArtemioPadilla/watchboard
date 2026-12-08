import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { PIPELINE_NUMBERS, correctionIssueUrl, tierRows } from './methodology';
import { HIGH_THRESHOLD } from './keyword-match';
import { MAJOR_OUTLETS, TIER_SCALE } from './source-tiers';

describe('methodology page data', () => {
  it('quotes the tier rules from the table, not a copy', () => {
    const rows = tierRows();
    expect(rows.map((r) => r.tier)).toEqual([1, 2, 3, 4]);
    for (const r of rows) expect(r.rule).toBe(TIER_SCALE[r.tier]);
    expect(rows[1].listedCount).toBe(MAJOR_OUTLETS.length);
    expect(rows[1].listed).toContain('Reuters');
    expect(rows[3].listed).toContain('news.google.com');
    expect(rows[0].listed.some((h) => h === '*.gov')).toBe(true);
  });

  it('uses the thresholds the light scan uses', () => {
    expect(PIPELINE_NUMBERS.lightScanHigh).toBe(HIGH_THRESHOLD);
  });

  it('links the existing data-correction issue template', () => {
    const url = new URL(correctionIssueUrl('iran-conflict'));
    expect(url.searchParams.get('template')).toBe('data-correction.yml');
    expect(url.searchParams.get('tracker')).toBe('iran-conflict');
    expect(existsSync('.github/ISSUE_TEMPLATE/data-correction.yml')).toBe(true);
  });
});
