import { describe, it, expect } from 'vitest';
import {
  COUNT_CAP,
  SERIES_DAYS,
  chooseCount,
  computeTrend,
  cooldownDaysFor,
  daysToThreshold,
  decideKpiAlarm,
  emptySeries,
  pointDaysBefore,
  projectedShare,
  requiredPerDay,
  shareSlope,
  upsertPoint,
  weeklyLine,
  type FreshnessPoint,
  type KpiAgeProfile,
  type KpiTrend,
  type RotationRun,
} from './kpi-refresh-trend';

const NOW = new Date('2026-12-19T18:00:00Z');
const DAY = 86_400_000;
const dateAgo = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString().slice(0, 10);
const point = (daysAgo: number, stale: number, live = 1000): FreshnessPoint => ({
  date: dateAgo(daysAgo), at: `${dateAgo(daysAgo)}T18:00:00Z`, live, stale, undated: 0, share: stale / live, source: 'check',
});
/** `perDay` KPIs re-verified on each of the last `days` days, the rest stale. */
const profile = (live: number, perDay: number, days = 7): KpiAgeProfile => {
  const freshAges = Array.from({ length: days }, (_, age) => Array(perDay).fill(age)).flat();
  return { live, stale: live - freshAges.length, freshAges };
};
const run = (daysAgo: number, found: number): RotationRun => ({
  at: new Date(NOW.getTime() - daysAgo * DAY - 9 * 3_600_000).toISOString(), trackers: 8, checked: 80, changed: found, verified: 0,
});
const trend = (over: Partial<KpiTrend> = {}): KpiTrend => ({
  date: '2026-12-19', live: 985, stale: 823, share: 0.8355, threshold: 0.5, belowThreshold: false,
  change3d: -0.065, change7d: -0.111, slopePerDay: -0.019, reVerifiedPerDay: 21.3, rotationPerDay: 8.1,
  projectedDays: 16, projectedDate: '2027-01-04', share30: 0.29, neededPerDay: 15.9, ...over,
});

describe('series', () => {
  it('keeps one point per UTC date (the later reading wins) and only the last 60 days', () => {
    let pts: FreshnessPoint[] = [];
    for (let d = 70; d >= 0; d--) pts = upsertPoint(pts, point(d, 900));
    pts = upsertPoint(pts, { ...point(0, 800), at: `${dateAgo(0)}T20:00:00Z` });
    expect(pts).toHaveLength(SERIES_DAYS);
    expect(pts[pts.length - 1].stale).toBe(800);
    expect(pts[0].date).toBe(dateAgo(SERIES_DAYS - 1));
  });

  it('finds the point 3 days back, or the closest earlier one within a day', () => {
    const pts = [point(4, 950), point(1, 900)];
    expect(pointDaysBefore(pts, dateAgo(0), 3)?.stale).toBe(950);
    expect(pointDaysBefore([point(6, 1)], dateAgo(0), 3)).toBeNull();
  });

  it('measures the slope after a change of denominator, not across it', () => {
    // 12-14 → 12-15 the live count dropped from 1069 to 980 (trackers archived).
    const pts = [point(6, 1000, 1069), point(5, 994, 1069), point(4, 894, 980), point(3, 887, 985), point(2, 872, 985), point(1, 847, 985), point(0, 823, 985)];
    const slope = shareSlope(pts, dateAgo(0))!;
    expect(slope).toBeLessThan(-0.015);
    expect(slope).toBeGreaterThan(-0.025);
    expect(shareSlope(pts.slice(-2), dateAgo(0))).toBeNull();
  });
});

describe('projection', () => {
  it('ages today\'s fresh KPIs out: the same pace that looks fast for a week settles where it can', () => {
    // 10 a day on 1000 KPIs: at most ~310 fresh at once, so the share never
    // gets under 50 %, although a straight line through a week would say it does.
    const p = profile(1000, 10);
    expect(projectedShare(p, 10, 0)).toBeCloseTo(0.93, 2);
    expect(projectedShare(p, 10, 60)).toBeCloseTo(0.69, 2);
    expect(daysToThreshold(p, 10, 0.5)).toBeNull();
    // 25 a day gets there.
    const fast = profile(1000, 25);
    expect(daysToThreshold(fast, 25, 0.5)).toBe(14); // 175 + 25t > 500
    // And the pace needed for 21 days lies between the two.
    const need = requiredPerDay(p, 0.5, 21);
    expect(need).toBeGreaterThan(10);
    expect(daysToThreshold(p, need, 0.5)!).toBeLessThanOrEqual(21);
  });
});

