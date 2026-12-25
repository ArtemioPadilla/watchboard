/**
 * retro.ts — the Monday retrospective (plan step 11), deterministic part.
 *
 * Every Monday weekly-retro.yml reads the ISO week that just ended and the one
 * before it and answers three questions for the owner, in the private ops
 * chat: what broke and healed itself, what waits on a decision, and how the
 * plan's goals moved against last week. No model is involved: every number
 * comes from a file another workflow already writes.
 *
 *   incidents     the watchdog's problems (public/_metrics/self-heal.json,
 *                 #651), read from every version committed in the window,
 *                 because the file keeps resolved problems for 48 h only.
 *                 Detection time = when the watchdog first recorded the
 *                 problem minus the end of the first failed run of that
 *                 workflow it had analysed (unknown for stalls and outputs).
 *   alerts        the light scan's triage log (state/light-scan, ADR-0005):
 *                 sent (`alertedAt`), held (withheld, duplicate, capped or not
 *                 posted) and wrong-tracker — sent for one tracker while the
 *                 heavy triage filed the same URL under another.
 *   social        public/_social/history.json posts and their UTM clicks,
 *                 interactions from public/_metrics/social-engagement.json.
 *   monitors      hero-freshness.json (stale heroes, political roles),
 *                 kpi-contradictions.json, happenings.json (cross-tracker
 *                 duplicates), freshness.json (KPIs older than 30 days), each
 *                 as committed at the end of the week.
 *   quota         public/_metrics/quota.json history, worst reading of the week.
 *   Spanish       heroes whose /es/ meta is current (scripts/translate/
 *                 coverage.ts) at run time; last week's value comes from last
 *                 week's retro file.
 *
 * The targets in TARGETS are the plan's goals as numbers. They are kept here,
 * in one place, so changing a goal is a one-line edit with a test.
 *
 * Pure: the CLI (weekly-retro.ts) reads the files and git history.
 */
import { isoWeekKey } from '../../src/lib/triage-log';

const MIN = 60_000;
const DAY = 86_400_000;

// ── Weeks ───────────────────────────────────────────────────────────────

export interface Week {
  id: string;
  /** Monday 00:00 UTC, inclusive. */
  start: string;
  /** The next Monday 00:00 UTC, exclusive. */
  end: string;
}

/** The ISO week that contains `t`. */
export function weekOf(t: number): Week {
  const d = new Date(t);
  const day = d.getUTCDay() || 7;
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - (day - 1) * DAY;
  return { id: isoWeekKey(start), start: new Date(start).toISOString(), end: new Date(start + 7 * DAY).toISOString() };
}

/** The last complete ISO week before `now` (on a Monday: the week that just ended). */
export const lastCompleteWeek = (now: number): Week => weekOf(Date.parse(weekOf(now).start) - DAY);

export const previousWeek = (w: Week): Week => weekOf(Date.parse(w.start) - DAY);

/** `2026-W51` → that week. */
export function parseWeekId(id: string): Week {
  const m = /^(\d{4})-W(\d{2})$/.exec(id);
  if (!m) throw new Error(`week must look like 2026-W51, got "${id}"`);
  // ISO week 1 contains 4 January.
  const jan4 = Date.UTC(Number(m[1]), 0, 4);
  const w1 = weekOf(jan4);
  const w = weekOf(Date.parse(w1.start) + (Number(m[2]) - 1) * 7 * DAY);
  if (w.id !== id) throw new Error(`no such week ${id}`);
  return w;
}

const inWeek = (iso: string | null | undefined, w: Week) => {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t >= Date.parse(w.start) && t < Date.parse(w.end);
};

// ── Inputs ──────────────────────────────────────────────────────────────

/** The fields of a watchdog state (scripts/self-heal/watchdog.ts) the retro reads. */
export interface SelfHealSnapshot {
  actions?: { at: string; kind: string; workflow: string; key: string; reason?: string; runId?: number; outcome?: string }[];
  problems?: Record<string, { since: string; detail: string }>;
  resolved?: { key: string; since: string; at: string; detail: string }[];
  failures?: Record<string, { runId: number; at: string; signature: string; step?: string; error?: string }>;
}

