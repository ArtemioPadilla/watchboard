import { describe, it, expect } from 'vitest';
import {
  computeDayCount,
  computeDaysSince,
  computeYearsSince,
  deriveDateline,
  deriveKpis,
  deriveMeta,
  inheritDayCounters,
  showsDayCount,
  utcDayIndexOfIsoDate,
} from './day-count';
import { KpiSchema, type KpiItem } from './schemas';

// The day the 2026-12 review found iran-conflict on "Day 255" with a KPI of 210.
const NOW = new Date('2026-12-08T14:00:00Z');

describe('computeDayCount', () => {
  it('counts the start date as day 1', () => {
    expect(computeDayCount('2026-12-08', NOW)).toBe(1);
    expect(computeDayCount('2026-12-07', NOW)).toBe(2);
  });

  it('gives iran-conflict its real day on 8 Dec 2026', () => {
    // Feb 28 → Dec 8 is 283 days elapsed; Feb 28 itself was Day 1.
    // Consistent with the corpus: "Jun 18 (Day 111)", "Nov 9" = Day 255.
    expect(computeDayCount('2026-02-28', NOW)).toBe(284);
    expect(computeDayCount('2026-02-28', new Date('2026-06-18T23:59:59Z'))).toBe(111);
    expect(computeDayCount('2026-02-28', new Date('2026-11-09T00:00:00Z'))).toBe(255);
  });

  it('does not depend on the time of day', () => {
    expect(computeDayCount('2026-02-28', new Date('2026-12-08T00:00:00Z'))).toBe(284);
    expect(computeDayCount('2026-02-28', new Date('2026-12-08T23:59:59.999Z'))).toBe(284);
  });

  it('stops at an end date that has passed', () => {
    expect(computeDayCount('1939-09-01', NOW, '1945-09-02')).toBe(2194);
    expect(computeDayCount('2026-12-01', NOW, '2027-01-01')).toBe(8);
  });

  it('returns null for a future or unparseable start', () => {
    expect(computeDayCount('2027-01-01', NOW)).toBeNull();
    expect(computeDayCount('soon', NOW)).toBeNull();
    expect(computeDayCount('-2500000-01-01', NOW)).toBeNull(); // outside Date range
  });

  it('handles negative and two-digit years without the Date.UTC 1900 shift', () => {
    expect(utcDayIndexOfIsoDate('0009-01-01')).toBeLessThan(utcDayIndexOfIsoDate('0927-01-01')!);
    expect(utcDayIndexOfIsoDate('-0550-01-01')).toBeLessThan(utcDayIndexOfIsoDate('0009-01-01')!);
    expect(computeDayCount('0009-01-01', NOW)).toBeGreaterThan(700_000);
  });
});

describe('computeDaysSince', () => {
  it('counts elapsed days', () => {
    expect(computeDaysSince('2026-12-08', NOW)).toBe(0);
    expect(computeDaysSince('2021-02-01', new Date('2026-09-23T10:00:00Z'))).toBe(2060);
    expect(computeDaysSince('2027-01-01', NOW)).toBeNull();
  });
});

