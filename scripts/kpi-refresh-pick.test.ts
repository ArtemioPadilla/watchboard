import { describe, it, expect } from 'vitest';
import {
  planRefresh,
  renderBrief,
  trackerCount,
  emptyState,
  DEFAULT_TRACKERS,
  MAX_KPIS_PER_TRACKER,
  type TrackerInput,
  type KpiRefreshState,
} from './kpi-refresh-pick';

const NOW = new Date('2026-12-16T08:29:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const kpi = (id: string, age: number | null, extra: Record<string, unknown> = {}) => ({
  id, label: id.toUpperCase(), value: '1', color: 'red', source: 'Reuters', contested: false,
  ...(age === null ? {} : { lastUpdated: daysAgo(age).slice(0, 10) }), ...extra,
});
const tracker = (slug: string, kpis: unknown[], over: Partial<TrackerInput> = {}): TrackerInput => ({
  slug, config: { status: 'active', temporal: 'live' }, kpis, lastRun: daysAgo(3), ...over,
});

describe('planRefresh', () => {
  it('picks the trackers with the most stale KPIs first, then the oldest', () => {
    const plan = planRefresh([
      tracker('few', [kpi('a', 300)]),
      tracker('many', [kpi('a', 40), kpi('b', 50), kpi('c', 60)]),
      tracker('two-old', [kpi('a', 200), kpi('b', 31)]),
      tracker('two-young', [kpi('a', 45), kpi('b', 31)]),
    ], emptyState(), NOW, { count: 3 });
    expect(plan.trackers.map((t) => t.slug)).toEqual(['many', 'two-old', 'two-young']);
    expect(plan.eligible).toBe(4);
  });

  it('counts stale KPIs only up to what one run checks, so a huge tracker does not always win on count', () => {
    const big = Array.from({ length: 40 }, (_, i) => kpi(`k${i}`, 35));
    const plan = planRefresh([
      tracker('big', big),
      tracker('older', Array.from({ length: MAX_KPIS_PER_TRACKER }, (_, i) => kpi(`k${i}`, 250))),
    ], emptyState(), NOW, { count: 2 });
    expect(plan.trackers.map((t) => t.slug)).toEqual(['older', 'big']);
    expect(plan.trackers[1].kpis).toHaveLength(MAX_KPIS_PER_TRACKER);
    expect(plan.trackers[1].staleCount).toBe(40);
  });

  it('treats an undated KPI as the oldest', () => {
    const plan = planRefresh([tracker('dated', [kpi('a', 300)]), tracker('undated', [kpi('a', null)])], emptyState(), NOW, { count: 1 });
    expect(plan.trackers[0].slug).toBe('undated');
    expect(plan.trackers[0].oldestAgeDays).toBeNull();
  });

  it('skips trackers the nightly (or a heavy scan) updated in the last 24 h', () => {
    const plan = planRefresh([
      tracker('nightly-yesterday', [kpi('a', 300)], { lastRun: new Date(NOW.getTime() - 18 * 3_600_000).toISOString() }),
      tracker('nightly-two-days', [kpi('a', 100)], { lastRun: new Date(NOW.getTime() - 25 * 3_600_000).toISOString() }),
      tracker('never-run', [kpi('a', 90)], { lastRun: null }),
    ], emptyState(), NOW, { count: 5 });
    expect(plan.trackers.map((t) => t.slug)).toEqual(['nightly-two-days', 'never-run']);
    expect(plan.skipped.recentlyUpdated).toEqual(['nightly-yesterday']);
  });

  it('excludes drafts, archived, historical and frozen trackers', () => {
    const stale = [kpi('a', 300)];
    const plan = planRefresh([
      tracker('draft', stale, { config: { status: 'draft' } }),
      tracker('archived', stale, { config: { status: 'archived', temporal: 'live' } }),
      tracker('historical', stale, { config: { status: 'active', temporal: 'historical' } }),
      tracker('frozen', stale, { config: { status: 'active', frozen: { since: '2026-12-01' } } }),
      tracker('implicit-live', stale, { config: { status: 'active' } }),
    ], emptyState(), NOW, { count: 8 });
    expect(plan.trackers.map((t) => t.slug)).toEqual(['implicit-live']);
    expect(plan.eligible).toBe(1);
  });

  it('ignores fresh KPIs and day counters; a tracker with nothing stale is not eligible', () => {
    const plan = planRefresh([
      tracker('fresh', [kpi('a', 5), kpi('days', 400, { dayCounter: { from: 'startDate' } })]),
      tracker('mixed', [kpi('fresh', 2), kpi('old', 90), kpi('days', 400, { dayCounter: { from: 'startDate' } })]),
    ], emptyState(), NOW, { count: 8 });
    expect(plan.trackers.map((t) => t.slug)).toEqual(['mixed']);
    expect(plan.trackers[0].kpis.map((k) => k.id)).toEqual(['old']);
  });

  it('waits out the cooldown after an attempt, and puts last attempt\'s not-found KPIs last', () => {
    const state: KpiRefreshState = {
      ...emptyState(),
      trackers: {
        recent: { lastAttempt: daysAgo(2), notFound: [] },
        due: { lastAttempt: daysAgo(8), notFound: ['oldest'] },
      },
    };
    const plan = planRefresh([
      tracker('recent', [kpi('a', 300)]),
      tracker('due', [kpi('oldest', 300), kpi('newer', 60)]),
    ], state, NOW, { count: 5 });
    expect(plan.skipped.cooldown).toEqual(['recent']);
    expect(plan.trackers.map((t) => t.slug)).toEqual(['due']);
    expect(plan.trackers[0].kpis.map((k) => [k.id, k.retry])).toEqual([['newer', false], ['oldest', true]]);
  });

  it('honours the count', () => {
    const inputs = Array.from({ length: 12 }, (_, i) => tracker(`t${String(i).padStart(2, '0')}`, [kpi('a', 100 + i)]));
    expect(planRefresh(inputs, emptyState(), NOW, { count: 8 }).trackers).toHaveLength(8);
  });

  it('a manual run on one tracker ignores the skips and checks its oldest KPIs even if none is stale', () => {
    const inputs = [
      tracker('other', [kpi('a', 300)]),
      tracker('wanted', [kpi('a', 3), kpi('b', 10)], { lastRun: new Date(NOW.getTime() - 3_600_000).toISOString() }),
    ];
    const state = { ...emptyState(), trackers: { wanted: { lastAttempt: daysAgo(1), notFound: [] } } };
    const plan = planRefresh(inputs, state, NOW, { count: 8, only: 'wanted' });
    expect(plan.trackers.map((t) => t.slug)).toEqual(['wanted']);
    expect(plan.trackers[0].kpis.map((k) => k.id)).toEqual(['b', 'a']);
    expect(planRefresh(inputs, state, NOW, { count: 8, only: 'nope' }).trackers).toEqual([]);
  });
});

describe('renderBrief', () => {
  it('lists each KPI with its id, value, source and age', () => {
    const plan = planRefresh([tracker('t', [kpi('gdp', 120), kpi('never', null)])], emptyState(), NOW, { count: 1 });
    const text = renderBrief(plan.trackers[0]);
    expect(text).toContain('KPIS TO CHECK (2;');
    expect(text).toMatch(/- id "never" — NEVER — value "1" — source "Reuters" — never dated/);
    expect(text).toMatch(/- id "gdp" .* last verified \d{4}-\d{2}-\d{2} \(120 days ago\)/);
  });
});

describe('trackerCount', () => {
  it('defaults to 8 and refuses nonsense with a warning', () => {
    expect(trackerCount(undefined)).toEqual({ count: DEFAULT_TRACKERS });
    expect(trackerCount('')).toEqual({ count: DEFAULT_TRACKERS });
    expect(trackerCount('12')).toEqual({ count: 12 });
    for (const bad of ['0', '-1', '2.5', 'eight', '21']) {
      const r = trackerCount(bad);
      expect(r.count).toBe(DEFAULT_TRACKERS);
      expect(r.warning).toMatch(/KPI_REFRESH_TRACKERS/);
    }
  });
});
