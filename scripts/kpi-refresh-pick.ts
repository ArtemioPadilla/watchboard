#!/usr/bin/env tsx
/**
 * kpi-refresh-pick.ts — which trackers the daily KPI refresh re-verifies (#544).
 *
 * On 2026-12-16, 894 of the 985 KPIs on live trackers (91%) were last verified
 * more than 30 days ago, every one of them dated, none undated. The nightly
 * visited 72 of the 76 live trackers in the previous 14 days, yet only 89 KPI
 * dates moved, on 33 trackers: it spends its turns on events first and reaches
 * the KPI pass with little left. kpi-refresh.yml is a second, KPI-only pass on
 * a few trackers a day; this script decides which ones and which KPIs.
 *
 * Eligible: `status: active`, `temporal: live`, not frozen, with at least one
 * stale KPI (`isStaleKpi`: undated or older than KPI_STALE_DAYS; day counters
 * never). Skipped:
 *   - trackers whose update-log `lastRun` is within SKIP_RECENT_HOURS: the
 *     nightly (or a heavy-scan act job) has just had its turn at them, and a
 *     second writer on the same kpis.json hours later is a conflict waiting;
 *   - trackers this rotation attempted within COOLDOWN_DAYS (from the state
 *     file), so a tracker whose figures cannot be found does not take a slot
 *     every day.
 * Order: the number of stale KPIs, capped at what one run checks
 * (MAX_KPIS_PER_TRACKER), then the oldest stale KPI, then the slug. Within a
 * tracker the KPIs go stalest first, except that the ones the previous attempt
 * could not find go last, so a retry starts with figures not yet tried.
 *
 * The rotation never writes update-log.json: its `lastRun` drives the
 * nightly's cadence, and a KPI pass is not a tracker update.
 *
 * Usage:
 *   KPI_REFRESH_TRACKERS=8 npx tsx scripts/kpi-refresh-pick.ts pick --out plan.json [--slug <slug>] [--now ISO]
 *     → GITHUB_OUTPUT: slugs_json, has_trackers, count; a table in the step summary
 *   npx tsx scripts/kpi-refresh-pick.ts brief --plan plan.json --slug <slug> --out brief.txt
 *     → the per-tracker KPI list the prompt embeds (through set-output-file.sh)
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isStaleKpi, kpiAgeDays } from '../src/lib/kpi-freshness';
import { TRACKER_SLUG_RE } from './lib/triage-plan';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Trackers per run when the repo variable KPI_REFRESH_TRACKERS is unset. */
export const DEFAULT_TRACKERS = 8;
/** Upper bound for KPI_REFRESH_TRACKERS: each one is a Claude session. */
export const MAX_TRACKERS = 20;
/** KPIs one 15-turn session is asked to check. */
export const MAX_KPIS_PER_TRACKER = 10;
/** A tracker whose update-log moved this recently is left to the nightly. */
export const SKIP_RECENT_HOURS = 24;
/** A tracker this rotation attempted this recently waits its turn. */
export const COOLDOWN_DAYS = 7;
/** Run history kept in the state file. */
export const MAX_RUNS = 60;
export const STATE_PATH = 'public/_metrics/kpi-refresh.json';

const HOUR = 3_600_000;
const DAY = 86_400_000;

// ── State (written by kpi-refresh-check.ts apply, read here) ──

export interface KpiRefreshRun {
  at: string;
  trackers: number;
  checked: number;
  changed: number;
  verified: number;
  notFound: number;
  /** Edits the finalize check refused (no report, no source, bad date, schema). */
  rejected: number;
  /** Report entries the diff does not bear out. */
  mismatches: number;
}

export interface KpiRefreshState {
  version: 1;
  updatedAt: string;
  trackers: Record<string, { lastAttempt: string; notFound: string[] }>;
  runs: KpiRefreshRun[];
}

export function emptyState(): KpiRefreshState {
  return { version: 1, updatedAt: '', trackers: {}, runs: [] };
}