describe('deriveDateline', () => {
  const iran = { startDate: '2026-02-28', lastUpdated: '2026-12-07T18:00:00Z' };

  it('recomputes "Day N — date" for today, keeping its case', () => {
    expect(deriveDateline({ ...iran, dateline: 'Day 255 — November 9, 2026' }, NOW))
      .toBe('Day 284 — December 8, 2026');
    expect(deriveDateline({ ...iran, dateline: 'DAY 255 — NOVEMBER 9, 2026' }, NOW))
      .toBe('DAY 284 — DECEMBER 8, 2026');
  });

  it('keeps the legacy suffix but drops a headline pinned to the old date', () => {
    expect(deriveDateline({ ...iran, dateline: 'DAY 12 — OCTOBER 1, 2026 — SITUATION REPORT' }, NOW))
      .toBe('DAY 284 — DECEMBER 8, 2026 — SITUATION REPORT');
    expect(deriveDateline({
      startDate: '2014-09-26',
      dateline: 'DAY 4382 — OCTOBER 2026 — GOVERNMENT REPORT PRESENTED WITHOUT PARENTS, FAMILIES MARCH ON 12TH ANNIVERSARY',
    }, NOW)).toBe('DAY 4,457 — DECEMBER 8, 2026');
  });

  it('formats thousands like the rest of the site', () => {
    expect(deriveDateline({ startDate: '2022-02-24', dateline: 'Day 1,675 — Sep 25', lastUpdated: '' }, NOW))
      .toBe('Day 1,749 — December 8, 2026');
  });

  it('uses the end date for a finished period', () => {
    expect(deriveDateline({ startDate: '2026-11-01', endDate: '2026-11-10', dateline: 'Day 3 — November 3, 2026' }, NOW))
      .toBe('Day 10 — November 10, 2026');
  });

  it('moves a bare date to the day of lastUpdated', () => {
    expect(deriveDateline({ ...iran, dateline: '17 SEP 2026' }, NOW)).toBe('07 DEC 2026');
    expect(deriveDateline({ ...iran, dateline: '9 SEP 2026' }, NOW)).toBe('7 DEC 2026');
    expect(deriveDateline({ ...iran, dateline: 'November 9, 2026' }, NOW)).toBe('December 7, 2026');
  });

  it('leaves editorial datelines alone', () => {
    for (const dateline of [
      'Kabul, Afghanistan — October 7, 2001–Present',
      'Americas — October 1492–c.1900',
      'Budapest / Brussels',
      '',
    ]) {
      expect(deriveDateline({ ...iran, dateline }, NOW)).toBe(dateline);
    }
  });

  it('keeps the stored dateline when it cannot compute one', () => {
    expect(deriveDateline({ startDate: 'nope', dateline: 'Day 3 — May 1, 2026' }, NOW)).toBe('Day 3 — May 1, 2026');
    expect(deriveDateline({ startDate: '2026-01-01', dateline: '17 SEP 2026' }, NOW)).toBe('17 SEP 2026');
  });
});

describe('deriveMeta', () => {
  it('replaces the stored dayCount and dateline', () => {
    const meta = { dayCount: 255, dateline: 'Day 255 — November 9, 2026', lastUpdated: '2026-12-07T18:00:00Z', heroHeadline: 'x' };
    expect(deriveMeta(meta, { startDate: '2026-02-28' }, NOW)).toEqual({
      ...meta,
      dayCount: 284,
      dateline: 'Day 284 — December 8, 2026',
    });
  });

  it('falls back to the stored dayCount', () => {
    const meta = { dayCount: 7, dateline: 'x', lastUpdated: '' };
    expect(deriveMeta(meta, { startDate: '2099-01-01' }, NOW).dayCount).toBe(7);
  });
});

it('computeYearsSince counts the anniversaries that have passed (India "78", Cuba\'s embargo "63+" in 2026-12)', () => {
  expect(computeYearsSince('1947-08-15', NOW)).toBe(79);
  expect(computeYearsSince('1900-12-14', NOW)).toBe(125);
  expect(computeYearsSince('2027-01-01', NOW)).toBeNull();
  expect(computeYearsSince('1959', NOW)).toBeNull();
});