export interface TriageItem {
  timestamp: string;
  candidate: { url: string; title?: string; matchedTracker?: string | null };
  decision: string;
  reason: string;
  scanType: 'light' | 'heavy';
  alertedAt?: string;
}

export interface SocialPost {
  publishedAt: string;
  platform?: string;
  tracker?: string;
  type?: string;
  utmClicks?: number | null;
}

export interface EngagementRow {
  channel: string;
  kind: string;
  week: string;
  posts: number;
  interactions: number;
  utmClicks?: number | null;
}

export interface MonitorSnapshot {
  heroFreshness?: { trackersChecked?: number; staleCount?: number; political?: { slug: string; name?: string; office?: string; rule?: string }[] } | null;
  kpiContradictions?: { count?: number; contradictions?: { tracker: string; kpiId: string; label?: string; value?: string }[] } | null;
  /** `recent` since 2026-12-22: before it, every event citing another tracker's article counted as a duplicate, linked or not, same fact or not. */
  happenings?: { events?: number; crossTrackerDuplicateEvents?: number; duplicateShare?: number; dataAsOf?: string; recent?: { unlinkedSameFactShare?: number } } | null;
}

export interface FreshnessFile {
  threshold?: number;
  points?: { date: string; live: number; stale: number; share: number }[];
}

export interface QuotaFile {
  history?: { observedAt: string; level: string; utilization: number | null; source?: string }[];
}

export interface RetroInputs {
  week: Week;
  /** Every watchdog state committed from a week before `previous` to now, any order. */
  selfHeal: SelfHealSnapshot[];
  triage: TriageItem[];
  social: SocialPost[];
  engagement: EngagementRow[];
  /** Monitor files as committed at the end of each week. */
  monitors: { current: MonitorSnapshot; previous: MonitorSnapshot };
  freshness: FreshnessFile | null;
  quota: QuotaFile | null;
  /** Spanish heroes current now (coverage.ts `meta`), null when not measured. */
  esHeroes: { done: number; total: number } | null;
  /** Last week's retro file, if it exists. */
  previousRetro: RetroFile | null;
}

// ── Output ──────────────────────────────────────────────────────────────

export type Healing = 'self-healed' | 'recovered' | 'open';

export interface Incident {
  key: string;
  detail: string;
  since: string;
  resolvedAt: string | null;
  durationMin: number;
  /** Minutes from the first failed run's end to the watchdog's record; null when not measurable. */
  detectMin: number | null;
  firstFailureAt: string | null;
  healing: Healing;
  actions: { at: string; kind: string; workflow: string; outcome?: string }[];
}

export interface WeekNumbers {
  week: string;
  incidents: number;
  detectMedianMin: number | null;
  detectMaxMin: number | null;
  selfHealed: number;
  recovered: number;
  openAtEnd: number;
  watcherActions: Record<string, number>;
  alerts: { sent: number; held: number; wrongTracker: number; notUsed: number; wrongTrackerShare: number | null };
  social: { posts: number; byPlatform: Record<string, number>; utmClicks: number; interactions: number | null };
  kpiStaleShare: number | null;
  kpiStaleDate: string | null;
  staleHeroes: { stale: number; checked: number; share: number } | null;
  duplicateShare: number | null;
  kpiContradictions: number | null;
  politicalFlags: number | null;
  esHeroes: { done: number; total: number; share: number } | null;
  quota: { worstLevel: string; maxUtilization: number | null; readings: number } | null;
}

export interface Goal {
  id: GoalId;
  label: string;
  unit: 'min' | 'share';
  better: 'lower' | 'higher';
  target: number;
  value: number | null;
  previous: number | null;
  met: boolean | null;
  trend: 'better' | 'worse' | 'same' | null;
}

export interface RetroFile {
  version: 1;
  week: Week;
  generatedAt: string;
  current: WeekNumbers;
  previous: WeekNumbers;
  goals: Goal[];
  incidents: Incident[];
  selfHealed: Incident[];
  waiting: { kind: string; detail: string }[];
}

// ── Goals ───────────────────────────────────────────────────────────────

export type GoalId = 'detect' | 'kpiStale' | 'staleHeroes' | 'duplicates' | 'wrongTracker' | 'esHeroes';

/**
 * The plan's goals. `kpiStale` defaults to the freshness alarm's own
 * threshold (freshness.json `threshold`) when the file carries one.
 */