export function readState(path: string): KpiRefreshState {
  try {
    const s = JSON.parse(readFileSync(path, 'utf8'));
    if (s && s.version === 1 && s.trackers && typeof s.trackers === 'object' && Array.isArray(s.runs)) return s;
  } catch { /* missing or unreadable: start over */ }
  return emptyState();
}

// ── Plan ──

export interface TrackerInput {
  slug: string;
  config: { status?: string; temporal?: string; frozen?: unknown };
  /** Parsed kpis.json (anything: validated here). */
  kpis: unknown;
  /** update-log.json `lastRun`. */
  lastRun: string | null;
}

export interface PlannedKpi {
  id: string;
  label: string;
  value: string;
  source: string;
  lastUpdated: string | null;
  ageDays: number | null;
  /** The previous attempt could not find this one. */
  retry: boolean;
}

export interface PlannedTracker {
  slug: string;
  staleCount: number;
  oldestAgeDays: number | null;
  kpis: PlannedKpi[];
}

export interface Plan {
  generatedAt: string;
  /** UTC date of the run: the only `lastUpdated` the finalize check accepts as "today". */
  date: string;
  count: number;
  /** Trackers with at least one stale KPI before the skips. */
  eligible: number;
  trackers: PlannedTracker[];
  skipped: { recentlyUpdated: string[]; cooldown: string[] };
}

export interface PickOptions {
  count: number;
  maxKpis?: number;
  skipHours?: number;
  cooldownDays?: number;
  /** Manual dispatch: this tracker only, skips and cooldown ignored. */
  only?: string;
}

type RawKpi = { id?: unknown; label?: unknown; value?: unknown; source?: unknown; lastUpdated?: unknown; dayCounter?: unknown };

function isLive(c: TrackerInput['config']): boolean {
  return c.status === 'active' && (c.temporal ?? 'live') === 'live' && !c.frozen;
}

const ageKey = (a: number | null) => (a === null ? Infinity : a);

/** Age of the oldest KPI in the list; null when one is undated. */
function oldestAge(kpis: PlannedKpi[]): number | null {
  const max = Math.max(...kpis.map((k) => ageKey(k.ageDays)));
  return max === Infinity ? null : max;
}

function plannedKpis(t: TrackerInput, now: Date, notFound: Set<string>, all: boolean): PlannedKpi[] {
  if (!Array.isArray(t.kpis)) return [];
  const out: PlannedKpi[] = [];
  for (const k of t.kpis as RawKpi[]) {
    if (!k || typeof k !== 'object' || k.dayCounter || typeof k.id !== 'string') continue;
    const lastUpdated = typeof k.lastUpdated === 'string' ? k.lastUpdated : undefined;
    if (!all && !isStaleKpi({ lastUpdated }, now)) continue;
    out.push({
      id: k.id,
      label: String(k.label ?? ''),
      value: String(k.value ?? ''),
      source: String(k.source ?? ''),
      lastUpdated: lastUpdated ?? null,
      ageDays: kpiAgeDays({ lastUpdated }, now),
      retry: notFound.has(k.id),
    });
  }
  // Not tried last time first, then oldest (undated counts as oldest), then id.
  return out.sort((a, b) => Number(a.retry) - Number(b.retry) || ageKey(b.ageDays) - ageKey(a.ageDays) || a.id.localeCompare(b.id));
}

