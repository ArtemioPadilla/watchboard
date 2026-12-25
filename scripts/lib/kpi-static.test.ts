import { describe, expect, it } from 'vitest';
import { classifyKpi, type StaticContext } from './kpi-static';

const now = new Date('2026-12-20T06:00:00Z');
const live: StaticContext = { now, tracker: { temporal: 'live' } };
const rule = (label: string, value = '1', ctx: StaticContext = live) => {
  const d = classifyKpi({ id: 'k', label, value }, ctx);
  return d.kind === 'live' ? 'live' : `${d.kind}:${d.rule}`;
};

describe('classifyKpi', () => {
  it('marks a figure of a past year', () => {
    for (const old of ['War of the Pacific (1879–1884)', 'An Lushan Rebellion (755–763 CE)', 'Battle of Kadesh (1274 BCE)', '1770 Great Bengal Famine']) expect(rule(old), old).toBe('static:past-year');
    expect(rule('Haiti Gang Clashes (May 9–14, 2026)')).toBe('static:dated-event');
    expect(rule('Ebola Outbreak, since May 15, 2026')).toBe('live');
    expect(rule('Flu Vaccine (mRNA-1010) Doses')).toBe('live');
    expect(rule('ADIZ Incursions (2022)')).toBe('static:past-year');
    expect(rule('Sahel Fatalities (2024)')).toBe('static:past-year');
    expect(rule('FY2024 Administrative Arrests')).toBe('static:past-year');
    expect(rule('Total Arrests, 2024–2025')).toBe('static:past-year');
    expect(rule('Killed from 2014 to 2022')).toBe('static:past-year');
  });

  it('leaves running counts, references and the current year live', () => {
    expect(rule('ADC Oncology Approvals Since 2019')).toBe('live');
    expect(rule('Displaced (2019–present)')).toBe('live');
    expect(rule('Tourism vs 2019 levels')).toBe('live');
    expect(rule('Gene therapies, as of 2024')).toBe('live');
    expect(rule('Deaths 2023–2026')).toBe('live');
    expect(rule('Fentanyl Seized (2026)')).toBe('live');
    expect(rule('Afghans Displaced by 2026 Border War')).toBe('live');
    expect(rule('First Sustained Drop Since the 1930s')).toBe('live');
    expect(rule('Grammy Awards Won')).toBe('live');
  });

  it('never freezes a forecast, a target or odds, even for a past period', () => {
    expect(rule('WMO Forecast Niño 3.4 Anomaly (Sep-Oct-Nov 2026)')).not.toMatch(/^static/);
    expect(rule('Emissions Target by 2025')).toBe('live');
    expect(rule('Odds 2025 Becomes Hottest Year')).toBe('live');
  });

  it('marks a quarter, half or month range of this year once it has ended', () => {
    expect(rule('FDA Oncology Approvals in Q1 2026')).toBe('static:closed-period');
    expect(rule('Migrants Reaching Italy (H1 2026)')).toBe('static:closed-period');
    expect(rule('Killed (Jan–Oct 2026, OHCHR)')).toBe('static:closed-period');
    expect(rule('Somalia IPC 4+ (Oct–Dec 2026)')).not.toMatch(/^static/);
    expect(rule('Arrivals (Q4 2026)')).toBe('live');
    expect(rule('Arrivals (Q3 2026)', '1', { now: new Date('2026-09-30T12:00:00Z'), tracker: {} })).toBe('live');
    expect(rule('Arrivals (Q3 2026)', '1', { now: new Date('2026-10-01T00:00:00Z'), tracker: {} })).toBe('static:closed-period');
  });

  it('marks a final figure and a completed status', () => {
    expect(rule('World Tour Final Gross')).toBe('static:final');
    expect(rule('Mission Status', 'MISSION COMPLETE')).toBe('static:final');
    expect(rule('Final Status Talks')).toBe('live');
  });

  it('leaves a recurring indicator labelled with its latest period to a person', () => {
    expect(rule('US GDP Q4 2025')).toBe('borderline:rolling-indicator');
    expect(rule('UMich Consumer Sentiment (Final Jun 2026)')).toBe('borderline:rolling-indicator');
    expect(rule('GDP Growth (2019)')).toBe('static:past-year');
    expect(rule('India Monsoon Rainfall Deficit (Jun-Aug 2026 cumulative)')).toBe('static:closed-period');
  });

  it('marks everything on a tracker whose arc has closed, except day counters', () => {
    const closed: StaticContext = { now, tracker: { temporal: 'live', endDate: '2026-07-19' } };
    expect(rule('Goals Scored', '172', closed)).toBe('static:closed-arc');
    expect(classifyKpi({ id: 'd', label: 'Days', dayCounter: { from: 'startDate' } }, closed)).toEqual({ kind: 'live' });
    expect(rule('Goals Scored', '172', { now, tracker: { endDate: '2027-01-01' } })).toBe('live');
  });

  it('marks a KPI the rotation could not find twice in a row', () => {
    expect(rule('Grammy Awards Won', '6', { ...live, notFoundStreak: 2 })).toBe('borderline:not-found');
    expect(rule('Grammy Awards Won', '6', { ...live, notFoundStreak: 1 })).toBe('live');
  });

  it('reports dated events, dated snapshots, records and ended statuses without marking them', () => {
    expect(rule('Killed in Omid Center Airstrike (Dec 10, 2026)')).toBe('borderline:dated-event');
    expect(rule('Afghan Returnees (UNDP-UNHCR, Jul 2026)')).toBe('borderline:dated-snapshot');
    expect(rule('Human Deep Space Distance Record')).toBe('borderline:record');
    expect(rule('Accords status', 'Signed Jun 27')).toBe('borderline:ended-status');
  });

  it('marks a KPI dated with one event once that day is 30 days behind', () => {
    expect(rule('Killed in Omid Center Airstrike (Mar 16, 2026)')).toBe('static:dated-event');
    expect(rule('Killed in Omid Center Airstrike (Dec 10, 2026)')).toBe('borderline:dated-event');
  });

  it('never touches a KPI already marked', () => {
    expect(classifyKpi({ id: 'k', label: 'X (2022)', static: true }, live)).toEqual({ kind: 'live' });
  });
});