// Goals from the owner-approved self-heal plan (2026-12-19, "Metas"): detection
// < 3 h, stale KPIs < 50 % by 4 Jan (then < 25 %), stale heroes 0, facts told
// twice without a link < 2 %, wrong-tracker alerts < 1 %, Spanish heroes 100 %.
export const TARGETS: Record<GoalId, { label: string; unit: 'min' | 'share'; better: 'lower' | 'higher'; target: number }> = {
  detect: { label: 'Tiempo en detectar una caída (mediana)', unit: 'min', better: 'lower', target: 180 },
  kpiStale: { label: 'KPIs con más de 30 días', unit: 'share', better: 'lower', target: 0.5 },
  staleHeroes: { label: 'Heroes viejos', unit: 'share', better: 'lower', target: 0 },
  duplicates: { label: 'Hechos repetidos entre trackers sin enlazar (30 días)', unit: 'share', better: 'lower', target: 0.02 },
  wrongTracker: { label: 'Alertas al tracker equivocado', unit: 'share', better: 'lower', target: 0.01 },
  esHeroes: { label: 'Heroes en español al día', unit: 'share', better: 'higher', target: 1 },
};

// ── Computation ─────────────────────────────────────────────────────────

const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const workflowOfKey = (key: string) => (key.startsWith('wf:') ? key.slice(3) : null);

/**
 * Every problem the watchdog recorded, from all the snapshots: one entry per
 * key + since, resolved when any snapshot lists it as resolved.
 */
export function collectIncidents(snapshots: SelfHealSnapshot[], until: string): Incident[] {
  const byId = new Map<string, { key: string; since: string; detail: string; resolvedAt: string | null }>();
  for (const s of snapshots) {
    for (const [key, p] of Object.entries(s.problems ?? {})) {
      const id = `${key}|${p.since}`;
      const prev = byId.get(id);
      byId.set(id, { key, since: p.since, detail: p.detail || prev?.detail || key, resolvedAt: prev?.resolvedAt ?? null });
    }
  }
  for (const s of snapshots) {
    for (const r of s.resolved ?? []) {
      const id = `${r.key}|${r.since}`;
      const prev = byId.get(id);
      byId.set(id, { key: r.key, since: r.since, detail: prev?.detail ?? r.detail, resolvedAt: r.at });
    }
  }
  const actions = dedupe(snapshots.flatMap((s) => s.actions ?? []), (a) => `${a.at}|${a.kind}|${a.workflow}|${a.key}`);
  const failures = dedupe(snapshots.flatMap((s) => Object.values(s.failures ?? {})), (f) => String(f.runId));
  const untilT = Date.parse(until);
  return [...byId.values()]
    .map((p) => {
      const sinceT = Date.parse(p.since);
      const endT = p.resolvedAt ? Date.parse(p.resolvedAt) : untilT;
      const wf = workflowOfKey(p.key);
      // The failure analyses the watchdog kept for that workflow, up to when it
      // recorded the problem and no more than 3 days before.
      const own = wf
        ? failures.filter((f) => f.signature.startsWith(`${wf}|`) && Date.parse(f.at) <= sinceT && Date.parse(f.at) >= sinceT - 3 * DAY)
        : [];
      const first = own.map((f) => f.at).sort()[0] ?? null;
      const related = actions
        .filter((a) => (a.workflow === wf || a.key === p.key || (p.key.startsWith('out:') && a.key === p.key)) && Date.parse(a.at) >= sinceT && Date.parse(a.at) <= endT)
        .map((a) => ({ at: a.at, kind: a.kind, workflow: a.workflow, ...(a.outcome ? { outcome: a.outcome } : {}) }));
      const healing: Healing = !p.resolvedAt ? 'open' : related.some((a) => !a.outcome || a.outcome === 'ok') ? 'self-healed' : 'recovered';
      return {
        key: p.key,
        detail: p.detail,
        since: p.since,
        resolvedAt: p.resolvedAt,
        durationMin: Math.max(0, Math.round((endT - sinceT) / MIN)),
        detectMin: first ? Math.max(0, Math.round((sinceT - Date.parse(first)) / MIN)) : null,
        firstFailureAt: first,
        healing,
        actions: related,
      };
    })
    .sort((a, b) => a.since.localeCompare(b.since) || a.key.localeCompare(b.key));
}

