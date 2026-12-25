import { describe, expect, it } from 'vitest';
import {
  casualtyTier, changeText, figureProblem, isEarlier, kpisInOrder, magnitude, sameMeasure, splitFigures, splitInjured, tidyFigure, weakSource,
  FIGURE_LABEL_MAX, FIGURE_VALUE_MAX,
} from './figures';
import type { KpiItem } from './schemas';

const now = new Date('2026-12-24T12:00:00Z');
const kpi = (o: Partial<KpiItem>): KpiItem => ({ id: 'x', label: 'Brent Crude', value: '$92.06/bbl', color: 'red', source: 'EIA', contested: false, lastUpdated: '2026-12-23', ...o }) as KpiItem;

describe('figureProblem', () => {
  it('takes a figure or a range with its unit', () => {
    for (const value of ['12,484', '4.00–4.25%', '$92.06/bbl', '~3 million IRR/USD', '35+ outbreaks / ~37,000 cases', 'Life + 7 yrs', 'Summer 2026', '2033', 'Nov 18, 2026', 'Tokamak core 2/3 complete']) {
      expect(figureProblem(kpi({ value })), value).toBeNull();
    }
  });
  it('refuses a status, dated or not (the cards of 2026-12-24)', () => {
    for (const value of ['Record', 'Reinstated — prison attack', 'Signed Dec 4, 2025', 'Restarted Sep 22 at a reduced rate', 'Frozen to 2028', 'Completed 26 Aug']) {
      expect(figureProblem(kpi({ value })), value).toMatch(/no figure/);
    }
    expect(figureProblem(kpi({ value: 'x', dayCounter: { from: 'startDate' } }))).toBeNull();
  });
  it('refuses a sentence, a long label and an ISO date', () => {
    expect(figureProblem(kpi({ value: '1'.repeat(FIGURE_VALUE_MAX + 1) }))).toMatch(/max 40/);
    expect(figureProblem(kpi({ label: 'a'.repeat(FIGURE_LABEL_MAX + 1) }))).toMatch(/max 60/);
    expect(figureProblem(kpi({ deltaDetail: { value: 0.25, direction: 'up', period: 'since 2026-10-28' } }))).toMatch(/YYYY-MM-DD/);
  });
  it('refuses cents written as dollars: wheat at "$716.00/bu"', () => {
    expect(figureProblem({ label: 'Global Wheat Price', value: '$716.00/bu', change: 'Fell to a one-month low near $7.16/bushel' })).toMatch(/hundred times/);
    expect(figureProblem({ label: 'Global Wheat Price', value: '$7.16/bu', change: 'Fell to a one-month low near $7.16/bushel' })).toBeNull();
  });
  it('refuses a change that contradicts itself', () => {
    expect(figureProblem(kpi({ deltaDetail: { value: -3.6, direction: 'up', period: 'since Nov' } }))).toMatch(/deltaDetail/);
    expect(figureProblem(kpi({ trend: 'up', deltaDetail: { value: -3.6, direction: 'down', period: 'since Nov' } }))).toMatch(/contradicts/);
  });
});

describe('tidyFigure', () => {
  it('writes dates for a reader and makes the change agree with its direction', () => {
    expect(tidyFigure(kpi({ trend: 'up', deltaDetail: { value: 0.5, direction: 'down', period: 'since 2026-10-28' } })))
      .toMatchObject({ trend: 'down', deltaDetail: { value: -0.5, period: 'since Oct 28, 2026' } });
  });
  it('leaves one mark for a rough figure', () => {
    expect(tidyFigure(kpi({ value: '≈ 8+ million' })).value).toBe('8+ million');
    expect(tidyFigure(kpi({ value: '~7,039+' })).value).toBe('7,039+');
    expect(tidyFigure(kpi({ value: '~150–200+' })).value).toBe('~150–200+');
    expect(tidyFigure(kpi({ value: '$245B USD' })).value).toBe('$245B');
  });
});

