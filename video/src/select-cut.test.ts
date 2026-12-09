import { describe, it, expect } from 'vitest';
import { alternatingCut, isoWeek, resolveCut, selectCut } from './select-cut.js';

const day = (iso: string) => new Date(`${iso}T06:00:00Z`);

// Owner decision V1 (2026-12-09, #243): the daily brief and the hook cut a week each.
describe('isoWeek', () => {
  it('matches ISO 8601 weeks, including the ones that cross New Year', () => {
    expect(isoWeek(day('2026-12-09'))).toEqual({ year: 2026, week: 50 });
    expect(isoWeek(day('2026-01-01'))).toEqual({ year: 2026, week: 1 }); // Thursday
    expect(isoWeek(day('2027-01-01'))).toEqual({ year: 2026, week: 53 }); // Friday of 2026-W53
    expect(isoWeek(day('2027-01-04'))).toEqual({ year: 2027, week: 1 });
    expect(isoWeek(day('2024-12-30'))).toEqual({ year: 2025, week: 1 });
  });

  it('keeps Monday to Sunday in one week (Sunday is day 7, not 0)', () => {
    const weeks = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'].map((d) => isoWeek(day(d)).week);
    expect(new Set(weeks)).toEqual(new Set([50]));
    expect(isoWeek(day('2026-12-14')).week).toBe(51);
  });

  it('reads the UTC date, not the runner clock zone', () => {
    // 23:30 UTC on Sunday is still week 50, whatever the local time.
    expect(isoWeek(new Date('2026-12-13T23:30:00Z')).week).toBe(50);
    expect(isoWeek(new Date('2026-12-14T00:10:00Z')).week).toBe(51);
  });
});

describe('alternatingCut', () => {
  it('even ISO week = hook, odd ISO week = daily', () => {
    expect(alternatingCut(day('2026-12-09'))).toBe('hook'); // W50
    expect(alternatingCut(day('2026-12-14'))).toBe('daily'); // W51
    expect(alternatingCut(day('2026-12-21'))).toBe('hook'); // W52
  });

  it('gives each cut whole weeks, never alternating day by day', () => {
    const cuts = Array.from({ length: 14 }, (_, i) => alternatingCut(new Date(Date.UTC(2026, 11, 7 + i, 6))));
    expect(cuts.slice(0, 7).every((c) => c === 'hook')).toBe(true);
    expect(cuts.slice(7).every((c) => c === 'daily')).toBe(true);
  });
});

describe('resolveCut', () => {
  it('alternates when VIDEO_CUT is unset, empty or "alternate"', () => {
    for (const v of [undefined, '', '  ', 'alternate']) {
      expect(resolveCut(v, day('2026-12-09')).cut, String(v)).toBe('hook');
      expect(resolveCut(v, day('2026-12-14')).cut, String(v)).toBe('daily');
    }
    expect(resolveCut(undefined, day('2026-12-09')).reason).toBe('alternating by ISO week: 2026-W50 is even');
  });

  it('lets the variable pin a cut, whatever the week', () => {
    expect(resolveCut(' Hook ', day('2026-12-14'))).toEqual({ cut: 'hook', reason: 'pinned by VIDEO_CUT=hook' });
    expect(resolveCut('daily', day('2026-12-09')).cut).toBe('daily');
    expect(resolveCut('BRIEF', day('2026-12-09')).cut).toBe('daily');
  });

  it('hands selectCut a value it renders as the same cut', () => {
    for (const d of ['2026-12-09', '2026-12-14']) {
      const { cut } = resolveCut(undefined, day(d));
      expect(selectCut('breaking', { VIDEO_CUT: cut }).cut).toBe(cut);
    }
  });
});