function dedupe<T>(xs: T[], key: (x: T) => string): T[] {
  const m = new Map<string, T>();
  for (const x of xs) m.set(key(x), x);
  return [...m.values()];
}

const HELD = /alert (withheld|skipped|not posted|held)/;
const HEAVY_UPDATE = /^heavy triage: update for ([a-z0-9-]+)/;

export function alertNumbers(triage: TriageItem[], w: Week): WeekNumbers['alerts'] {
  const heavyByUrl = new Map<string, TriageItem[]>();
  for (const e of triage) if (e.scanType === 'heavy') heavyByUrl.set(e.candidate.url, [...(heavyByUrl.get(e.candidate.url) ?? []), e]);
  const light = triage.filter((e) => e.scanType === 'light' && inWeek(e.timestamp, w));
  const sent = light.filter((e) => e.alertedAt);
  const held = light.filter((e) => !e.alertedAt && HELD.test(e.reason)).length;
  let wrongTracker = 0;
  let notUsed = 0;
  for (const a of sent) {
    const heavy = heavyByUrl.get(a.candidate.url) ?? [];
    const filed = heavy.map((h) => HEAVY_UPDATE.exec(h.reason)?.[1]).filter((s): s is string => Boolean(s));
    if (filed.length && a.candidate.matchedTracker && !filed.includes(a.candidate.matchedTracker)) wrongTracker++;
    else if (!filed.length && heavy.some((h) => h.decision === 'discard')) notUsed++;
  }
  return { sent: sent.length, held, wrongTracker, notUsed, wrongTrackerShare: sent.length ? round(wrongTracker / sent.length) : null };
}

export function socialNumbers(posts: SocialPost[], rows: EngagementRow[], w: Week): WeekNumbers['social'] {
  const mine = posts.filter((p) => inWeek(p.publishedAt, w));
  const byPlatform: Record<string, number> = {};
  for (const p of mine) {
    const k = p.platform ?? 'x';
    byPlatform[k] = (byPlatform[k] ?? 0) + 1;
  }
  const weekRows = rows.filter((r) => r.week === w.id);
  return {
    posts: mine.length,
    byPlatform,
    utmClicks: mine.reduce((s, p) => s + (p.utmClicks ?? 0), 0),
    interactions: weekRows.length ? weekRows.reduce((s, r) => s + (r.interactions ?? 0), 0) : null,
  };
}

/** The newest freshness point dated inside or before the week (not after it). */
export function kpiStaleAt(f: FreshnessFile | null, w: Week): { share: number; date: string } | null {
  const lastDay = new Date(Date.parse(w.end) - DAY).toISOString().slice(0, 10);
  const pts = (f?.points ?? []).filter((p) => p.date <= lastDay && p.date >= w.start.slice(0, 10)).sort((a, b) => a.date.localeCompare(b.date));
  const p = pts[pts.length - 1];
  return p ? { share: round(p.share), date: p.date } : null;
}

const LEVEL_RANK: Record<string, number> = { unknown: 0, ok: 1, warn: 2, critical: 3, rejected: 4 };

export function quotaNumbers(q: QuotaFile | null, w: Week): WeekNumbers['quota'] {
  const rs = (q?.history ?? []).filter((r) => inWeek(r.observedAt, w));
  if (!rs.length) return null;
  const worst = rs.reduce((a, b) => ((LEVEL_RANK[b.level] ?? 0) > (LEVEL_RANK[a.level] ?? 0) ? b : a));
  const utils = rs.map((r) => r.utilization).filter((u): u is number => typeof u === 'number');
  return { worstLevel: worst.level, maxUtilization: utils.length ? Math.max(...utils) : null, readings: rs.length };
}

function monitorNumbers(m: MonitorSnapshot): Pick<WeekNumbers, 'staleHeroes' | 'duplicateShare' | 'kpiContradictions' | 'politicalFlags'> {
  const h = m.heroFreshness;
  const checked = h?.trackersChecked ?? 0;
  return {
    staleHeroes: h && checked > 0 ? { stale: h.staleCount ?? 0, checked, share: round((h.staleCount ?? 0) / checked) } : null,
    // A snapshot from before `recent` measured something else: no figure rather than a false comparison.
    duplicateShare: typeof m.happenings?.recent?.unlinkedSameFactShare === 'number' ? round(m.happenings.recent.unlinkedSameFactShare) : null,
    kpiContradictions: m.kpiContradictions ? (m.kpiContradictions.count ?? m.kpiContradictions.contradictions?.length ?? 0) : null,
    politicalFlags: h ? (h.political?.length ?? 0) : null,
  };
}

