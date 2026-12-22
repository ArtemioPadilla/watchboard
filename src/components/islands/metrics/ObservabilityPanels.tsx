/**
 * /metrics/ panels for the daily observability files (review items O-01,
 * AUD-03/O-02, AI-07). Each reads a file written by a workflow and fetched at
 * runtime, so numbers from after the last deploy still show:
 *   public/_metrics/latency.json   scripts/metrics/latency-ledger.ts (metrics-daily.yml)
 *   public/_metrics/audience.json  scripts/metrics/audience.ts       (metrics-daily.yml)
 *   public/_metrics/quota.json     scripts/metrics/quota.ts          (update-data.yml finalize)
 * A missing file renders an explicit "not collected yet" line, never zeros.
 */
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { LatencyFile, StageStat } from '../../../lib/latency';

export const FONT_MONO = "'JetBrains Mono', monospace";
const FONT_SERIF = "'Cormorant Garamond', serif";

export interface AudienceRowLite {
  date: string;
  telegramMembers: number | null;
  blueskyFollowers: number | null;
  githubStars: number | null;
  githubViews: number | null;
  visitors: number | null;
}
export interface AudienceFileLite {
  updatedAt: string;
  totals: {
    telegramMembers: number | null; blueskyFollowers: number | null; githubStars: number | null;
    githubViews: number | null; githubViewsDays: number; visitors7d: number | null; trackerVotes: number | null;
  };
  sources: Record<string, string>;
  notMeasured: string[];
  /** Running total by the day each star was given (audience.ts); absent in older files. */
  starHistory?: { date: string; total: number }[];
  series: AudienceRowLite[];
}
export interface QuotaReadingLite {
  observedAt: string; level: 'unknown' | 'ok' | 'warn' | 'critical' | 'rejected';
  utilization: number | null; rateLimitType: string | null; resetsAt: string | null;
}
export interface QuotaFileLite { latest: QuotaReadingLite | null; history: QuotaReadingLite[] }

/* ── Pure helpers (tested) ── */

export function formatMinutes(min: number | null): string {
  if (min == null) return '—';
  if (min < 1) return '<1 min';
  if (min < 90) return `${Math.round(min)} min`;
  if (min < 48 * 60) return `${(min / 60).toFixed(1)} h`;
  return `${(min / 1440).toFixed(1)} d`;
}

export type SloStatus = 'met' | 'missed' | 'no-data' | 'no-slo';

/** Both percentiles must be within target; a stage with no samples is "no data", not "met". */
export function sloStatus(s: StageStat): SloStatus {
  if (s.sloP50Min == null || s.sloP90Min == null) return s.n === 0 ? 'no-data' : 'no-slo';
  if (s.n === 0 || s.p50Min == null || s.p90Min == null) return 'no-data';
  return s.p50Min <= s.sloP50Min && s.p90Min <= s.sloP90Min ? 'met' : 'missed';
}

/** Ages a file whose writer has stopped: older than `maxH` it is shown as stale. */
export function isStale(iso: string | undefined, now: Date, maxH: number): boolean {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) || now.getTime() - t > maxH * 3600_000;
}

/** The total at the end of each month that gained a star. */
export function starMilestones(h: readonly { date: string; total: number }[]): { date: string; total: number }[] {
  return h.filter((s, i) => i === h.length - 1 || h[i + 1].date.slice(0, 7) !== s.date.slice(0, 7));
}

/* ── Shared bits ── */

const STATUS_STYLE: Record<SloStatus, { icon: string; label: string; color: string }> = {
  met: { icon: '✓', label: 'SLO met', color: 'var(--accent-green)' },
  missed: { icon: '✕', label: 'SLO missed', color: 'var(--accent-red)' },
  'no-data': { icon: '○', label: 'no data', color: 'var(--text-muted)' },
  'no-slo': { icon: '·', label: 'no target', color: 'var(--text-muted)' },
};

