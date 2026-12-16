import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  evaluate,
  collectStaleKpis,
  collectFreshness,
  renderKpiSummary,
  splitStaleKpis,
  type TrackerFreshness,
} from '../scripts/check-data-freshness.js';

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
    expect(r.stale.map(k => `${k.slug}/${k.id}`)).toEqual(['ukraine-war/undated', 'gaza-war/older', 'ukraine-war/old']);
    expect(r.stale[1].ageDays).toBe(190);
  });

  it('ignores historical and inactive trackers and day counters', () => {
    const root = fixture({
      'tlatelolco-1968': { temporal: 'historical', kpis: [kpi('deaths', '2025-01-01')] },
      'old-war': { status: 'archived', kpis: [kpi('x', '2025-01-01')] },
      'iran-conflict': { kpis: [kpi('days', '2026-01-01', { dayCounter: { from: 'startDate' } })] },
    });
    expect(collectStaleKpis(NOW, root)).toEqual({ liveCount: 0, stale: [] });
  });

  it('ignores frozen trackers: they are paused on purpose, not stalled', () => {
    const root = fixture({
      'fusion-energy': { frozen: { since: '2026-12-01', reason: 'Prune: quiet' }, kpis: [kpi('x', '2025-01-01')] },
    });
    expect(collectStaleKpis(NOW, root)).toEqual({ liveCount: 0, stale: [] });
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
