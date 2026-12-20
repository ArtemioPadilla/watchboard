import { describe, expect, it } from 'vitest';
import { mapDateRange } from './map-date-range';

describe('mapDateRange', () => {
  it('reaches the newest event, not only the newest map point', () => {
    expect(mapDateRange(['2026-11-18', '2026-10-01'], ['2026-11-10'], ['2026-12-19', '2026-09-30'], '2026-12-20'))
      .toEqual({ min: '2026-09-30', max: '2026-12-19' });
  });
  it('never goes past today and skips unparseable days', () => {
    expect(mapDateRange(['2026-11-18'], [], ['2027-01-01', 'Mar 1', undefined], '2026-12-20'))
      .toEqual({ min: '2026-11-18', max: '2026-11-18' });
  });
  it('falls back when nothing has a date', () => {
    expect(mapDateRange([], [], [], '2026-12-20')).toEqual({ min: '2025-12-01', max: '2026-12-20' });
  });
});