export function weekNumbers(
  w: Week,
  incidents: Incident[],
  i: Pick<RetroInputs, 'selfHeal' | 'triage' | 'social' | 'engagement' | 'freshness' | 'quota'>,
  monitors: MonitorSnapshot,
  esHeroes: { done: number; total: number } | null,
): WeekNumbers {
  const mine = incidents.filter((x) => inWeek(x.since, w));
  const detect = mine.map((x) => x.detectMin).filter((d): d is number => d !== null);
  const actions = dedupe(i.selfHeal.flatMap((s) => s.actions ?? []), (a) => `${a.at}|${a.kind}|${a.workflow}|${a.key}`).filter((a) => inWeek(a.at, w));
  const watcherActions: Record<string, number> = {};
  for (const a of actions) watcherActions[a.kind] = (watcherActions[a.kind] ?? 0) + 1;
  // Open at the end of the week: began before its end, not resolved by then.
  const endT = Date.parse(w.end);
  const openAtEnd = incidents.filter((x) => Date.parse(x.since) < endT && (!x.resolvedAt || Date.parse(x.resolvedAt) >= endT)).length;
  const kpi = kpiStaleAt(i.freshness, w);
  return {
    week: w.id,
    incidents: mine.length,
    detectMedianMin: median(detect),
    detectMaxMin: detect.length ? Math.max(...detect) : null,
    selfHealed: mine.filter((x) => x.healing === 'self-healed' && inWeek(x.resolvedAt, w)).length,
    recovered: mine.filter((x) => x.healing === 'recovered' && inWeek(x.resolvedAt, w)).length,
    openAtEnd,
    watcherActions,
    alerts: alertNumbers(i.triage, w),
    social: socialNumbers(i.social, i.engagement, w),
    kpiStaleShare: kpi?.share ?? null,
    kpiStaleDate: kpi?.date ?? null,
    ...monitorNumbers(monitors),
    esHeroes: esHeroes && esHeroes.total > 0 ? { ...esHeroes, share: round(esHeroes.done / esHeroes.total) } : null,
    quota: quotaNumbers(i.quota, w),
  };
}

export function goalValues(n: WeekNumbers): Record<GoalId, number | null> {
  return {
    detect: n.detectMedianMin,
    kpiStale: n.kpiStaleShare,
    staleHeroes: n.staleHeroes?.share ?? null,
    duplicates: n.duplicateShare,
    wrongTracker: n.alerts.wrongTrackerShare,
    esHeroes: n.esHeroes?.share ?? null,
  };
}

export function compareGoals(current: WeekNumbers, previous: WeekNumbers, kpiThreshold?: number): Goal[] {
  const cur = goalValues(current);
  const prev = goalValues(previous);
  return (Object.keys(TARGETS) as GoalId[]).map((id) => {
    const t = TARGETS[id];
    const target = id === 'kpiStale' && typeof kpiThreshold === 'number' ? kpiThreshold : t.target;
    const value = cur[id];
    const previousValue = prev[id];
    const met = value === null ? null : t.better === 'lower' ? value <= target : value >= target;
    let trend: Goal['trend'] = null;
    if (value !== null && previousValue !== null) {
      const eps = t.unit === 'share' ? 0.0005 : 0.5;
      const d = value - previousValue;
      trend = Math.abs(d) < eps ? 'same' : (d < 0) === (t.better === 'lower') ? 'better' : 'worse';
    }
    return { id, label: t.label, unit: t.unit, better: t.better, target, value, previous: previousValue, met, trend };
  });
}

