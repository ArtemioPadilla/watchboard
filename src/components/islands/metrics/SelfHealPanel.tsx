/**
 * /metrics/ panel for the self-heal watchdog (#651) and the data monitors
 * that ride with it (#661). Every file is fetched at runtime, so a tick after
 * the last deploy still shows:
 *   public/_metrics/self-heal.json           scripts/self-heal/cli.ts (self-heal.yml, hourly)
 *   public/_metrics/hero-freshness.json      scripts/check-hero-freshness.ts
 *   public/_metrics/kpi-contradictions.json  scripts/check-kpi-contradictions.ts
 * A missing file renders "no data yet", never zeros.
 *
 * What the state file can and cannot say (scripts/self-heal/watchdog.ts):
 * actions are kept 14 days, resolved problems only 48 h, failure analyses
 * 8 days, and the PR or issue a repair session opened is not recorded — the
 * panel links the GitHub search for the repair's signature id instead, which
 * is in the PR and issue titles. Time to detect is measured from the first
 * recorded failure of the workflow to the tick that opened the problem, so
 * only workflow problems whose failure analysis is still kept have one.
 */
import type { ReactNode } from 'react';
import { Panel, cell, num, formatMinutes, isStale } from './ObservabilityPanels';

const REPO_URL = 'https://github.com/ArtemioPadilla/watchboard';

/** Output-check ids as a reader sees them. The key itself stays the watchdog's. */
const OUTPUT_NAMES: Record<string, string> = {
  'heavy-queue': 'breaking queue',
  'hourly-commits': 'breaking commits',
  'deploy-lag': 'deploy lag',
};

export function readerIncidentSubject(subject: string): string {
  return OUTPUT_NAMES[subject] ?? subject;
}

/**
 * A stored line the watchdog cut at 160 characters, completed from the
 * failure error it was sliced from when that error is still in the file.
 */
export function restoreCutDetail(text: string, errors: readonly string[]): string {
  let restored = text;
  for (const err of errors) {
    if (!err || err.length <= 16) continue;
    const max = Math.min(restored.length, err.length - 1);
    for (let n = max; n >= 16; n--) {
      if (!restored.endsWith(err.slice(0, n))) continue;
      restored = restored.slice(0, restored.length - n) + err;
      break;
    }
  }
  return restored;
}

/** The incident line as a reader sees it: window names in words, and no cut in the middle of a word. */
export function readerIncidentDetail(detail: string): string {
  return detail
    .replace(/window seven_day/g, 'seven-day window')
    .replace(/window five_hour/g, 'five-hour window')
    .replaceAll('seven_day', 'seven-day window')
    .replaceAll('five_hour', 'five-hour window')
    .replaceAll('heavy-queue', 'breaking queue')
    .replaceAll('hourly-commits', 'breaking commits')
    .replace(/\bis_error:true\b/g, 'an error');
}

function failureErrors(failures: SelfHealFileLite['failures']): string[] {
  return Object.values(failures).map((f) => f.error).filter((e): e is string => Boolean(e));
}

const HOUR_MS = 3_600_000;
/** Detection window: a failure more than this long before the tick is another outage. */
const DETECT_LOOKBACK_H = 48;
/** The watchdog ticks hourly; a record older than this means it stopped. */
const STALE_AFTER_H = 6;

/* ── File shapes (lenient: the file comes from the network) ── */

export type SelfHealActionKind = 'rerun' | 'dispatch' | 'repair';

export interface SelfHealActionLite {
  at: string;
  kind: SelfHealActionKind;
  workflow: string;
  key: string;
  reason: string;
  outcome?: string;
}

export interface SelfHealFileLite {
  updatedAt?: string;
  actions: SelfHealActionLite[];
  problems: Record<string, { since: string; detail: string }>;
  resolved: { key: string; since: string; at: string; detail: string }[];
  failures: Record<string, { at: string; signature: string; error?: string }>;
}

export interface HeroFreshnessLite {
  generatedAt: string;
  maxLagDays: number;
  trackersChecked: number;
  staleCount: number;
  undated: string[];
  political: unknown[];
}

export interface KpiContradictionLite {
  tracker: string;
  label: string;
  value: string;
  eventFigures: string[];
  event: { date: string; title: string };
}

