import { describe, expect, it } from 'vitest';
import { kpiChipDetail, kpiChipValue, KPI_CHIP_VALUE_MAX } from './kpi-chip';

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

  it('never returns an empty figure', () => {
    expect(kpiChipValue('(estimate)')).toBe('(estimate)');
  });
});

describe('kpiChipDetail', () => {
  it('puts the whole value, the change and the date in the tooltip', () => {
    expect(kpiChipDetail({ label: 'US killed', value: '23 (Pentagon tally)', delta: '+2', lastUpdated: '2026-12-19' }))
      .toBe('US killed: 23 (Pentagon tally) · +2 · 2026-12-19');
    expect(kpiChipDetail({ label: 'Days', value: '296' })).toBe('Days: 296');
  });
});