describe('computeTrend', () => {
  it('falling: share down over 3 and 7 days, a projected date, rotation pace from its runs', () => {
    const pts = [point(7, 950), point(3, 900), point(1, 860)];
    const t = computeTrend(pts, profile(1000, 25), [run(1, 20), run(2, 22)], NOW, 0.5);
    expect(t.share).toBeCloseTo(0.825, 3);
    expect(t.change3d).toBeCloseTo(-0.075, 3);
    expect(t.change7d).toBeCloseTo(-0.125, 3);
    expect(t.reVerifiedPerDay).toBe(25);
    expect(t.rotationPerDay).toBe(6); // 42 KPIs over 7 days
    expect(t.projectedDays).toBe(14);
    expect(t.projectedDate).toBe('2027-01-02');
  });

  it('flat: no change in 3 days and a pace that never reaches the threshold', () => {
    const t = computeTrend([point(3, 930)], profile(1000, 10), [], NOW, 0.5);
    expect(t.change3d).toBeCloseTo(0, 4);
    expect(t.projectedDays).toBeNull();
    expect(t.rotationPerDay).toBeNull();
  });

  it('rising: the share went up', () => {
    const t = computeTrend([point(3, 900)], profile(1000, 10), [], NOW, 0.5);
    expect(t.change3d).toBeGreaterThan(0);
  });

  it('under the threshold: projected 0 days', () => {
    const t = computeTrend([], profile(1000, 80), [], NOW, 0.5);
    expect(t.belowThreshold).toBe(true);
    expect(t.projectedDays).toBe(0);
  });
});

describe('chooseCount', () => {
  const base = { floor: 8, now: NOW, adaptive: true };

  it('raises by 4 when the projection is more than 21 days away', () => {
    const d = chooseCount({ ...base, previous: null, trend: trend({ projectedDays: 30, projectedDate: '2027-01-18' }) });
    expect(d).toMatchObject({ count: 12, direction: 'up' });
    expect(d.reason).toMatch(/raised 8 → 12/);
  });

  it('raises when the share did not fall in 3 days, even with a near projection', () => {
    expect(chooseCount({ ...base, previous: null, trend: trend({ change3d: 0 }) }).count).toBe(12);
  });

  it('waits 3 days between raises, then keeps raising up to the cap of 20', () => {
    const behind = trend({ projectedDays: null, projectedDate: null });
    const prev = (count: number, daysAgo: number) => ({ count, changedAt: new Date(NOW.getTime() - daysAgo * DAY).toISOString(), reason: '' });
    expect(chooseCount({ ...base, previous: prev(12, 1), trend: behind })).toMatchObject({ count: 12, direction: 'hold' });
    expect(chooseCount({ ...base, previous: prev(12, 3), trend: behind })).toMatchObject({ count: 16, direction: 'up' });
    expect(chooseCount({ ...base, previous: prev(16, 3), trend: behind }).count).toBe(COUNT_CAP);
    const atCap = chooseCount({ ...base, previous: prev(20, 5), trend: behind });
    expect(atCap).toMatchObject({ count: 20, direction: 'hold' });
    expect(atCap.reason).toMatch(/cap of 20/);
  });

  it('holds between 14 and 21 days, lowers by 4 within 14, never under the floor', () => {
    const prev = { count: 16, changedAt: new Date(NOW.getTime() - 5 * DAY).toISOString(), reason: '' };
    expect(chooseCount({ ...base, previous: prev, trend: trend({ projectedDays: 18 }) })).toMatchObject({ count: 16, direction: 'hold' });
    expect(chooseCount({ ...base, previous: prev, trend: trend({ projectedDays: 10 }) })).toMatchObject({ count: 12, direction: 'down' });
    expect(chooseCount({ ...base, previous: { ...prev, count: 10 }, trend: trend({ projectedDays: 10 }) }).count).toBe(8);
    expect(chooseCount({ ...base, previous: null, trend: trend({ projectedDays: 10 }) })).toMatchObject({ count: 8, direction: 'hold' });
  });

  it('under the threshold, lowers only while 30 days ahead keeps a 5-point margin', () => {
    const prev = { count: 12, changedAt: '2026-12-01T00:00:00Z', reason: '' };
    const below = trend({ share: 0.45, belowThreshold: true, projectedDays: 0 });
    expect(chooseCount({ ...base, previous: prev, trend: { ...below, share30: 0.40 } }).count).toBe(8);
    expect(chooseCount({ ...base, previous: prev, trend: { ...below, share30: 0.48 } }).count).toBe(12);
  });

  it('respects KPI_REFRESH_TRACKERS as the floor and KPI_REFRESH_ADAPTIVE=off as a fixed size', () => {
    expect(chooseCount({ ...base, floor: 14, previous: { count: 8, changedAt: NOW.toISOString(), reason: '' }, trend: trend() }).count).toBe(14);
    expect(chooseCount({ ...base, adaptive: false, previous: { count: 16, changedAt: NOW.toISOString(), reason: '' }, trend: trend({ projectedDays: null }) }))
      .toMatchObject({ count: 8, direction: 'hold' });
    expect(chooseCount({ ...base, previous: { count: 12, changedAt: '2026-12-01T00:00:00Z', reason: '' }, trend: null }).count).toBe(12);
  });

  it('keeps changedAt when the size does not change', () => {
    const prev = { count: 12, changedAt: '2026-12-10T08:29:00Z', reason: '' };
    expect(chooseCount({ ...base, previous: prev, trend: trend({ projectedDays: 18 }) }).changedAt).toBe(prev.changedAt);
  });
});