export interface KpiContradictionsLite {
  generatedAt: string;
  windowDays: number;
  trackersChecked: number;
  kpisChecked: number;
  count: number;
  contradictions: KpiContradictionLite[];
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const KINDS = new Set<SelfHealActionKind>(['rerun', 'dispatch', 'repair']);

/** The watchdog state, with malformed entries dropped; null when it is not one. */
export function parseSelfHealFile(v: unknown): SelfHealFileLite | null {
  if (!isObj(v) || !Array.isArray(v.actions) || !isObj(v.problems)) return null;
  const actions = v.actions.filter((a): a is SelfHealActionLite =>
    isObj(a) && isStr(a.at) && KINDS.has(a.kind as SelfHealActionKind) && isStr(a.workflow) && isStr(a.key) && isStr(a.reason));
  const problems: SelfHealFileLite['problems'] = {};
  for (const [k, p] of Object.entries(v.problems)) {
    if (isObj(p) && isStr(p.since) && isStr(p.detail)) problems[k] = { since: p.since, detail: p.detail };
  }
  const resolved = (Array.isArray(v.resolved) ? v.resolved : []).filter((r): r is SelfHealFileLite['resolved'][number] =>
    isObj(r) && isStr(r.key) && isStr(r.since) && isStr(r.at) && isStr(r.detail));
  const failures: SelfHealFileLite['failures'] = {};
  if (isObj(v.failures)) {
    for (const [k, f] of Object.entries(v.failures)) {
      if (isObj(f) && isStr(f.at) && isStr(f.signature)) {
        failures[k] = { at: f.at, signature: f.signature, ...(isStr(f.error) ? { error: f.error } : {}) };
      }
    }
  }
  return { updatedAt: isStr(v.updatedAt) ? v.updatedAt : undefined, actions, problems, resolved, failures };
}

export function parseHeroFreshness(v: unknown): HeroFreshnessLite | null {
  if (!isObj(v) || !isStr(v.generatedAt) || !isNum(v.trackersChecked) || !isNum(v.staleCount)) return null;
  return {
    generatedAt: v.generatedAt,
    maxLagDays: isNum(v.maxLagDays) ? v.maxLagDays : 7,
    trackersChecked: v.trackersChecked,
    staleCount: v.staleCount,
    undated: Array.isArray(v.undated) ? v.undated.filter(isStr) : [],
    political: Array.isArray(v.political) ? v.political : [],
  };
}

export function parseKpiContradictions(v: unknown): KpiContradictionsLite | null {
  if (!isObj(v) || !isStr(v.generatedAt) || !isNum(v.count) || !Array.isArray(v.contradictions)) return null;
  const contradictions = v.contradictions.filter((c): c is KpiContradictionLite =>
    isObj(c) && isStr(c.tracker) && isStr(c.label) && isStr(c.value) && Array.isArray(c.eventFigures)
    && isObj(c.event) && isStr(c.event.date) && isStr(c.event.title));
  return {
    generatedAt: v.generatedAt,
    windowDays: isNum(v.windowDays) ? v.windowDays : 0,
    trackersChecked: isNum(v.trackersChecked) ? v.trackersChecked : 0,
    kpisChecked: isNum(v.kpisChecked) ? v.kpisChecked : 0,
    count: v.count,
    contradictions,
  };
}

/* ── Summary (pure, tested) ── */

export interface IncidentRow {
  key: string;
  /** Workflow file or output check id, from the key (`wf:<file>`, `out:<id>`). */
  subject: string;
  kind: 'workflow' | 'output' | 'other';
  detail: string;
  since: string;
  /** null while open. */
  closedAt: string | null;
  /** First recorded failure → the tick that opened the problem; null when not derivable. */
  detectMin: number | null;
  /** Opened → closed; null while open. */
  repairMin: number | null;
  /** Open: how long it has been open. */
  ageMin: number | null;
}

export interface SelfHealSummary {
  windowDays: number;
  updatedAt: string | null;
  stale: boolean;
  open: IncidentRow[];
  closed: IncidentRow[];
  actions: SelfHealActionLite[];
  actionCounts: Record<SelfHealActionKind, { total: number; failed: number }>;
  medianDetectMin: number | null;
  medianRepairMin: number | null;
}

const ms = (iso: string) => Date.parse(iso);

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function subjectOf(key: string): { subject: string; kind: IncidentRow['kind'] } {
  if (key.startsWith('wf:')) return { subject: key.slice(3), kind: 'workflow' };
  if (key.startsWith('out:')) return { subject: key.slice(4), kind: 'output' };
  return { subject: key, kind: 'other' };
}

/** Minutes from the workflow's first failure (within DETECT_LOOKBACK_H before `since`) to `since`. */
export function detectMinutes(key: string, since: string, failures: SelfHealFileLite['failures']): number | null {
  const { subject, kind } = subjectOf(key);
  if (kind !== 'workflow') return null;
  const opened = ms(since);
  if (Number.isNaN(opened)) return null;
  let first: number | null = null;
  for (const f of Object.values(failures)) {
    if (!f.signature.startsWith(`${subject}|`)) continue;
    const at = ms(f.at);
    if (Number.isNaN(at) || at > opened || opened - at > DETECT_LOOKBACK_H * HOUR_MS) continue;
    if (first === null || at < first) first = at;
  }
  return first === null ? null : (opened - first) / 60_000;
}

export function isFailedOutcome(outcome: string | undefined): boolean {
  return outcome !== undefined && outcome !== 'ok' && outcome !== 'dry-run';
}

export function summarizeSelfHeal(s: SelfHealFileLite, now: Date, windowDays = 14): SelfHealSummary {
  const from = now.getTime() - windowDays * 24 * HOUR_MS;
  const inWindow = (iso: string) => {
    const t = ms(iso);
    return !Number.isNaN(t) && t >= from && t <= now.getTime() + HOUR_MS;
  };

  const errors = failureErrors(s.failures);
  const open: IncidentRow[] = Object.entries(s.problems)
    .map(([key, p]) => ({
      key, ...subjectOf(key), detail: restoreCutDetail(p.detail, errors), since: p.since, closedAt: null,
      detectMin: detectMinutes(key, p.since, s.failures),
      repairMin: null,
      ageMin: Number.isNaN(ms(p.since)) ? null : (now.getTime() - ms(p.since)) / 60_000,
    }))
    .sort((a, b) => ms(a.since) - ms(b.since));

  const closed: IncidentRow[] = s.resolved
    .filter((r) => inWindow(r.at))
    .map((r) => {
      const repair = (ms(r.at) - ms(r.since)) / 60_000;
      return {
        key: r.key, ...subjectOf(r.key), detail: restoreCutDetail(r.detail, errors), since: r.since, closedAt: r.at,
        detectMin: detectMinutes(r.key, r.since, s.failures),
        repairMin: Number.isFinite(repair) && repair >= 0 ? repair : null,
        ageMin: null,
      };
    })
    .sort((a, b) => ms(b.closedAt!) - ms(a.closedAt!));

  const actions = s.actions.filter((a) => inWindow(a.at)).sort((a, b) => ms(b.at) - ms(a.at))
    .map((a) => ({ ...a, reason: restoreCutDetail(a.reason, errors) }));
  const actionCounts: SelfHealSummary['actionCounts'] = {
    rerun: { total: 0, failed: 0 }, dispatch: { total: 0, failed: 0 }, repair: { total: 0, failed: 0 },
  };
  for (const a of actions) {
    actionCounts[a.kind].total++;
    if (isFailedOutcome(a.outcome)) actionCounts[a.kind].failed++;
  }

  const detects = [...open, ...closed].map((r) => r.detectMin).filter((m): m is number => m !== null);
  const repairs = closed.map((r) => r.repairMin).filter((m): m is number => m !== null);
  return {
    windowDays,
    updatedAt: s.updatedAt ?? null,
    stale: isStale(s.updatedAt, now, STALE_AFTER_H),
    open, closed, actions, actionCounts,
    medianDetectMin: median(detects),
    medianRepairMin: median(repairs),
  };
}

/** GitHub search for the PR or issue a repair session opened: both carry `(<sigId>)` in their title. */
export function repairSearchUrl(action: Pick<SelfHealActionLite, 'kind' | 'key'>): string | null {
  if (action.kind !== 'repair' || !action.key.startsWith('sig:')) return null;
  const sigId = action.key.slice(4);
  if (!/^[0-9a-f]{6,40}$/.test(sigId)) return null;
  return `${REPO_URL}/issues?q=${encodeURIComponent(`"${sigId}" in:title`)}`;
}

/* ── View ── */

const utc = (iso: string | null | undefined) => (iso ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : '—');

const KIND_LABEL: Record<SelfHealActionKind, string> = {
  rerun: 'Re-runs',
  dispatch: 'Relaunches',
  repair: 'Repair sessions',
};

function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div style={{ background: 'var(--bg-card)', padding: '0.75rem' }}>
      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{label}</div>
      <div style={{ fontFamily: 'var(--font-title)', fontSize: '1.6rem', fontWeight: 700, color: 'var(--text-primary)' }}>{value}</div>
      {sub && <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{sub}</div>}
    </div>
  );
}

