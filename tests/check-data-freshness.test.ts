import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  evaluate,
  collectStaleKpis,
  collectFreshness,
  renderKpiSummary,
  splitStaleKpis,
  verdict,
  renderAlert,
  readRotation,
  describeRuns,
  type TrackerFreshness,
} from '../scripts/check-data-freshness.js';
import type { KpiTrend } from '../scripts/kpi-refresh-trend.js';

const t = (slug: string, daysSince: number | null, cadenceDays = 1): TrackerFreshness => ({
  slug,
  lastRun: daysSince === null ? null : new Date(Date.now() - daysSince * 86_400_000).toISOString(),
  daysSince,
  cadenceDays,
  overdueRatio: daysSince === null ? null : daysSince / cadenceDays,
});

describe('check-data-freshness', () => {
  it('is healthy when the fleet is moving', () => {
    const r = evaluate([t('a', 0), t('b', 1), t('c', 5)]);
    expect(r.healthy).toBe(true);
    expect(r.reasons).toEqual([]);
    expect(r.freshest?.slug).toBe('a');
    expect(r.stalest?.slug).toBe('c');
  });

  it('reports when nothing has been updated recently', () => {
    // This is the shape of the outage that ran undetected for two weeks:
    // agents never ran, so no tracker advanced at all.
    const r = evaluate([t('a', 14), t('b', 20), t('c', 30)]);
    expect(r.healthy).toBe(false);
    expect(r.reasons.join(' ')).toMatch(/Nothing updated in 14d/);
  });

  it('tolerates individual quiet trackers while the fleet moves', () => {
    // Historical arcs legitimately go silent — one stale tracker is not an alert.
    const fleet = Array.from({ length: 20 }, (_, i) => t(`live-${i}`, 1));
    const r = evaluate([...fleet, t('tlatelolco-1968', 400, 365)]);
    expect(r.healthy).toBe(true);
  });

  it('catches a slow bleed where most of the fleet drifts past its horizon', () => {
    // A couple of trackers keep the primary check satisfied while everything
    // else silently rots — the state this repo was actually in.
    const stale = Array.from({ length: 19 }, (_, i) => t(`stale-${i}`, 60, 7));
    const r = evaluate([...stale, t('fresh', 0)]);
    expect(r.healthy).toBe(false);
    expect(r.reasons.join(' ')).toMatch(/past their own configured cadence/);
  });

  it('treats an unknown lastRun as stale rather than healthy', () => {
    const r = evaluate([t('a', null), t('b', null)]);
    expect(r.healthy).toBe(false);
    expect(r.staleCount).toBe(2);
  });

  it('judges each tracker against its own cadence, not a flat day count', () => {
    // The exact pair the flat 30-day threshold could not tell apart: a 7-day
    // tracker 66 days behind is badly stalled (9.4x); a 180-day arc 88 days
    // behind is early. Measured against a flat 30 days both look identical.
    const stalled = t('uap-disclosure', 66, 7);
    const healthy = t('september-11', 88, 180);
    expect(stalled.overdueRatio).toBeGreaterThan(2);
    expect(healthy.overdueRatio).toBeLessThan(1);

    // A fleet of slow arcs sitting inside their cadence must not alarm, even
    // though every one of them is far past 30 days.
    const arcs = Array.from({ length: 20 }, (_, i) => t(`arc-${i}`, 88, 180));
    expect(evaluate([t('live', 0, 1), ...arcs]).healthy).toBe(true);
  });

  it('reports rather than passing when there are no trackers', () => {
    const r = evaluate([]);
    expect(r.healthy).toBe(false);
    expect(r.reasons.join(' ')).toMatch(/No active trackers/);
  });
});