describe('deriveKpis', () => {
  it('computes the years of a yearsSince KPI', () => {
    const kpi = { id: 'y', label: 'Years', value: '63+', color: 'red', source: 's', contested: false, dayCounter: { from: '1962-02-03', mode: 'yearsSince' } } as KpiItem;
    expect(deriveKpis([kpi], { startDate: '1959-01-01' }, NOW)[0].value).toBe('64');
  });

  const kpi = (over: Partial<KpiItem>): KpiItem => ({
    id: 'k', label: 'K', value: '1', color: 'red', source: 's', contested: false, ...over,
  });

  it('computes "Days of Conflict" from the tracker start and drops the stale delta', () => {
    const stale = kpi({
      id: 'days_of_conflict', label: 'Days of Conflict', value: '210', delta: '+4',
      deltaDetail: { value: 4, direction: 'up', period: '5d' }, trend: 'up',
      lastUpdated: '2026-09-25T00:00:00Z', dayCounter: { from: 'startDate' },
    });
    const [out] = deriveKpis([stale], { startDate: '2026-02-28' }, NOW);
    expect(out.value).toBe('284');
    expect(out.delta).toBeUndefined();
    expect(out.deltaDetail).toBeUndefined();
    expect(out.trend).toBe('up');
    expect(out.lastUpdated).toBe(NOW.toISOString());
  });

  it('supports an explicit anchor and the elapsed-days mode', () => {
    const [out] = deriveKpis(
      [kpi({ value: '1,675', dayCounter: { from: '2022-02-24', mode: 'daysSince' } })],
      { startDate: '0882-01-01' },
      NOW,
    );
    expect(out.value).toBe('1,748');
  });

  it('leaves other KPIs untouched', () => {
    const plain = kpi({ id: 'iran_killed', value: '~7,000+', delta: '+34' });
    expect(deriveKpis([plain], { startDate: '2026-02-28' }, NOW)[0]).toBe(plain);
  });

  it('is accepted by KpiSchema and rejected when malformed', () => {
    expect(KpiSchema.safeParse(kpi({ dayCounter: { from: 'startDate' } })).success).toBe(true);
    expect(KpiSchema.safeParse(kpi({ dayCounter: { from: '2022-02-24', mode: 'daysSince' } })).success).toBe(true);
    expect(KpiSchema.safeParse({ ...kpi({}), dayCounter: { from: 'yesterday' } }).success).toBe(false);
  });
});

describe('inheritDayCounters', () => {
  const kpi = (over: Partial<KpiItem>): KpiItem => ({
    id: 'k', label: 'K', value: '1', color: 'red', source: 's', contested: false, ...over,
  });

  it('gives a translated KPI the English dayCounter with the same id', () => {
    const en = [kpi({ id: 'war-day-count', dayCounter: { from: 'startDate' } }), kpi({ id: 'killed' })];
    const es = [kpi({ id: 'war-day-count', label: 'Días de invasión', value: '1,486' }), kpi({ id: 'killed' })];
    const out = inheritDayCounters(es, en);
    expect(out[0].dayCounter).toEqual({ from: 'startDate' });
    expect(out[0].label).toBe('Días de invasión');
    expect(out[1]).toBe(es[1]);
    // …so deriveKpis then recomputes it like the English one.
    expect(deriveKpis(out, { startDate: '2022-02-24' }, NOW)[0].value).toBe('1,749');
  });

  it('gives a translated KPI the English `static` flag too', () => {
    const out = inheritDayCounters([kpi({ id: 'adiz', label: 'Incursiones (2022)' }), kpi({ id: 'x' })], [kpi({ id: 'adiz', static: true }), kpi({ id: 'x' })]);
    expect(out[0]).toMatchObject({ id: 'adiz', label: 'Incursiones (2022)', static: true });
    expect(out[0].dayCounter).toBeUndefined();
    expect(out[1].static).toBeUndefined();
  });

  it('keeps a counter the translation already has', () => {
    const own = { from: '2022-02-24', mode: 'daysSince' as const };
    const out = inheritDayCounters([kpi({ id: 'a', dayCounter: own })], [kpi({ id: 'a', dayCounter: { from: 'startDate' } })]);
    expect(out[0].dayCounter).toBe(own);
  });
});

describe('showsDayCount', () => {
  it('keeps the age of a story and drops the age of a country', () => {
    expect([1, 299, 1154, 3650].every(showsDayCount)).toBe(true);
    expect([0, -3, 3651, 418194, null, undefined].some(showsDayCount)).toBe(false);
  });
});