export function planRefresh(inputs: TrackerInput[], state: KpiRefreshState, now: Date, opts: PickOptions): Plan {
  const maxKpis = opts.maxKpis ?? MAX_KPIS_PER_TRACKER;
  const skipMs = (opts.skipHours ?? SKIP_RECENT_HOURS) * HOUR;
  const cooldownMs = (opts.cooldownDays ?? COOLDOWN_DAYS) * DAY;
  const plan: Plan = {
    generatedAt: now.toISOString(),
    date: now.toISOString().slice(0, 10),
    count: opts.count,
    eligible: 0,
    trackers: [],
    skipped: { recentlyUpdated: [], cooldown: [] },
  };

  const candidates: PlannedTracker[] = [];
  for (const t of inputs) {
    if (opts.only && t.slug !== opts.only) continue;
    if (!isLive(t.config)) continue;
    const notFound = new Set(state.trackers[t.slug]?.notFound ?? []);
    // A manual run on one tracker checks its oldest KPIs even when none is stale yet.
    const stale = plannedKpis(t, now, notFound, false);
    const kpis = stale.length || !opts.only ? stale : plannedKpis(t, now, notFound, true);
    if (!kpis.length) continue;
    plan.eligible++;
    if (!opts.only) {
      const lastRun = t.lastRun ? Date.parse(t.lastRun) : NaN;
      if (!Number.isNaN(lastRun) && now.getTime() - lastRun < skipMs) {
        plan.skipped.recentlyUpdated.push(t.slug);
        continue;
      }
      const attempt = Date.parse(state.trackers[t.slug]?.lastAttempt ?? '');
      if (!Number.isNaN(attempt) && now.getTime() - attempt < cooldownMs) {
        plan.skipped.cooldown.push(t.slug);
        continue;
      }
    }
    candidates.push({
      slug: t.slug,
      staleCount: stale.length,
      oldestAgeDays: oldestAge(kpis),
      kpis: kpis.slice(0, maxKpis),
    });
  }

  candidates.sort(
    (a, b) =>
      Math.min(b.staleCount, maxKpis) - Math.min(a.staleCount, maxKpis) ||
      ageKey(b.oldestAgeDays) - ageKey(a.oldestAgeDays) ||
      a.slug.localeCompare(b.slug),
  );
  plan.trackers = candidates.slice(0, opts.count);
  return plan;
}

/** The KPI list for one tracker's prompt. */
export function renderBrief(t: PlannedTracker): string {
  const lines = [`KPIS TO CHECK (${t.kpis.length}; the stalest first, check them in this order):`];
  for (const k of t.kpis) {
    const when = k.lastUpdated === null ? 'never dated' : `last verified ${k.lastUpdated.slice(0, 10)} (${k.ageDays} days ago)`;
    lines.push(
      `- id "${k.id}" — ${k.label} — value "${k.value}" — source "${k.source}" — ${when}` +
        (k.retry ? ' — not found by the previous attempt' : ''),
    );
  }
  return lines.join('\n') + '\n';
}

/** KPI_REFRESH_TRACKERS, or the default with a warning when it is not a sane integer. */
export function trackerCount(raw: string | undefined): { count: number; warning?: string } {
  if (raw === undefined || raw.trim() === '') return { count: DEFAULT_TRACKERS };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_TRACKERS) {
    return { count: DEFAULT_TRACKERS, warning: `KPI_REFRESH_TRACKERS="${raw}" is not an integer from 1 to ${MAX_TRACKERS}; using ${DEFAULT_TRACKERS}` };
  }
  return { count: n };
}

// ── I/O ──

export function loadInputs(root: string = ROOT): TrackerInput[] {
  const dir = join(root, 'trackers');
  const out: TrackerInput[] = [];
  for (const slug of readdirSync(dir).sort()) {
    let config: TrackerInput['config'];
    try {
      config = JSON.parse(readFileSync(join(dir, slug, 'tracker.json'), 'utf8'));
    } catch {
      continue;
    }
    let kpis: unknown = [];
    try { kpis = JSON.parse(readFileSync(join(dir, slug, 'data', 'kpis.json'), 'utf8')); } catch { /* no KPIs */ }
    let lastRun: string | null = null;
    try {
      const log = JSON.parse(readFileSync(join(dir, slug, 'data', 'update-log.json'), 'utf8'));
      lastRun = typeof log.lastRun === 'string' && log.lastRun ? log.lastRun : null;
    } catch { /* never run */ }
    out.push({ slug, config, kpis, lastRun });
  }
  return out;
}