describe('check-data-freshness: live KPIs (E4-02)', () => {
  const NOW = new Date('2026-12-08T12:00:00Z');

  function fixture(trackers: Record<string, { status?: string; temporal?: string; frozen?: object; kpis: object[] }>): string {
    const root = mkdtempSync(join(tmpdir(), 'freshness-kpis-'));
    for (const [slug, t] of Object.entries(trackers)) {
      mkdirSync(join(root, 'trackers', slug, 'data'), { recursive: true });
      writeFileSync(
        join(root, 'trackers', slug, 'tracker.json'),
        JSON.stringify({ status: t.status ?? 'active', ...(t.temporal ? { temporal: t.temporal } : {}), ...(t.frozen ? { frozen: t.frozen } : {}) }),
      );
      writeFileSync(join(root, 'trackers', slug, 'data', 'kpis.json'), JSON.stringify(t.kpis));
    }
    return root;
  }

  const kpi = (id: string, lastUpdated?: string, extra: object = {}) => ({ id, label: id.toUpperCase(), lastUpdated, ...extra });

  it('lists every live KPI older than 30 days or undated, oldest first', () => {
    const root = fixture({
      'ukraine-war': { kpis: [kpi('fresh', '2026-12-01'), kpi('old', '2026-09-25'), kpi('undated')] },
      'gaza-war': { temporal: 'live', kpis: [kpi('older', '2026-06-01')] },
    });
    const r = collectStaleKpis(NOW, root);
    expect(r.liveCount).toBe(4);
    expect(r.freshAges).toEqual([7]); // the pace and the projection read these
    expect(r.stale.map(k => `${k.slug}/${k.id}`)).toEqual(['ukraine-war/undated', 'gaza-war/older', 'ukraine-war/old']);
    expect(r.stale[1].ageDays).toBe(190);
  });

  it('ignores historical and inactive trackers and day counters', () => {
    const root = fixture({
      'tlatelolco-1968': { temporal: 'historical', kpis: [kpi('deaths', '2025-01-01')] },
      'old-war': { status: 'archived', kpis: [kpi('x', '2025-01-01')] },
      'iran-conflict': { kpis: [kpi('days', '2026-01-01', { dayCounter: { from: 'startDate' } })] },
    });
    expect(collectStaleKpis(NOW, root)).toEqual({ liveCount: 0, stale: [], freshAges: [] });
  });

  it('leaves static KPIs (a closed period\'s figure) out of the stale share and the count', () => {
    const root = fixture({
      'taiwan-conflict': { kpis: [kpi('adiz-incursions-2022', '2026-03-22', { static: true }), kpi('pla-sorties', '2026-03-22')] },
    });
    const r = collectStaleKpis(NOW, root);
    expect(r.liveCount).toBe(1);
    expect(r.stale.map((k) => k.id)).toEqual(['pla-sorties']);
  });

  it('ignores frozen trackers: they are paused on purpose, not stalled', () => {
    const root = fixture({
      'fusion-energy': { frozen: { since: '2026-12-01', reason: 'Prune: quiet' }, kpis: [kpi('x', '2025-01-01')] },
    });
    expect(collectStaleKpis(NOW, root)).toEqual({ liveCount: 0, stale: [], freshAges: [] });
    writeFileSync(join(root, 'trackers', 'fusion-energy', 'data', 'update-log.json'), JSON.stringify({ lastRun: '2026-09-01T00:00:00Z' }));
    expect(collectFreshness(NOW, root)).toEqual([]);
  });

  const healthyFleet = [t('a', 0), t('b', 1)];

  it('alerts when most live KPIs are stale, even while events move', () => {
    // The 2026-12-07 state: trackers updated daily, 73% of their KPIs > 90 days.
    const stale = Array.from({ length: 8 }, (_, i) => ({ slug: 's', id: `k${i}`, label: '', lastUpdated: '2026-09-01', ageDays: 98 }));
    const r = evaluate(healthyFleet, { liveCount: 10, stale });
    expect(r.healthy).toBe(false);
    expect(r.reasons.join(' ')).toMatch(/8\/10 KPIs on live trackers \(80%\)/);
  });

  it('stays quiet for a few slow figures', () => {
    const stale = [{ slug: 's', id: 'gdp', label: '', lastUpdated: '2026-06-30', ageDays: 161 }];
    expect(evaluate(healthyFleet, { liveCount: 10, stale }).healthy).toBe(true);
  });

  it('renders a per-tracker summary table', () => {
    const out = renderKpiSummary({
      liveCount: 3,
      stale: [
        { slug: 'gaza-war', id: 'older', label: '', lastUpdated: '2026-06-01', ageDays: 190 },
        { slug: 'gaza-war', id: 'old', label: '', lastUpdated: '2026-09-01', ageDays: 98 },
      ],
    });
    expect(out).toContain('2 of 3 KPIs on live trackers (0 undated, 2 dated more than 30d ago)');
    expect(out).toContain('| gaza-war | 2 | 0 | older (190d) |');
  });

  // #544: an undated KPI was never stamped; a dated one was checked once and
  // not since. They need different fixes, so the alarm says which it is.
  it('splits stale KPIs into undated and dated-but-old, in the alarm text too', () => {
    const kpis = {
      liveCount: 4,
      stale: [
        { slug: 's', id: 'never', label: '', lastUpdated: null, ageDays: null },
        { slug: 's', id: 'a', label: '', lastUpdated: '2026-09-01', ageDays: 98 },
        { slug: 's', id: 'b', label: '', lastUpdated: '2026-08-01', ageDays: 129 },
      ],
    };
    expect(splitStaleKpis(kpis)).toEqual({ undated: 1, old: 2 });
    const r = evaluate(healthyFleet, kpis);
    expect(r.reasons.join(' ')).toMatch(/3\/4 KPIs .*\(1 undated, 2 dated more than 30d ago\)/);
    expect(renderKpiSummary(kpis)).toContain('| s | 3 | 1 | never (undated) |');
  });
});