export function computeRetro(i: RetroInputs, generatedAt: string): RetroFile {
  const prevWeek = previousWeek(i.week);
  const incidents = collectIncidents(i.selfHeal, i.week.end);
  const current = weekNumbers(i.week, incidents, i, i.monitors.current, i.esHeroes);
  // Last week's Spanish heroes are whatever last week's retro measured.
  const prevEs = i.previousRetro?.current.esHeroes ?? null;
  const previous = weekNumbers(prevWeek, incidents, i, i.monitors.previous, prevEs ? { done: prevEs.done, total: prevEs.total } : null);
  const thisWeek = incidents.filter((x) => inWeek(x.since, i.week) || (inWeek(x.resolvedAt, i.week)) || (!x.resolvedAt && Date.parse(x.since) < Date.parse(i.week.end)));

  const waiting: RetroFile['waiting'] = [];
  for (const x of thisWeek.filter((x) => x.healing === 'open')) waiting.push({ kind: 'incident', detail: `${x.detail} (desde ${x.since.slice(0, 16).replace('T', ' ')} UTC)` });
  const repairs = dedupe(i.selfHeal.flatMap((s) => s.actions ?? []), (a) => `${a.at}|${a.kind}|${a.workflow}|${a.key}`).filter((a) => a.kind === 'repair' && inWeek(a.at, i.week));
  for (const r of repairs) waiting.push({ kind: 'repair', detail: `propuesta de arreglo para ${r.workflow} (PR self-heal/* o issue, nunca se fusiona sola): ${(r.reason ?? '').slice(0, 140)}` });
  for (const c of i.monitors.current.kpiContradictions?.contradictions ?? []) waiting.push({ kind: 'kpi-contradiction', detail: `${c.tracker} · ${c.label ?? c.kpiId} = ${c.value ?? '?'} contradice un evento reciente` });
  for (const p of i.monitors.current.heroFreshness?.political ?? []) waiting.push({ kind: 'political-role', detail: `${p.slug} · ${p.name ?? '?'} (${p.office ?? '?'}): regla "${p.rule ?? '?'}"` });

  return {
    version: 1,
    week: i.week,
    generatedAt,
    current,
    previous,
    goals: compareGoals(current, previous, i.freshness?.threshold),
    incidents: thisWeek,
    selfHealed: thisWeek.filter((x) => x.healing === 'self-healed'),
    waiting,
  };
}

// ── Text ────────────────────────────────────────────────────────────────