const tilesGrid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '1px', background: 'var(--border)', marginBottom: '1rem' } as const;
const h3Style = { fontSize: '0.75rem', color: 'var(--text-secondary)', margin: '1rem 0 0.4rem' } as const;
const noteStyle = { fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0.25rem 0' } as const;

function IncidentTable({ rows, open, caption }: { rows: IncidentRow[]; open: boolean; caption: string }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', color: 'var(--text-secondary)' }}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" style={cell}>What</th>
            <th scope="col" style={cell}>Since</th>
            <th scope="col" style={num}>{open ? 'Open for' : 'Closed after'}</th>
            <th scope="col" style={num}>Time to detect</th>
            <th scope="col" style={cell}>Detail</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.key}-${r.since}`} data-incident={r.key} data-state={open ? 'open' : 'closed'}>
              <td style={{ ...cell }}>
                <span style={{ color: open ? 'var(--accent-red)' : 'var(--accent-green)' }} aria-hidden="true">{open ? '■ ' : '✓ '}</span>
                {readerIncidentSubject(r.subject)}
              </td>
              <td style={cell}>{utc(r.since)}</td>
              <td style={num}>{formatMinutes(open ? r.ageMin : r.repairMin)}</td>
              <td style={num}>{formatMinutes(r.detectMin)}</td>
              <td style={{ ...cell, fontSize: '0.75rem', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{readerIncidentDetail(r.detail)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SelfHealBody({ data, now }: { data: SelfHealFileLite; now: Date }) {
  const s = summarizeSelfHeal(data, now);
  const recent = s.actions.slice(0, 15);
  return (
    <>
      <div style={tilesGrid}>
        <Tile label="Open incidents" value={s.open.length} sub={s.open.length === 0 ? 'nothing failing now' : `oldest since ${utc(s.open[0].since)}`} />
        <Tile label="Closed incidents" value={s.closed.length} sub="the state keeps 48 h of resolutions" />
        {(Object.keys(KIND_LABEL) as SelfHealActionKind[]).map((k) => (
          <Tile
            key={k}
            label={KIND_LABEL[k]}
            value={s.actionCounts[k].total}
            sub={s.actionCounts[k].failed > 0 ? `${s.actionCounts[k].failed} failed` : `last ${s.windowDays} days`}
          />
        ))}
        <Tile label="Median time to detect" value={formatMinutes(s.medianDetectMin)} sub="first failure → incident opened" />
        <Tile label="Median time to repair" value={formatMinutes(s.medianRepairMin)} sub="incident opened → closed" />
      </div>

      <h3 style={h3Style}>Open incidents</h3>
      {s.open.length === 0
        ? <p style={noteStyle}>None.</p>
        : <IncidentTable rows={s.open} open caption="Open self-heal incidents" />}

      <h3 style={h3Style}>Closed incidents</h3>
      {s.closed.length === 0
        ? <p style={noteStyle}>None in the last 48 h.</p>
        : <IncidentTable rows={s.closed} open={false} caption="Self-heal incidents closed in the last 48 hours" />}

      <h3 style={h3Style}>Automatic actions · last {s.windowDays} days</h3>
      {recent.length === 0 ? <p style={noteStyle}>None.</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', color: 'var(--text-secondary)' }}>
            <caption className="sr-only">Automatic self-heal actions, newest first</caption>
            <thead>
              <tr>
                <th scope="col" style={cell}>When</th>
                <th scope="col" style={cell}>Action</th>
                <th scope="col" style={cell}>Workflow</th>
                <th scope="col" style={cell}>Result</th>
                <th scope="col" style={cell}>Why</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((a) => {
                const failed = isFailedOutcome(a.outcome);
                const link = repairSearchUrl(a);
                return (
                  <tr key={`${a.at}-${a.key}`} data-action={a.kind}>
                    <td style={cell}>{utc(a.at)}</td>
                    <td style={{ ...cell }}>
                      {a.kind}
                      {link && <> · <a href={link} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-blue)' }}>PR or issue<span className="sr-only"> for {a.workflow} (opens GitHub)</span></a></>}
                    </td>
                    <td style={{ ...cell }}>{a.workflow}</td>
                    <td style={{ ...cell, color: failed ? 'var(--accent-red)' : 'var(--text-secondary)' }}>
                      {a.outcome === undefined ? 'pending' : failed ? `failed: ${a.outcome}` : a.outcome}
                    </td>
                    <td style={{ ...cell, fontSize: '0.75rem', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{readerIncidentDetail(a.reason)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {s.actions.length > recent.length && <p style={noteStyle}>{s.actions.length - recent.length} older action(s) not shown.</p>}
        </div>
      )}
    </>
  );
}

function MonitorsBody({ hero, kpi, now }: { hero: HeroFreshnessLite | null; kpi: KpiContradictionsLite | null; now: Date }) {
  return (
    <>
      <h3 style={h3Style}>Data monitors</h3>
      <div style={tilesGrid}>
        {hero ? (
          <>
            <Tile
              label="Stale hero text"
              value={`${hero.staleCount} / ${hero.trackersChecked}`}
              sub={`headline or subtitle > ${hero.maxLagDays} d behind the newest event · ${utc(hero.generatedAt)}${isStale(hero.generatedAt, now, 48) ? ' — stale' : ''}`}
            />
            <Tile label="Hero without a date" value={hero.undated.length} sub="cannot be checked" />
            <Tile label="Political roles contradicted" value={hero.political.length} sub="a newer event says otherwise" />
          </>
        ) : (
          <Tile label="Hero freshness" value="—" sub="no data yet (hero-freshness.json)" />
        )}
        {kpi ? (
          <Tile
            label="KPIs contradicted by events"
            value={kpi.count}
            sub={`of ${kpi.kpisChecked} KPIs in ${kpi.trackersChecked} topics, ${kpi.windowDays} d window · ${utc(kpi.generatedAt)}${isStale(kpi.generatedAt, now, 48) ? ' — stale' : ''}`}
          />
        ) : (
          <Tile label="KPI contradictions" value="—" sub="no data yet (kpi-contradictions.json)" />
        )}
      </div>
      {kpi && kpi.contradictions.length > 0 && (
        <details style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
          <summary style={{ cursor: 'pointer' }}>Contradicted KPIs ({kpi.contradictions.length})</summary>
          <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.1rem' }}>
            {kpi.contradictions.slice(0, 20).map((c) => (
              <li key={`${c.tracker}-${c.label}`}>
                <span>{c.tracker}</span> · {c.label}: {c.value} vs {c.eventFigures.join(', ')} ({c.event.date}: {c.event.title})
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function SelfHealPanel({
  data, hero, kpi, now = new Date(),
}: { data: SelfHealFileLite | null; hero: HeroFreshnessLite | null; kpi: KpiContradictionsLite | null; now?: Date }) {
  const subtitle = data
    // The file is committed only when the watchdog's state changes
    // (self-heal.yml, push-state.sh), so `updatedAt` is the last change, not
    // the last run: "Updated 18:49" read as three hours stale while the
    // hourly run at 21:48 had passed (audit round 2, #6).
    ? `Watchdog record (self-heal.yml, hourly). Last state change ${utc(data.updatedAt)}; the file is committed only when the state changes, so quiet hours leave this time as it is.`
    : 'No data yet — public/_metrics/self-heal.json is written by the Self-heal workflow once it has run.';
  return (
    <Panel testId="self-heal-panel" title="Self-heal" subtitle={subtitle}>
      {data && <SelfHealBody data={data} now={now} />}
      <MonitorsBody hero={hero} kpi={kpi} now={now} />
    </Panel>
  );
}