describe('check-data-freshness: the alarm rings only when the KPI self-heal fails (#544)', () => {
  const kpiStale = (n: number, live: number) => ({
    liveCount: live,
    stale: Array.from({ length: n }, (_, i) => ({ slug: 's', id: `k${i}`, label: '', lastUpdated: '2026-09-01', ageDays: 98 })),
  });
  const fleet = [t('a', 0), t('b', 1)];
  const trend: KpiTrend = {
    date: '2026-12-19', live: 985, stale: 823, share: 0.8355, threshold: 0.5, belowThreshold: false, change3d: -0.065, change7d: -0.111,
    slopePerDay: -0.019, reVerifiedPerDay: 21.3, rotationPerDay: 8.1, projectedDays: 16, projectedDate: '2027-01-04', share30: 0.29, neededPerDay: 15.9,
  };
  const healing = { state: 'healing' as const, reasons: [], notify: false, recovered: false };
  const failing = { state: 'failing' as const, reasons: ['the share stayed flat over 3 days (84 % → 84 %)'], notify: true, recovered: false };

  it('healing: a stale share over the threshold is green and silent', () => {
    const v = verdict(evaluate(fleet, kpiStale(8, 10)), healing);
    expect(v).toMatchObject({ alertDue: false, notify: false, closeIssue: false, kpiFailing: false });
  });

  it('failing: red and notified once; a second run the same day stays red and quiet', () => {
    expect(verdict(evaluate(fleet, kpiStale(8, 10)), failing)).toMatchObject({ alertDue: true, notify: true, kpiFailing: true });
    expect(verdict(evaluate(fleet, kpiStale(8, 10)), { ...failing, notify: false })).toMatchObject({ alertDue: true, notify: false });
  });

  it('stale trackers alert as before, whatever the KPIs do', () => {
    const v = verdict(evaluate([t('a', 14), t('b', 20)], kpiStale(8, 10)), healing);
    expect(v).toMatchObject({ alertDue: true, notify: true, kpiFailing: false });
    expect(v.otherReasons.join()).toMatch(/Nothing updated in 14d/);
  });

  it('closes the issue only when the share is under the threshold and nothing else is stale', () => {
    const recovered = { state: 'ok' as const, reasons: [], notify: false, recovered: true };
    expect(verdict(evaluate(fleet, kpiStale(4, 10)), recovered).closeIssue).toBe(true);
    expect(verdict(evaluate([t('a', 14)], kpiStale(4, 10)), recovered).closeIssue).toBe(false);
  });

  it('the alert says what the self-heal did and what it could not fix', () => {
    const report = evaluate(fleet, kpiStale(8, 10));
    const rotation = {
      runs: [
        { at: '2026-12-18T08:35:11Z', trackers: 8, checked: 80, changed: 10, verified: 14 },
        { at: '2026-12-19T08:35:11Z', trackers: 8, checked: 77, changed: 10, verified: 11 },
      ],
      adaptive: { count: 12, changedAt: '2026-12-19T08:29:00Z', reason: 'raised 8 → 12' },
      notFound: { 'cuba-crises': ['a', 'b', 'c'], 'nato-us-tensions': ['x'] },
    };
    const text = renderAlert(report, verdict(report, failing), trend, failing, rotation);
    expect(text).toMatch(/Stale KPIs are not healing/);
    expect(text).toMatch(/stayed flat over 3 days/);
    expect(text).toMatch(/runs 12 trackers a day \(raised 8 → 12\)/);
    expect(text).toMatch(/12-19: 21 of 77 KPIs on 8 trackers \(10 changed, 11 verified\) · 12-18: 24 of 80/);
    expect(text).toMatch(/4 KPIs the rotation looked for and could not confirm, on 2 trackers \(cuba-crises 3, nato-us-tensions 1\)/);
    expect(text).toMatch(/needed is 15.9 KPIs\/day against 21.3 now/);
  });

  it('reads the rotation state, and an absent one as empty', () => {
    expect(readRotation('/nonexistent/kpi-refresh.json')).toEqual({ runs: [], adaptive: null, notFound: {} });
    expect(describeRuns([])).toBe('no run recorded');
  });
});

