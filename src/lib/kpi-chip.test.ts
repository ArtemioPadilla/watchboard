import { describe, expect, it } from 'vitest';
import { kpiChipDate, kpiChipDetail, kpiChipsThatFit, kpiChipValue, KPI_CHIP_VALUE_MAX } from './kpi-chip';

describe('kpiChipValue', () => {
  it('keeps the figure before a parenthesis or a dash', () => {
    expect(kpiChipValue('23 (Pentagon tally, per Oct 30 reports)')).toBe('23');
    expect(kpiChipValue('~7,039+ — HRANA')).toBe('~7,039+');
    expect(kpiChipValue('296')).toBe('296');
  });

  it('cuts a long value at a word', () => {
    const v = kpiChipValue('Ceasefire holding in most sectors');
    expect(v.length).toBeLessThanOrEqual(KPI_CHIP_VALUE_MAX);
    expect(v).toBe('Ceasefire…');
  });

  it('never cuts a figure in two', () => {
    expect(kpiChipValue('525,000–625,000')).toBe('525,000–625,000');
    expect(kpiChipValue('525,000–625,000 (CSIS estimate)')).toBe('525,000–625,000');
  });

  it('shows as many as have room for their name', () => {
    expect([1000, 1366, 1920, 3840].map(kpiChipsThatFit)).toEqual([1, 2, 3, 4]);
  });

  it('never returns an empty figure', () => {
    expect(kpiChipValue('(estimate)')).toBe('(estimate)');
  });
});

it('kpiChipDate says the day of a figure older than a month, never of a closed fact', () => {
  const now = new Date('2026-12-24T12:00:00Z');
  const k = { label: 'Bab el-Mandeb Daily Transits', value: '27/day', lastUpdated: '2026-09-24' };
  expect(kpiChipDate(k, now, 'en')).toBe('Sep 24, 2026');
  expect(kpiChipDate({ ...k, lastUpdated: '2026-12-20' }, now, 'en')).toBeUndefined();
  expect(kpiChipDate({ ...k, static: true }, now, 'en')).toBeUndefined();
});

describe('kpiChipDetail', () => {
  it('puts the whole value, the change and the date in the tooltip', () => {
    expect(kpiChipDetail({ label: 'US killed', value: '23 (Pentagon tally)', delta: '+2', lastUpdated: '2026-12-19' }))
      .toBe('US killed: 23 (Pentagon tally) · +2 · 2026-12-19');
    expect(kpiChipDetail({ label: 'Days', value: '296' })).toBe('Days: 296');
  });
});
