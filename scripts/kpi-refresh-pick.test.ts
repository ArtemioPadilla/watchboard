import { describe, it, expect } from 'vitest';
import {
  planRefresh,
  shareSlots,
  renderBrief,
  trackerCount,
  emptyState,
  adaptiveEnabled,
  raiseAllowed,
  trimPlan,
  decideSize,
  trackerCooldownDays,
  underResearched,
  kpisLastRunOf,
  UNDER_RESEARCHED_RETRY_DAYS,
  type Plan,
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
  slug, config: { status: 'active', temporal: 'live' }, kpis, kpisLastRun: daysAgo(3), ...over,
});

describe('the places of a run', () => {
  const t = (slug: string, contradictedCount?: number) => ({ slug, staleCount: 1, oldestAgeDays: 40, kpis: [], ...(contradictedCount ? { contradictedCount } : {}) });
  const order = [t('stale-1'), t('stale-2'), t('stale-3'), t('read-little'), t('read-most'), t('wrong', 1)];
  const readers = new Map([['read-most', 40], ['read-little', 3], ['not-due', 90]]);
  it('contradicted first, then the stalest and the most read by turns', () => {
    expect(shareSlots(order, readers, 5).map((x) => x.slug)).toEqual(['wrong', 'stale-1', 'read-most', 'stale-2', 'read-little']);
  });
  it('without readers it is the stale order, and it never asks for more than there is', () => {
    expect(shareSlots(order, new Map(), 3).map((x) => x.slug)).toEqual(['wrong', 'stale-1', 'stale-2']);
    expect(shareSlots(order, readers, 50)).toHaveLength(order.length);
    expect(shareSlots([], readers, 8)).toEqual([]);
  });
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

  it('skips trackers whose KPIs a run changed in the last 24 h', () => {
    const plan = planRefresh([
      tracker('nightly-yesterday', [kpi('a', 300)], { kpisLastRun: new Date(NOW.getTime() - 18 * 3_600_000).toISOString() }),
      tracker('nightly-two-days', [kpi('a', 100)], { kpisLastRun: new Date(NOW.getTime() - 25 * 3_600_000).toISOString() }),
      tracker('never-run', [kpi('a', 90)], { kpisLastRun: null }),
    ], emptyState(), NOW, { count: 5 });
    expect(plan.trackers.map((t) => t.slug)).toEqual(['nightly-two-days', 'never-run']);
    expect(plan.skipped.recentlyUpdated).toEqual(['nightly-yesterday']);
  });

  it('reads the KPI recency from sections.kpis.lastRun, not the tracker lastRun the heavy scan stamps', () => {
    const recent = new Date(NOW.getTime() - 2 * 3_600_000).toISOString();
    // iran-conflict on 2026-12-19: a heavy-scan update 2 h ago (lastRun), KPIs last changed weeks ago.
    expect(kpisLastRunOf({ lastRun: recent, sections: { timeline: { lastRun: recent, status: 'updated' }, kpis: { lastRun: daysAgo(40), status: 'updated' } } })).toBe(daysAgo(40));
    expect(kpisLastRunOf({ lastRun: recent, sections: {} })).toBeNull();
    expect(kpisLastRunOf({ lastRun: recent })).toBeNull();
    expect(kpisLastRunOf({ sections: { kpis: 'updated' } })).toBeNull();
    expect(kpisLastRunOf({ sections: { kpis: { lastRun: 'yesterday' } } })).toBeNull();
    expect(kpisLastRunOf(null)).toBeNull();
    const plan = planRefresh([tracker('busy', [kpi('a', 40)], { kpisLastRun: kpisLastRunOf({ lastRun: recent, sections: {} }) })], emptyState(), NOW, { count: 1 });
    expect(plan.trackers.map((t) => t.slug)).toEqual(['busy']);
  });

  it('never picks a static KPI (a closed period\'s figure), not even on a manual run', () => {
    const t = tracker('taiwan-conflict', [kpi('adiz-incursions-2022', 300, { static: true }), kpi('pla-sorties', 40)]);
    const plan = planRefresh([t], emptyState(), NOW, { count: 1 });
    expect(plan.trackers[0].kpis.map((k) => k.id)).toEqual(['pla-sorties']);
    expect(planRefresh([tracker('only-static', [kpi('a', 300, { static: true })])], emptyState(), NOW, { count: 1 }).trackers).toEqual([]);
    expect(planRefresh([t], emptyState(), NOW, { count: 1, only: 'taiwan-conflict' }).trackers[0].kpis.map((k) => k.id)).toEqual(['pla-sorties']);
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
      tracker('wanted', [kpi('a', 3), kpi('b', 10)], { kpisLastRun: new Date(NOW.getTime() - 3_600_000).toISOString() }),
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

describe('effort-aware retry (2026-12-18: 5 searches for 10 KPIs found none)', () => {
  const thin = { lastAttempt: daysAgo(2), notFound: ['a', 'b'], checked: 10, found: 0, searches: 5, fetches: 3 };
  const thorough = { lastAttempt: daysAgo(5), notFound: ['a'], checked: 10, found: 0, searches: 12, fetches: 9 };

  it('a session with fewer searches than KPIs is due again after two days, its not-found KPIs not pushed back', () => {
    expect(underResearched(thin)).toBe(true);
    expect(underResearched({ lastAttempt: daysAgo(2), notFound: [] })).toBe(false); // unknown effort is not held against it
    expect(trackerCooldownDays(thin, 7)).toBe(UNDER_RESEARCHED_RETRY_DAYS);
    const plan = planRefresh([tracker('thin', [kpi('a', 300), kpi('b', 200), kpi('c', 100)])],
      { ...emptyState(), trackers: { thin } }, NOW, { count: 8 });
    expect(plan.trackers.map((t) => t.slug)).toEqual(['thin']);
    expect(plan.trackers[0].kpis.map((k) => [k.id, k.retry])).toEqual([['a', false], ['b', false], ['c', false]]);
    expect(plan.trackers[0].previousEffort).toEqual({ searches: 5, checked: 10, found: 0 });
    expect(renderBrief(plan.trackers[0])).toMatch(/THE PREVIOUS ATTEMPT ran 5 WebSearch queries for 10 KPIs/);
  });

  it('a thorough attempt that found nothing keeps the full 7 days even when the rotation shrinks the cooldown', () => {
    expect(trackerCooldownDays(thorough, 4)).toBe(7);
    expect(trackerCooldownDays({ ...thorough, found: 3 }, 4)).toBe(4);
  });

  it('shrinks the cooldown with a raised size so the pool does not run dry, and keeps 7 at the default', () => {
    const inputs = Array.from({ length: 40 }, (_, i) => tracker(`t${String(i).padStart(2, '0')}`, [kpi('a', 100)]));
    const state = { ...emptyState(), trackers: { t00: { lastAttempt: daysAgo(4.5), notFound: [] } } };
    expect(planRefresh(inputs, state, NOW, { count: 8 }).skipped.cooldown).toEqual(['t00']);
    const big = planRefresh(inputs, state, NOW, { count: 16 });
    expect(big.cooldownDays).toBe(3); // 40 eligible / 16
    expect(big.skipped.cooldown).toEqual([]);
  });
});

describe('adaptive size and the quota trim', () => {
  const trend = { date: '2026-12-19', live: 985, stale: 823, share: 0.84, threshold: 0.5, belowThreshold: false, change3d: -0.06, change7d: -0.11,
    slopePerDay: -0.02, reVerifiedPerDay: 12, rotationPerDay: 8, projectedDays: null, projectedDate: null, share30: 0.6, neededPerDay: 16 };

  it('reads KPI_REFRESH_ADAPTIVE (unset = on)', () => {
    expect(adaptiveEnabled(undefined)).toBe(true);
    expect(adaptiveEnabled('')).toBe(true);
    for (const off of ['off', 'false', '0', 'no', ' OFF ']) expect(adaptiveEnabled(off)).toBe(false);
  });

  it('decides the size from the trend, the floor and the last decision in the state file', () => {
    const size = decideSize({ floor: 8, adaptive: true, state: emptyState(), trend, now: NOW });
    expect(size).toMatchObject({ count: 12, direction: 'up', floor: 8 });
    expect(size.trendLine).toMatch(/823\/985/);
  });

  const nightly = (level: string, hoursAgo: number, utilization: number | null = null) =>
    ({ level, utilization, observedAt: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString() }) as never;
  const ok = { level: 'ok', utilization: null } as never;

  it('allows a raised plan only with room in the probe and the nightly reading', () => {
    expect(raiseAllowed(ok, nightly('ok', 18), NOW).allowed).toBe(true);
    expect(raiseAllowed(ok, null, NOW).allowed).toBe(true);
    expect(raiseAllowed({ level: 'ok', utilization: 0.55 } as never, null, NOW).allowed).toBe(false);
    expect(raiseAllowed({ level: 'warn', utilization: 0.86 } as never, null, NOW).allowed).toBe(false);
    expect(raiseAllowed(null, null, NOW).allowed).toBe(false);
    expect(raiseAllowed(ok, nightly('warn', 18, 0.88), NOW).detail).toMatch(/nightly's last reading was warn/);
    expect(raiseAllowed(ok, nightly('warn', 72, 0.88), NOW).allowed).toBe(true); // too old to count
  });

  it('trims a raised plan to the floor (its first trackers) and leaves a floor-size plan alone', () => {
    const inputs = Array.from({ length: 14 }, (_, i) => tracker(`t${String(i).padStart(2, '0')}`, [kpi('a', 100 + i)]));
    const plan: Plan = planRefresh(inputs, emptyState(), NOW, { count: 12 });
    plan.adaptive = { ...decideSize({ floor: 8, adaptive: true, state: emptyState(), trend, now: NOW }), cooldownDays: 7 };
    const no = { allowed: false, detail: 'the nightly\'s last reading was warn' };
    const cut = trimPlan(plan, no);
    expect(cut.trackers.map((t) => t.slug)).toEqual(plan.trackers.slice(0, 8).map((t) => t.slug));
    expect(cut.adaptive!.trimmed).toMatch(/12 → 8 trackers: the nightly's last reading was warn/);
    expect(trimPlan(plan, { allowed: true, detail: '' })).toBe(plan);
    const small = { ...plan, trackers: plan.trackers.slice(0, 8) };
    expect(trimPlan(small, no)).toBe(small);
    const manual = { ...plan, adaptive: undefined };
    expect(trimPlan(manual, no)).toBe(manual);
  });
});

describe('KPIs contradicted by the tracker\'s own events (check-kpi-contradictions.ts)', () => {
  const contradicted = new Map([['wrong', new Set(['rate'])]]);

  it('counts a contradicted KPI as stale whatever its date, and checks it first', () => {
    const plan = planRefresh(
      [tracker('wrong', [kpi('old', 90), kpi('rate', 2)])],
      emptyState(), NOW, { count: 1, contradicted },
    );
    expect(plan.trackers[0].kpis.map((k) => k.id)).toEqual(['rate', 'old']);
    expect(plan.trackers[0].kpis[0].contradicted).toBe(true);
    expect(plan.trackers[0].staleCount).toBe(2);
    expect(plan.trackers[0].contradictedCount).toBe(1);
    expect(renderBrief(plan.trackers[0])).toMatch(/id "rate".*states a different figure/);
  });

  it('puts a tracker with a contradiction ahead of trackers with more stale KPIs', () => {
    const plan = planRefresh(
      [
        tracker('many', [kpi('a', 300), kpi('b', 200), kpi('c', 100)]),
        tracker('wrong', [kpi('rate', 1)]),
      ],
      emptyState(), NOW, { count: 2, contradicted },
    );
    expect(plan.trackers.map((t) => t.slug)).toEqual(['wrong', 'many']);
  });

  it('a fresh tracker with no contradiction is still not picked, and no map changes nothing', () => {
    const inputs = [tracker('fresh', [kpi('a', 1)]), tracker('many', [kpi('a', 300)])];
    expect(planRefresh(inputs, emptyState(), NOW, { count: 2, contradicted }).trackers.map((t) => t.slug)).toEqual(['many']);
    expect(planRefresh(inputs, emptyState(), NOW, { count: 2 })).toEqual(planRefresh(inputs, emptyState(), NOW, { count: 2, contradicted: new Map() }));
  });

  it('waits at most 2 days after an attempt instead of the full cooldown', () => {
    const state = (d: number) => ({ ...emptyState(), trackers: { wrong: { lastAttempt: daysAgo(d), notFound: [] } } });
    const t = [tracker('wrong', [kpi('rate', 1)])];
    expect(planRefresh(t, state(1), NOW, { count: 1, contradicted }).skipped.cooldown).toEqual(['wrong']);
    expect(planRefresh(t, state(3), NOW, { count: 1, contradicted }).trackers.map((x) => x.slug)).toEqual(['wrong']);
    expect(planRefresh([tracker('wrong', [kpi('rate', 60)])], state(3), NOW, { count: 1 }).skipped.cooldown).toEqual(['wrong']);
  });

  it('still respects the 24 h skip for a recently updated tracker', () => {
    const plan = planRefresh([tracker('wrong', [kpi('rate', 1)], { kpisLastRun: daysAgo(0.5) })], emptyState(), NOW, { count: 1, contradicted });
    expect(plan.trackers).toEqual([]);
    expect(plan.skipped.recentlyUpdated).toEqual(['wrong']);
  });
});