describe('check-data-freshness CLI: series, exit code and once-a-day alert', () => {
  const ROOT = process.cwd();
  const NOW = '2026-12-19T18:00:00Z';
  function box(opts: { fresh: number; total: number; runs: object[]; points: object[]; lastAlertDate?: string | null }) {
    const root = mkdtempSync(join(tmpdir(), 'freshness-cli-'));
    mkdirSync(join(root, 'trackers', 'live', 'data'), { recursive: true });
    mkdirSync(join(root, 'public', '_metrics'), { recursive: true });
    writeFileSync(join(root, 'trackers', 'live', 'tracker.json'), JSON.stringify({ status: 'active', ai: { updateIntervalDays: 1 } }));
    writeFileSync(join(root, 'trackers', 'live', 'data', 'update-log.json'), JSON.stringify({ lastRun: '2026-12-19T14:00:00Z' }));
    // `fresh` KPIs re-verified over the last 7 days, the rest 90 days old.
    const kpis = Array.from({ length: opts.total }, (_, i) => ({
      id: `k${i}`, label: `K${i}`,
      lastUpdated: i < opts.fresh ? new Date(Date.parse(NOW) - (i % 7) * 86_400_000).toISOString().slice(0, 10) : '2026-09-20',
    }));
    writeFileSync(join(root, 'trackers', 'live', 'data', 'kpis.json'), JSON.stringify(kpis));
    writeFileSync(join(root, 'public', '_metrics', 'kpi-refresh.json'), JSON.stringify({ version: 1, trackers: {}, runs: opts.runs }));
    writeFileSync(join(root, 'public', '_metrics', 'freshness.json'), JSON.stringify({
      version: 1, updatedAt: '', threshold: 0.5, points: opts.points, trend: null,
      alarm: { state: null, lastAlertDate: opts.lastAlertDate ?? null, recoveredAt: null },
    }));
    return root;
  }
  const run = (root: string) => {
    const out = join(root, 'gh-output');
    const r = spawnSync('npx', ['tsx', join(ROOT, 'scripts/check-data-freshness.ts'), '--root', root, '--now', NOW, '--alert-out', join(root, 'alert.txt')],
      { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: '' } });
    return { status: r.status, out: existsSync(out) ? readFileSync(out, 'utf8') : '', series: JSON.parse(readFileSync(join(root, 'public/_metrics/freshness.json'), 'utf8')), stderr: r.stderr };
  };
  const pt = (date: string, stale: number, live = 100) => ({ date, at: `${date}T18:00:00Z`, live, stale, undated: 0, share: stale / live, source: 'check' });
  const runs = [{ at: '2026-12-18T08:35:00Z', trackers: 8, checked: 80, changed: 10, verified: 14 }, { at: '2026-12-19T08:35:00Z', trackers: 8, checked: 77, changed: 10, verified: 11 }];

  it('healing: exit 0, nothing to notify, and today\'s point and trend in the series', () => {
    // 28 of 100 KPIs re-verified in the last week (4 a day): 72 % stale, falling from 80 %, under 50 % in 6 days.
    const root = box({ fresh: 28, total: 100, runs, points: [pt('2026-12-12', 90), pt('2026-12-16', 80)] });
    const r = run(root);
    expect(r.status, r.stderr).toBe(0);
    expect(r.out).toContain('kpi_state=healing');
    expect(r.out).toContain('notify=false');
    expect(r.series.points.map((p: { date: string }) => p.date)).toEqual(['2026-12-12', '2026-12-16', '2026-12-19']);
    expect(r.series.points[2]).toMatchObject({ live: 100, stale: 72, reVerified7d: 28, source: 'check' });
    expect(r.series.trend.projectedDate).toBeTruthy();
    expect(r.series.alarm).toMatchObject({ state: 'healing', lastAlertDate: null });
  });

  it('failing: exit 1 and notify once; the same day again stays red without notifying', () => {
    const root = box({ fresh: 28, total: 100, runs, points: [pt('2026-12-16', 70)] }); // rose from 70 % to 72 %
    const first = run(root);
    expect(first.status).toBe(1);
    expect(first.out).toContain('kpi_state=failing');
    expect(first.out).toContain('notify=true');
    expect(readFileSync(join(root, 'alert.txt'), 'utf8')).toMatch(/rose over 3 days \(70 % → 72 %\)/);
    expect(first.series.alarm.lastAlertDate).toBe('2026-12-19');
    const second = run(root);
    expect(second.status).toBe(1);
    expect(second.out).toContain('notify=false');
  });

  it('recovered: under the threshold, exit 0 and close the issue', () => {
    const root = box({ fresh: 60, total: 100, runs, points: [pt('2026-12-16', 55)] });
    const r = run(root);
    expect(r.status).toBe(0);
    expect(r.out).toContain('close_issue=true');
    expect(r.series.alarm.state).toBe('ok');
    expect(r.series.alarm.recoveredAt).toBe('2026-12-19T18:00:00.000Z');
  });
});
