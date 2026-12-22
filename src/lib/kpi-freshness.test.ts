import { describe, it, expect } from 'vitest';
import {
  kpiAgeDays,
  needsAsOf,
  isStaleKpi,
  kpiAsOfLabel,
  dataDate,
  isOldRow,
  ROW_OLD_DAYS,
  KPI_AS_OF_DAYS,
  KPI_STALE_DAYS,
} from './kpi-freshness';
import { KpiSchema, KPI_VALUE_MAX_LENGTH } from './schemas';

const NOW = new Date('2026-12-08T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString().slice(0, 10);

describe('kpiAgeDays', () => {
  it('reads date-only and full ISO values', () => {
    expect(kpiAgeDays({ lastUpdated: '2026-09-26' }, NOW)).toBe(73);
    expect(kpiAgeDays({ lastUpdated: '2026-12-08T03:00:00Z' }, NOW)).toBe(0);
  });

  it('is null for a missing or unparseable date', () => {
    expect(kpiAgeDays({}, NOW)).toBeNull();
    expect(kpiAgeDays({ lastUpdated: 'mid-September' }, NOW)).toBeNull();
  });
});

describe('row dates', () => {
  it('writes the date in the page language, with the year', () => {
    expect(dataDate('2026-03-04')).toBe('Mar 4, 2026');
    expect(dataDate('2026-03-04T23:30:00Z', 'es')).toBe('4 mar 2026');
    expect(dataDate(undefined)).toBeNull();
    expect(dataDate('spring')).toBeNull();
  });

  it(`points at a row past ${ROW_OLD_DAYS} days only while the topic is open`, () => {
    expect(isOldRow(daysAgo(ROW_OLD_DAYS), NOW, true)).toBe(false);
    expect(isOldRow(daysAgo(ROW_OLD_DAYS + 1), NOW, true)).toBe(true);
    expect(isOldRow(daysAgo(400), NOW, false)).toBe(false);
    expect(isOldRow(undefined, NOW, true)).toBe(false);
  });
});

describe('needsAsOf', () => {
  it(`shows the date only past ${KPI_AS_OF_DAYS} days`, () => {
    expect(needsAsOf({ lastUpdated: daysAgo(KPI_AS_OF_DAYS) }, NOW)).toBe(false);
    expect(needsAsOf({ lastUpdated: daysAgo(KPI_AS_OF_DAYS + 1) }, NOW)).toBe(true);
  });

  it('never on historical trackers or day counters', () => {
    expect(needsAsOf({ lastUpdated: daysAgo(400) }, NOW, 'historical')).toBe(false);
    expect(needsAsOf({ lastUpdated: daysAgo(400), dayCounter: { from: 'startDate' } }, NOW)).toBe(false);
  });

  it('not for an undated KPI (there is no date to show)', () => {
    expect(needsAsOf({}, NOW)).toBe(false);
  });
});

describe('isStaleKpi', () => {
  it(`flags live KPIs older than ${KPI_STALE_DAYS} days, and undated ones`, () => {
    expect(isStaleKpi({ lastUpdated: daysAgo(KPI_STALE_DAYS) }, NOW)).toBe(false);
    expect(isStaleKpi({ lastUpdated: daysAgo(KPI_STALE_DAYS + 1) }, NOW)).toBe(true);
    expect(isStaleKpi({}, NOW)).toBe(true);
  });

  it('exempts historical trackers and day counters', () => {
    expect(isStaleKpi({ lastUpdated: daysAgo(400) }, NOW, 'historical')).toBe(false);
    expect(isStaleKpi({ dayCounter: { from: 'startDate' } }, NOW)).toBe(false);
  });

  it('exempts a static KPI (a closed period\'s figure): never stale, never "as of"', () => {
    expect(isStaleKpi({ lastUpdated: daysAgo(400), static: true }, NOW)).toBe(false);
    expect(isStaleKpi({ static: true }, NOW)).toBe(false);
    expect(needsAsOf({ lastUpdated: daysAgo(400), static: true }, NOW)).toBe(false);
    expect(isStaleKpi({ lastUpdated: daysAgo(400), static: false }, NOW)).toBe(true);
    expect(KpiSchema.safeParse({ id: 'adiz-incursions-2022', label: 'ADIZ Incursions (2022)', value: '1,737', color: 'red', source: 'Taiwan MND', contested: false, static: true }).success).toBe(true);
  });
});

describe('kpiAsOfLabel', () => {
  it('prints the KPI date in UTC, per locale', () => {
    const k = { lastUpdated: '2026-09-26' };
    expect(kpiAsOfLabel(k, NOW)).toBe('as of Sep 26, 2026');
    expect(kpiAsOfLabel(k, NOW, 'live', 'es')).toMatch(/^al 26 sept?\.? 2026$/);
    expect(kpiAsOfLabel(k, NOW, 'live', 'fr')).toMatch(/^au 26 sept\.? 2026$/);
    expect(kpiAsOfLabel(k, NOW, 'live', 'pt')).toMatch(/^em 26 de set\.? de 2026$/);
  });

  it('is null for a fresh KPI', () => {
    expect(kpiAsOfLabel({ lastUpdated: daysAgo(3) }, NOW)).toBeNull();
  });
});

describe('KpiSchema value length (E4-02)', () => {
  const base = { id: 'x', label: 'X', color: 'red', source: 's', contested: false } as const;

  it('accepts a figure or a short status', () => {
    expect(KpiSchema.safeParse({ ...base, value: '12,484' }).success).toBe(true);
    expect(KpiSchema.safeParse({ ...base, value: 'x'.repeat(KPI_VALUE_MAX_LENGTH) }).success).toBe(true);
  });

  it('rejects prose in the value', () => {
    // The shape found on 2026-12-07: a dated list of headlines in `value`.
    const prose = 'SEP 26: Hudson Institute Analysis Urges Allies to Watch Europe Force Review Closely; SEP 24: Rutte Says…';
    const r = KpiSchema.safeParse({ ...base, value: prose });
    expect(r.success).toBe(false);
    expect(r.success ? '' : r.error.issues[0].message).toMatch(/at most 80 characters/);
  });
});