const pct = (v: number | null | undefined) => (v === null || v === undefined ? 'n/d' : `${(v * 100).toFixed(1)} %`);
const fmtMin = (m: number | null | undefined) => (m === null || m === undefined ? 'n/d' : m < 120 ? `${Math.round(m)} min` : m < 48 * 60 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} d`);
const fmtGoal = (g: Goal, v: number | null) => (g.unit === 'min' ? fmtMin(v) : pct(v));
const arrow = (g: Goal) => (g.trend === 'better' ? '↑ mejor' : g.trend === 'worse' ? '↓ peor' : g.trend === 'same' ? '= igual' : '');
const mark = (g: Goal) => (g.met === null ? '⚪' : g.met ? '✅' : '❌');

/** The private ops-chat message (Telegram text, no markup). */
export function retroMessage(r: RetroFile, maxChars = 3800): string {
  const c = r.current;
  const lines: string[] = [`🗓 Retro semanal Watchboard — ${r.week.id} (${r.week.start.slice(0, 10)} → ${new Date(Date.parse(r.week.end) - DAY).toISOString().slice(0, 10)})`, ''];
  lines.push(`Incidentes: ${c.incidents} (semana anterior ${r.previous.incidents}) · detección mediana ${fmtMin(c.detectMedianMin)} · abiertos al cierre ${c.openAtEnd}`);
  lines.push('', `Se arregló solo (${r.selfHealed.length}):`);
  if (r.selfHealed.length) for (const x of r.selfHealed.slice(0, 8)) lines.push(`• ${x.detail.split(':')[0]} — ${x.actions.map((a) => a.kind).join(', ')}, ${fmtMin(x.durationMin)}`);
  else lines.push('• nada');
  const recovered = r.incidents.filter((x) => x.healing === 'recovered');
  if (recovered.length) lines.push(`Se recuperó sin acción: ${recovered.length}`);
  lines.push('', `Espera una decisión (${r.waiting.length}):`);
  if (r.waiting.length) for (const w of r.waiting.slice(0, 10)) lines.push(`• ${w.detail}`);
  else lines.push('• nada');
  if (r.waiting.length > 10) lines.push(`• … y ${r.waiting.length - 10} más (ver el resumen)`);
  lines.push('', 'Metas (esta semana · anterior · meta):');
  for (const g of r.goals) lines.push(`${mark(g)} ${g.label}: ${fmtGoal(g, g.value)} · ${fmtGoal(g, g.previous)} · ${g.better === 'lower' ? '≤' : '≥'} ${fmtGoal(g, g.target)} ${arrow(g)}`.trimEnd());
  lines.push('', `Alertas: ${c.alerts.sent} enviadas, ${c.alerts.held} retenidas, ${c.alerts.wrongTracker} al tracker equivocado, ${c.alerts.notUsed} descartadas por el escaneo profundo`);
  lines.push(`Social: ${c.social.posts} posts (${Object.entries(c.social.byPlatform).map(([k, v]) => `${k} ${v}`).join(', ') || '—'}), ${c.social.utmClicks} clics UTM, ${c.social.interactions ?? 'n/d'} interacciones`);
  if (c.quota) lines.push(`Cuota Claude: peor lectura ${c.quota.worstLevel}${c.quota.maxUtilization !== null ? ` (${pct(c.quota.maxUtilization)})` : ''}, ${c.quota.readings} lecturas`);
  const acted = Object.entries(c.watcherActions).map(([k, v]) => `${k} ${v}`).join(', ');
  if (acted) lines.push(`Vigilante: ${acted}`);
  let text = lines.join('\n');
  if (text.length > maxChars) text = `${text.slice(0, maxChars - 30)}\n… (recortado, ver el resumen)`;
  return text;
}

/** The Markdown summary written next to the JSON (and to the step summary). */
export function retroMarkdown(r: RetroFile): string {
  const c = r.current;
  const p = r.previous;
  const out = [
    `# Retro semanal ${r.week.id}`,
    '',
    `Semana ${r.week.start.slice(0, 10)} → ${new Date(Date.parse(r.week.end) - DAY).toISOString().slice(0, 10)} (UTC). Generado ${r.generatedAt} por weekly-retro.yml; sin IA.`,
    '',
    '## Metas',
    '',
    '| Meta | Esta semana | Anterior | Meta | Cumple | Tendencia |',
    '|---|---|---|---|---|---|',
    ...r.goals.map((g) => `| ${g.label} | ${fmtGoal(g, g.value)} | ${fmtGoal(g, g.previous)} | ${g.better === 'lower' ? '≤' : '≥'} ${fmtGoal(g, g.target)} | ${mark(g)} | ${arrow(g) || '—'} |`),
    '',
    '## Incidentes del vigilante',
    '',
  ];
  if (r.incidents.length) {
    out.push('| Problema | Desde | Resuelto | Duración | Detección | Acciones | Estado |', '|---|---|---|---|---|---|---|');
    for (const x of r.incidents) {
      out.push(`| ${x.detail.replace(/\|/g, '\\|').slice(0, 160)} | ${x.since.slice(0, 16)} | ${x.resolvedAt?.slice(0, 16) ?? '—'} | ${fmtMin(x.durationMin)} | ${fmtMin(x.detectMin)} | ${x.actions.map((a) => a.kind).join(', ') || '—'} | ${x.healing} |`);
    }
  } else {
    out.push('Ninguno registrado (o el estado del vigilante no estaba disponible).');
  }
  out.push('', '## Espera una decisión', '');
  out.push(...(r.waiting.length ? r.waiting.map((w) => `- **${w.kind}**: ${w.detail}`) : ['Nada.']));
  out.push(
    '',
    '## Números',
    '',
    '| | Esta semana | Anterior |',
    '|---|---|---|',
    `| Incidentes | ${c.incidents} | ${p.incidents} |`,
    `| Se arreglaron solos / sin acción / abiertos al cierre | ${c.selfHealed} / ${c.recovered} / ${c.openAtEnd} | ${p.selfHealed} / ${p.recovered} / ${p.openAtEnd} |`,
    `| Detección mediana / máxima | ${fmtMin(c.detectMedianMin)} / ${fmtMin(c.detectMaxMin)} | ${fmtMin(p.detectMedianMin)} / ${fmtMin(p.detectMaxMin)} |`,
    `| Alertas enviadas / retenidas | ${c.alerts.sent} / ${c.alerts.held} | ${p.alerts.sent} / ${p.alerts.held} |`,
    `| Alertas al tracker equivocado / no usadas | ${c.alerts.wrongTracker} / ${c.alerts.notUsed} | ${p.alerts.wrongTracker} / ${p.alerts.notUsed} |`,
    `| Posts / clics UTM / interacciones | ${c.social.posts} / ${c.social.utmClicks} / ${c.social.interactions ?? 'n/d'} | ${p.social.posts} / ${p.social.utmClicks} / ${p.social.interactions ?? 'n/d'} |`,
    `| KPIs > 30 días | ${pct(c.kpiStaleShare)} (${c.kpiStaleDate ?? '—'}) | ${pct(p.kpiStaleShare)} (${p.kpiStaleDate ?? '—'}) |`,
    `| Heroes viejos | ${c.staleHeroes ? `${c.staleHeroes.stale}/${c.staleHeroes.checked}` : 'n/d'} | ${p.staleHeroes ? `${p.staleHeroes.stale}/${p.staleHeroes.checked}` : 'n/d'} |`,
    `| KPIs contradichos por eventos | ${c.kpiContradictions ?? 'n/d'} | ${p.kpiContradictions ?? 'n/d'} |`,
    `| Cargos políticos por revisar | ${c.politicalFlags ?? 'n/d'} | ${p.politicalFlags ?? 'n/d'} |`,
    `| Hechos repetidos sin enlazar (30 días) | ${pct(c.duplicateShare)} | ${pct(p.duplicateShare)} |`,
    `| Heroes en español al día | ${c.esHeroes ? `${c.esHeroes.done}/${c.esHeroes.total}` : 'n/d'} | ${p.esHeroes ? `${p.esHeroes.done}/${p.esHeroes.total}` : 'n/d'} |`,
    `| Cuota Claude (peor) | ${c.quota?.worstLevel ?? 'n/d'} | ${p.quota?.worstLevel ?? 'n/d'} |`,
    '',
  );
  return out.join('\n');
}