describe('sameMeasure', () => {
  const v = '4%';
  it('sees one measure under two labels of a page', () => {
    expect(sameMeasure({ label: 'Annual CPI Inflation (Aug 2026)', value: v }, { label: 'CPI Inflation Rate', value: '3.7%' })).toBe(true);
  });
  it('tells a share from an amount, and one country from another', () => {
    expect(sameMeasure({ label: 'Public Debt', value: v }, { label: 'Public Debt', value: '$3T' })).toBe(false);
    expect(sameMeasure({ label: 'Mexico Inflation', value: v }, { label: 'US Inflation', value: v })).toBe(false);
  });
});

describe('what a topic shows first', () => {
  const old = kpi({ id: 'old', label: 'Approval', lastUpdated: '2026-08-31' });
  const fact = kpi({ id: 'fact', label: 'Troops Killed', lastUpdated: '2026-01-01', static: true });
  const fresh = kpi({ id: 'fresh', label: 'Inflation', lastUpdated: '2026-12-20' });
  it('sets apart what nobody checked in 90 days, a price in 30; never a closed fact or a day count', () => {
    expect(isEarlier(old, old.label, now)).toBe(true);
    expect(isEarlier({ lastUpdated: '2026-11-15' }, 'Peso / USD Exchange Rate', now)).toBe(true);
    expect(isEarlier({ lastUpdated: '2026-11-15' }, 'Unemployment Rate', now)).toBe(false);
    expect(isEarlier(fact, fact.label, now)).toBe(false);
    expect(isEarlier({ lastUpdated: '2026-01-01', dayCounter: {} }, 'Days', now)).toBe(false);
  });
  it('what moves, then the facts, then the earlier ones; a topic that ended keeps its order', () => {
    expect(kpisInOrder([old, fact, fresh], now, true).map((k) => k.id)).toEqual(['fresh', 'fact', 'old']);
    expect(kpisInOrder([old, fact, fresh], now, false).map((k) => k.id)).toEqual(['old', 'fact', 'fresh']);
    expect(splitFigures([old, fresh], (k) => k.label, now, true).earlier).toEqual([old]);
  });
});

describe('changeText', () => {
  it("has the value's own unit and no ISO date", () => {
    expect(changeText(kpi({ value: '4.00–4.25%', deltaDetail: { value: 0.25, direction: 'up', period: 'since 2026-12-10' } }))).toBe('+0.25 pp since Dec 10, 2026');
    expect(changeText(kpi({ value: '13,759', deltaDetail: { value: 367, direction: 'up', period: 'since Dec 17' } }))).toBe('+367 since Dec 17');
    expect(changeText(kpi({ value: '19.94 MXN', deltaDetail: { value: 0.27, direction: 'up', period: 'frente a 26 nov 2026' } }), 'es-MX')).toBe('+0.27 frente a 26 nov 2026');
    expect(changeText(kpi({ deltaDetail: { value: 0, direction: 'flat', period: 'x' } }))).toBe('');
  });
});

describe('the human toll', () => {
  it('keeps under "injured" only people hurt', () => {
    expect(splitInjured('N/A (12.1 million displaced)')).toEqual({ injured: 'N/A', other: '12.1 million displaced' });
    expect(splitInjured('4,519 injured; 136 missing')).toEqual({ injured: '4,519 injured', other: '136 missing' });
    expect(splitInjured('almost 58,000')).toEqual({ injured: 'almost 58,000', other: '' });
    expect(splitInjured('893 currently hospitalized in isolation').other).toBe('');
  });
  it('a row that cites a wiki is tier 4', () => {
    expect(casualtyTier({ source: 'Wikipedia / Reuters', tier: 2 })).toBe(4);
    expect(casualtyTier({ source: 'Reuters', tier: 2 })).toBe(2);
  });
});

it('magnitude counts the scale', () => {
  expect(magnitude('~1.699M')).toBe(1_699_000);
  expect(magnitude('~1,698,574')).toBe(1_698_574);
  expect(magnitude('$1.24 billion')).toBe(1_240_000_000);
});

it('weakSource names wikis and posts only', () => {
  expect(weakSource({ source: 'Wikipedia' })).toBe(true);
  expect(weakSource({ source: 'Reuters' })).toBe(false);
});