export function Panel({ title, subtitle, children, testId }: { title: string; subtitle?: string; children: ReactNode; testId: string }) {
  return (
    <section data-testid={testId} style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '8px', padding: '1.25rem', marginBottom: '1.5rem' }}>
      <h2 style={{ fontFamily: FONT_SERIF, fontSize: '1.3rem', margin: '0 0 0.25rem', color: 'var(--text-primary)' }}>{title}</h2>
      {subtitle && <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0 0 1rem' }}>{subtitle}</p>}
      {children}
    </section>
  );
}

export const cell: CSSProperties = { padding: '6px 10px', borderBottom: '1px solid var(--border)', fontSize: '0.78rem', textAlign: 'left' };
export const num: CSSProperties = { ...cell, fontFamily: FONT_MONO, textAlign: 'right' };

/* ── Latency (O-01) ── */

export function LatencyPanel({ data, now = new Date() }: { data: LatencyFile | null; now?: Date }) {
  if (!data) {
    return (
      <Panel testId="latency-panel" title="Pipeline latency" subtitle="Not collected yet — public/_metrics/latency.json is written daily by the Daily Metrics workflow.">
        <span />
      </Panel>
    );
  }
  const stale = isStale(data.generatedAt, now, 48);
  return (
    <Panel
      testId="latency-panel"
      title={`Pipeline latency · last ${data.windowDays} days`}
      subtitle={`p50 / p90 per stage over ${data.counts.items} detected items (${data.counts.datedItems} with a trusted publication date, ${data.counts.alerted} alerted, ${data.counts.committed} committed, ${data.counts.live} live). Updated ${data.generatedAt.slice(0, 16).replace('T', ' ')} UTC${stale ? ' — stale' : ''}.`}
    >
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', color: 'var(--text-secondary)' }}>
          <thead>
            <tr>
              <th style={cell}>Stage</th>
              <th style={num}>n</th>
              <th style={num}>p50</th>
              <th style={num}>p90</th>
              <th style={num}>Target p50 / p90</th>
              <th style={cell}>Status</th>
            </tr>
          </thead>
          <tbody>
            {data.stages.map((s) => {
              const st = STATUS_STYLE[sloStatus(s)];
              return (
                <tr key={s.id} data-stage={s.id}>
                  <td style={cell}>{s.label}</td>
                  <td style={num}>{s.n}{s.negative ? <span title="items where the later stamp came first (already in the data before detection)"> (+{s.negative} neg.)</span> : null}</td>
                  <td style={num}>{formatMinutes(s.p50Min)}</td>
                  <td style={num}>{formatMinutes(s.p90Min)}</td>
                  <td style={num}>{s.sloP50Min != null ? `${formatMinutes(s.sloP50Min)} / ${formatMinutes(s.sloP90Min ?? null)}` : '—'}</td>
                  <td style={{ ...cell, color: st.color, fontFamily: FONT_MONO }}>{st.icon} {st.label}</td>
                </tr>
              );
            })}
            <tr data-stage="lead">
              <td style={cell} title="Our first detection of a story vs the first tier 1–2 source to publish it. Positive = a tier 3–4 source had it first.">Lead vs first tier 1–2 source</td>
              <td style={num}>{data.lead.n}</td>
              <td style={num}>{data.lead.p50Min == null ? '—' : `${data.lead.p50Min > 0 ? '+' : ''}${formatMinutes(Math.abs(data.lead.p50Min))}${data.lead.p50Min < 0 ? ' behind' : ''}`}</td>
              <td style={num}>{data.lead.p90Min == null ? '—' : `${data.lead.p90Min > 0 ? '+' : ''}${formatMinutes(Math.abs(data.lead.p90Min))}${data.lead.p90Min < 0 ? ' behind' : ''}`}</td>
              <td style={num}>—</td>
              <td style={{ ...cell, fontFamily: FONT_MONO }}>{data.lead.ahead} of {data.lead.n} ahead</td>
            </tr>
          </tbody>
        </table>
      </div>
      {data.notes.length > 0 && (
        <ul style={{ margin: '0.75rem 0 0', paddingLeft: '1.1rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
          {data.notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}
    </Panel>
  );
}

/* ── Audience (AUD-03 / O-02) ── */

type SeriesKey = 'telegramMembers' | 'blueskyFollowers' | 'githubStars' | 'githubViews';
const SERIES: { key: SeriesKey; label: string }[] = [
  { key: 'githubViews', label: 'GitHub repo views / day' },
  { key: 'blueskyFollowers', label: 'Bluesky followers' },
  { key: 'telegramMembers', label: 'Telegram members' },
  { key: 'githubStars', label: 'GitHub stars' },
];

/** One series, one hue, 2px line, hover dots with a tooltip; the table below is the accessible view. */
function MiniLine({ rows, k, label }: { rows: AudienceRowLite[]; k: SeriesKey; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = rows.map((r, i) => ({ i, date: r.date, v: r[k] })).filter((p): p is { i: number; date: string; v: number } => typeof p.v === 'number');
  const W = 260, H = 64, PAD = 6;
  if (pts.length === 0) {
    return <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', height: H, display: 'flex', alignItems: 'center' }}>not measured</div>;
  }
  const max = Math.max(...pts.map((p) => p.v), 1);
  const span = Math.max(rows.length - 1, 1);
  const x = (i: number) => PAD + (i / span) * (W - 2 * PAD);
  const y = (v: number) => H - PAD - (v / max) * (H - 2 * PAD);
  const d = pts.map((p, j) => `${j ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const h = hover != null ? pts[hover] : null;
  return (
    <div style={{ position: 'relative' }}>
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: ${pts.length} days, latest ${pts[pts.length - 1].v}`} style={{ display: 'block', overflow: 'visible' }}>
        <line x1={PAD} x2={W - PAD} y1={H - PAD} y2={H - PAD} stroke="var(--border)" strokeWidth={1} />
        <path d={d} fill="none" stroke="var(--accent-blue)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {pts.length === 1 && <circle cx={x(pts[0].i)} cy={y(pts[0].v)} r={4} fill="var(--accent-blue)" stroke="var(--bg-card)" strokeWidth={2} />}
        {h && <circle cx={x(h.i)} cy={y(h.v)} r={4} fill="var(--accent-blue)" stroke="var(--bg-card)" strokeWidth={2} />}
        {pts.map((p, j) => (
          <rect key={p.date} x={x(p.i) - 6} y={0} width={12} height={H} fill="transparent"
            onMouseEnter={() => setHover(j)} onMouseLeave={() => setHover(null)} />
        ))}
      </svg>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: FONT_MONO, fontSize: '0.75rem', color: 'var(--text-muted)' }}>
        <span>{pts[0].date.slice(5)}: {pts[0].v.toLocaleString('en-US')}</span>
        <span>{pts[pts.length - 1].date.slice(5)}: {pts[pts.length - 1].v.toLocaleString('en-US')}</span>
      </div>
      {h && (
        <div style={{ position: 'absolute', top: -4, right: 0, fontFamily: FONT_MONO, fontSize: '0.75rem', color: 'var(--text-secondary)', background: 'var(--bg-card)', padding: '0 4px' }}>
          {h.date}: {h.v}
        </div>
      )}
    </div>
  );
}

export function AudiencePanel({ data, visits7d = null }: { data: AudienceFileLite | null; visits7d?: number | null }) {
  if (!data) {
    return (
      <Panel testId="audience-panel" title="Audience" subtitle="Not collected yet — public/_metrics/audience.json is written daily by the Daily Metrics workflow.">
        <span />
      </Panel>
    );
  }
  const t = data.totals;
  const fmt = (v: number | null) => (v == null ? '—' : v.toLocaleString('en-US'));
  const tiles: [string, string, string?][] = [
    ['Visits, last 7 d', fmt(visits7d), visits7d == null ? 'not measured' : 'the same count as the chart above'],
    ['Bluesky followers', fmt(t.blueskyFollowers)],
    ['Telegram members', fmt(t.telegramMembers), t.telegramMembers == null ? data.sources.telegram : undefined],
    ['GitHub stars', fmt(t.githubStars)],
    ['GitHub views archived', fmt(t.githubViews), `${t.githubViewsDays} day(s) archived`],
    ['/vote total', fmt(t.trackerVotes)],
  ];
  const rows = data.series.slice(-90);
  const problems = Object.entries(data.sources).filter(([, v]) => v !== 'ok');
  return (
    <Panel testId="audience-panel" title="Audience" subtitle={`Daily series, last ${rows.length} day(s). Updated ${data.updatedAt.slice(0, 16).replace('T', ' ')} UTC. A dash is "not measured", never zero.`}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '1px', background: 'var(--border)', marginBottom: '1rem' }}>
        {tiles.map(([label, value, sub]) => (
          <div key={label} style={{ background: 'var(--bg-card)', padding: '0.75rem' }}>
            <div style={{ fontFamily: FONT_MONO, fontSize: '0.75rem', letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>{label}</div>
            <div style={{ fontFamily: FONT_SERIF, fontSize: '1.6rem', fontWeight: 700, color: 'var(--text-primary)' }}>{value}</div>
            {sub && <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{sub}</div>}
          </div>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '1rem' }}>
        {SERIES.map(({ key, label }) => (
          <div key={key}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>{label}</div>
            <MiniLine rows={rows} k={key} label={label} />
          </div>
        ))}
      </div>
      {data.starHistory && data.starHistory.length > 1 && (
        <p style={{ margin: '0.75rem 0 0', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
          GitHub stars since the first, {data.starHistory[0].date}: {starMilestones(data.starHistory).map((s) => `${s.date.slice(0, 7)} ${s.total}`).join(' · ')}.
        </p>
      )}
      <details style={{ marginTop: '1rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
        <summary style={{ cursor: 'pointer' }}>Table view and sources</summary>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '0.5rem' }}>
            <thead><tr><th style={cell}>Date</th>{SERIES.map((s) => <th key={s.key} style={num}>{s.label}</th>)}</tr></thead>
            <tbody>
              {[...rows].reverse().slice(0, 30).map((r) => (
                <tr key={r.date}><td style={cell}>{r.date}</td>{SERIES.map((s) => <td key={s.key} style={num}>{fmt(r[s.key])}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
        {problems.length > 0 && <ul>{problems.map(([k, v]) => <li key={k}>{k}: {v}</li>)}</ul>}
        <p>Not measured: {data.notMeasured.join('; ')}.</p>
      </details>
    </Panel>
  );
}

/* ── Quota (AI-07) ── */

const QUOTA_STYLE: Record<QuotaReadingLite['level'], { label: string; color: string; icon: string }> = {
  unknown: { label: 'UNKNOWN', color: 'var(--text-muted)', icon: '○' },
  ok: { label: 'OK', color: 'var(--accent-green)', icon: '●' },
  warn: { label: 'WARNING ≥ 85%', color: 'var(--accent-amber)', icon: '▲' },
  critical: { label: 'CRITICAL ≥ 95% — slow trackers skipped', color: 'var(--accent-red)', icon: '■' },
  rejected: { label: 'CUT OFF', color: 'var(--accent-red)', icon: '■' },
};

export function QuotaStrip({ data }: { data: QuotaFileLite | null }) {
  const r = data?.latest;
  if (!r) return null;
  const st = QUOTA_STYLE[r.level];
  const pct = r.utilization != null ? `${Math.round(r.utilization * 100)}%` : r.level === 'ok' ? 'below 75% (no figure reported)' : 'no figure';
  return (
    <div data-testid="quota-strip" style={{
      display: 'flex', flexWrap: 'wrap', gap: '1.25rem', alignItems: 'center', padding: '0.6rem 1.25rem', marginBottom: '1rem',
      background: 'var(--bg-card)', border: '1px solid var(--border)', borderLeft: `3px solid ${st.color}`,
      fontFamily: FONT_MONO, fontSize: '0.75rem', color: 'var(--text-secondary)',
    }}>
      <span style={{ color: st.color, fontWeight: 700, letterSpacing: '0.08em' }}>{st.icon} CLAUDE QUOTA {st.label}</span>
      <span>{pct}{r.rateLimitType ? ` of ${r.rateLimitType}` : ''}</span>
      {r.resetsAt && <span>resets {r.resetsAt.slice(0, 16).replace('T', ' ')} UTC</span>}
      <span>read {r.observedAt.slice(0, 16).replace('T', ' ')} UTC</span>
    </div>
  );
}