// ── Postmortem stubs ────────────────────────────────────────────────────

export const INCIDENTS_DIR = 'docs/incidents';

export function postmortemPath(x: Incident): string {
  const slug = x.key.toLowerCase().replace(/\.ya?ml$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${INCIDENTS_DIR}/${x.since.slice(0, 10)}-${slug}.md`;
}

/** A stub for a human to finish. Written once: an existing file is never overwritten. */
export function postmortemStub(x: Incident, week: string): string {
  const wf = workflowOfKey(x.key);
  return [
    `# ${x.since.slice(0, 10)} — ${x.detail.split(':')[0]}`,
    '',
    `> Stub written by weekly-retro.yml (${week}) from the self-heal watchdog's record. Fill in the TODOs; the retro never overwrites this file.`,
    '',
    '## What happened',
    '',
    `- Watchdog record (\`${x.key}\`): ${x.detail}`,
    '- Impact on readers / data: TODO',
    '- Root cause: TODO',
    '',
    '## Timeline (UTC)',
    '',
    `- First failed run analysed: ${x.firstFailureAt ?? 'unknown (TODO)'}`,
    `- Detected by the watchdog: ${x.since}`,
    ...x.actions.map((a) => `- ${a.at}: ${a.kind} ${a.workflow}${a.outcome && a.outcome !== 'ok' ? ` (failed: ${a.outcome})` : ''}`),
    `- Resolved: ${x.resolvedAt ?? 'still open when this stub was written (TODO)'}`,
    '',
    '## Numbers',
    '',
    `- Duration: ${fmtMin(x.durationMin)}${x.resolvedAt ? '' : ' (until the end of the week; still open)'}`,
    `- Time to detect: ${x.detectMin === null ? 'unknown (TODO: when did it really start?)' : fmtMin(x.detectMin)}`,
    `- Healing: ${x.healing === 'self-healed' ? 'automatic action, then resolved' : x.healing === 'recovered' ? 'resolved with no automatic action' : 'open'}`,
    '',
    '## Follow-up',
    '',
    `- Test added: TODO (the test that would have caught it${wf ? `, e.g. in tests/ci/ for ${wf}` : ''})`,
    '- Fix PR: TODO',
    '',
  ].join('\n');
}