function setOutput(pairs: Record<string, string>) {
  const out = process.env.GITHUB_OUTPUT;
  if (!out) return;
  appendFileSync(out, Object.entries(pairs).map(([k, v]) => `${k}=${v}\n`).join(''));
}

function summary(text: string) {
  const f = process.env.GITHUB_STEP_SUMMARY;
  if (f) appendFileSync(f, text);
}

export function renderPlanSummary(plan: Plan): string {
  const lines = [
    '## KPI refresh — pick',
    '',
    `- Live trackers with stale KPIs: **${plan.eligible}**; picked **${plan.trackers.length}** of ${plan.count}`,
    `- Skipped, updated in the last ${SKIP_RECENT_HOURS} h: ${plan.skipped.recentlyUpdated.length}` +
      (plan.skipped.recentlyUpdated.length ? ` (${plan.skipped.recentlyUpdated.join(', ')})` : ''),
    `- Skipped, attempted in the last ${COOLDOWN_DAYS} days: ${plan.skipped.cooldown.length}` +
      (plan.skipped.cooldown.length ? ` (${plan.skipped.cooldown.join(', ')})` : ''),
    '',
  ];
  if (plan.trackers.length) {
    lines.push('| Tracker | Stale KPIs | Oldest | Checking |', '|---|---|---|---|');
    for (const t of plan.trackers) {
      lines.push(`| ${t.slug} | ${t.staleCount} | ${t.oldestAgeDays === null ? 'undated' : `${t.oldestAgeDays}d`} | ${t.kpis.length} |`);
    }
  }
  return lines.join('\n') + '\n\n';
}

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

  if (cmd === 'pick') {
    const out = arg('--out');
    if (!out) { console.error('usage: kpi-refresh-pick.ts pick --out <plan.json> [--slug <slug>] [--now ISO]'); process.exit(2); }
    const only = arg('--slug')?.trim() || undefined;
    if (only && (!TRACKER_SLUG_RE.test(only) || !existsSync(join(ROOT, 'trackers', only, 'tracker.json')))) {
      console.error('::error::tracker_slug must be an existing tracker slug [a-z0-9-]');
      process.exit(1);
    }
    const { count, warning } = trackerCount(process.env.KPI_REFRESH_TRACKERS);
    if (warning) console.log(`::warning::${warning}`);
    const now = arg('--now') ? new Date(arg('--now')!) : new Date();
    const plan = planRefresh(loadInputs(), readState(join(ROOT, STATE_PATH)), now, { count, only });
    if (only && !plan.trackers.length) {
      console.error(`::error::${only} is not an active live tracker with KPIs to check`);
      process.exit(1);
    }
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(plan, null, 2) + '\n');
    const slugs = plan.trackers.map((t) => t.slug);
    console.log(`[kpi-refresh] ${plan.eligible} live trackers with stale KPIs; picked ${slugs.length}: ${slugs.join(' ') || 'none'}`);
    summary(renderPlanSummary(plan));
    setOutput({ slugs_json: JSON.stringify(slugs), has_trackers: String(slugs.length > 0), count: String(slugs.length) });
    return;
  }

  if (cmd === 'brief') {
    const planPath = arg('--plan');
    const slug = arg('--slug');
    const out = arg('--out');
    if (!planPath || !slug || !out) { console.error('usage: kpi-refresh-pick.ts brief --plan <plan.json> --slug <slug> --out <file>'); process.exit(2); }
    const plan: Plan = JSON.parse(readFileSync(planPath, 'utf8'));
    const t = plan.trackers.find((x) => x.slug === slug);
    if (!t) { console.error(`::error::${slug} is not in the plan`); process.exit(1); }
    writeFileSync(out, renderBrief(t));
    return;
  }

  console.error('usage: kpi-refresh-pick.ts pick|brief …');
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