describe('cooldownDaysFor', () => {
  it('is 7 days at the default size and shrinks so a larger rotation does not empty the pool', () => {
    expect(cooldownDaysFor(8, 69)).toBe(7);
    expect(cooldownDaysFor(12, 69)).toBe(5);
    expect(cooldownDaysFor(16, 69)).toBe(4);
    expect(cooldownDaysFor(20, 30)).toBe(3);
  });
});

describe('decideKpiAlarm (the decision matrix)', () => {
  const runs = [run(2, 24), run(1, 21)];
  const decide = (t: KpiTrend, r = runs, lastAlertDate: string | null = null) => decideKpiAlarm({ trend: t, runs: r, now: NOW, lastAlertDate });

  it('healing: falling, projection within 30 days, rotation working → silent', () => {
    expect(decide(trend())).toEqual({ state: 'healing', reasons: [], notify: false, recovered: false });
  });

  it('watch: projection 31-45 days → still silent', () => {
    expect(decide(trend({ projectedDays: 40 }))).toMatchObject({ state: 'watch', notify: false });
  });

  it('failing: share flat or rising over 3 days', () => {
    expect(decide(trend({ change3d: 0 })).reasons.join()).toMatch(/stayed flat over 3 days/);
    expect(decide(trend({ change3d: 0.01 })).reasons.join()).toMatch(/rose over 3 days/);
  });

  it('failing: the rotation re-verified nothing twice, or stopped recording runs', () => {
    expect(decide(trend(), [run(2, 0), run(1, 0)]).reasons.join()).toMatch(/nothing on its last two runs/);
    expect(decide(trend(), [run(2, 0), run(1, 3)]).state).toBe('healing');
    expect(decide(trend(), [run(3, 20)]).reasons.join()).toMatch(/no KPI rotation run recorded since/);
    expect(decide(trend(), []).reasons.join()).toMatch(/recorded no run/);
  });

  it('failing: the projection slipped past 45 days or out of reach', () => {
    expect(decide(trend({ projectedDays: 50, projectedDate: '2027-02-07' })).reasons.join()).toMatch(/slipped to 50 days/);
    expect(decide(trend({ projectedDays: null, projectedDate: null })).reasons.join()).toMatch(/does not get under 50 %/);
  });

  it('notifies at most once a day', () => {
    const t = trend({ change3d: 0 });
    expect(decide(t, runs, null).notify).toBe(true);
    expect(decide(t, runs, '2026-12-18').notify).toBe(true);
    expect(decide(t, runs, '2026-12-19')).toMatchObject({ state: 'failing', notify: false });
  });

  it('under the threshold: ok and recovered, whatever else', () => {
    expect(decide(trend({ share: 0.49, belowThreshold: true, change3d: 0.01 }), [])).toEqual({ state: 'ok', reasons: [], notify: false, recovered: true });
  });
});

describe('weeklyLine', () => {
  it('says where the share was a week ago, the pace and the projected date, in Spanish', () => {
    const s = { ...emptySeries(0.5), points: [point(7, 860)], trend: trend() };
    expect(weeklyLine(s, NOW)).toBe('KPIs viejos: 86 % → 84 % en 7 días, ritmo 21.3/día, bajo 50 % hacia 2027-01-04');
  });

  it('says when the pace does not get there, and when there is no data', () => {
    const s = { ...emptySeries(0.5), trend: trend({ projectedDays: null, projectedDate: null, neededPerDay: 18 }) };
    expect(weeklyLine(s, NOW)).toBe('KPIs viejos: 84 %, ritmo 21.3/día, no baja de 50 % a este ritmo (haría falta 18/día)');
    expect(weeklyLine(emptySeries(0.5), NOW)).toMatch(/sin datos/);
  });
});
