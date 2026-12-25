import { describe, expect, it } from 'vitest';
import { briefingArchive, briefingDescription } from './briefing';

describe('briefingDescription', () => {
  it('uses the singular for one event and one tracker', () => {
    expect(briefingDescription(1, 1, 'Sunday, March 3, 1918')).toBe('1 event across 1 tracker on Sunday, March 3, 1918. Cross-tracker intelligence summary.');
  });
  it('uses the plural otherwise', () => {
    expect(briefingDescription(5, 2, 'X')).toMatch(/^5 events across 2 trackers on X\./);
  });
});

describe('briefingArchive', () => {
  const days = new Map([['1346-08-26', 1], ['1968-10-02', 3], ['1961-04-17', 1], ['2025-12-31', 4], ['2026-11-30', 7], ['2026-12-01', 5], ['2026-12-24', 45]]);
  it('goes by month and year, newest first, and further back by decade', () => {
    expect(briefingArchive(days).map((g) => [g.label, g.days, ...g.rows.map((r) => `${r.label}: ${r.days.map((d) => d.text).join(', ')}`)])).toEqual([
      ['2026', 3, 'December: 24, 1', 'November: 30'],
      ['2025', 1, 'December: 31'],
      ['1960–1969', 2, '1968: Oct 2', '1961: Apr 17'],
      ['Before 1900', 1, '1346: Aug 26'],
    ]);
  });
  it('leaves no day out', () => {
    expect(briefingArchive(days).flatMap((g) => g.rows).flatMap((r) => r.days).map((d) => d.date).sort()).toEqual([...days.keys()].sort());
  });
});
