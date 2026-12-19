#!/usr/bin/env tsx
/**
 * schedule-guard.ts — one run per slot for workflows the Worker scheduler
 * dispatches (worker/handlers/dispatch.ts) and GitHub's `schedule:` still
 * starts as a fallback.
 *
 * GitHub starts scheduled runs late (the 14:00 nightly 6.5-9.5 h late, P-02)
 * or not at all, so the Worker dispatches these workflows itself, 15 minutes
 * before the cron they stand in for, passing that cron as the input
 * `scheduler_slot`. Each workflow turns the input into its run name
 * (`run-name: … [scheduler <cron>]`), which is what the runs API returns as
 * `display_title`. When GitHub's own schedule run of the same cron arrives,
 * its guard job runs this script and skips the run if a dispatched run
 * carrying that marker was created since the cron's nominal fire time minus
 * LEAD_MARGIN_MIN. Nothing else is needed to tell the two apart:
 *
 *   - a human's dispatch has no marker, so it never suppresses a scheduled
 *     run (light-scan.yml's guard counts any dispatch; a manual translation
 *     of one tracker in French must not cancel Sunday's Spanish run);
 *   - each cron has its own marker, so the Wednesday extra translation run
 *     does not suppress Thursday's, nor the daily canary the 3-hourly one;
 *   - the nominal fire time, not a fixed window, bounds the lookup, so a
 *     daily or weekly cron never matches the previous day's dispatch.
 *
 * Unlike light-scan.yml's guard, a dispatched run that FAILED still covers
 * its slot. These are daily or weekly jobs that alert the ops chat when they
 * fail (and two of them spend Claude quota); re-running the same slot hours
 * later from the fallback would repeat the failure or the message. The
 * fallback exists for the Worker not dispatching at all. Only `cancelled`
 * and `skipped` runs do not count.
 *
 * If the lookup itself fails the run goes ahead: a duplicate daily job is a
 * nuisance, a skipped one is a hole.
 *
 * Env: EVENT_NAME, EVENT_SCHEDULE (github.event.schedule), WORKFLOW_FILE
 *      (e.g. translate-data.yml), GITHUB_REPOSITORY, GH_TOKEN/GITHUB_TOKEN,
 *      GITHUB_API_URL, GITHUB_OUTPUT. Writes `skip=true|false`.
 *
 * No imports beyond node: the guard job runs it with `npx tsx` from a sparse
 * checkout, without `npm ci`.
 */
import { appendFileSync } from 'node:fs';

/** Minutes the Worker dispatches ahead of the cron, plus slack for its tick. */
export const LEAD_MARGIN_MIN = 30;

export const schedulerMarker = (cron: string) => `[scheduler ${cron}]`;

// ── A minimal cron matcher (5 fields, UTC; *, */n, a-b, a-b/n, lists) ──────

function parseField(field: string, min: number, max: number): Set<number> {
  const out = new Set<number>();
  for (const part of field.split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) throw new Error(`unsupported cron field "${field}"`);
    const step = m[2] ? Number(m[2]) : 1;
    let lo = min;
    let hi = max;
    if (m[1] !== '*') {
      const [a, b] = m[1].split('-').map(Number);
      lo = a;
      hi = b ?? (m[2] ? max : a);
    }
    if (lo < min || hi > max || lo > hi || step < 1) throw new Error(`cron field "${field}" out of range`);
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

export interface Cron {
  minutes: Set<number>;
  hours: Set<number>;
  days: Set<number>;
  months: Set<number>;
  weekdays: Set<number>;
  domAny: boolean;
  dowAny: boolean;
}

export function parseCron(expr: string): Cron {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) throw new Error(`cron "${expr}" must have 5 fields`);
  const weekdays = parseField(f[4], 0, 7);
  if (weekdays.has(7)) weekdays.add(0);
  return {
    minutes: parseField(f[0], 0, 59),
    hours: parseField(f[1], 0, 23),
    days: parseField(f[2], 1, 31),
    months: parseField(f[3], 1, 12),
    weekdays,
    domAny: f[2] === '*',
    dowAny: f[4] === '*',
  };
}

export function cronMatches(c: Cron, t: number): boolean {
  const d = new Date(t);
  if (!c.minutes.has(d.getUTCMinutes()) || !c.hours.has(d.getUTCHours()) || !c.months.has(d.getUTCMonth() + 1)) return false;
  const dom = c.days.has(d.getUTCDate());
  const dow = c.weekdays.has(d.getUTCDay());
  // Vixie cron: with both fields restricted, either one matching is enough.
  if (!c.domAny && !c.dowAny) return dom || dow;
  return dom && dow;
}

const MIN = 60_000;
/** Look back at most this far (a weekly cron plus a day). */
const MAX_LOOKBACK_MIN = 8 * 24 * 60;

/** The newest fire time of `cron` at or before `now` (ms), or null within 8 days. */
export function previousFire(cron: string, now: number): number | null {
  const c = parseCron(cron);
  let t = Math.floor(now / MIN) * MIN;
  for (let i = 0; i <= MAX_LOOKBACK_MIN; i++, t -= MIN) if (cronMatches(c, t)) return t;
  return null;
}

/** The next fire time of `cron` strictly after `from` (ms), or null within 8 days. */
export function nextFire(cron: string, from: number): number | null {
  const c = parseCron(cron);
  let t = Math.floor(from / MIN) * MIN + MIN;
  for (let i = 0; i <= MAX_LOOKBACK_MIN; i++, t += MIN) if (cronMatches(c, t)) return t;
  return null;
}

// ── The decision ────────────────────────────────────────────────────────

export interface DispatchedRun {
  created_at: string;
  display_title?: string | null;
  conclusion?: string | null;
}

export interface GuardDecision {
  skip: boolean;
  reason: string;
  /** Set when the external scheduler should have covered the slot and did not. */
  warning?: string;
}

const NOT_COUNTED = new Set(['cancelled', 'skipped']);

export function decideSkip(opts: {
  event: string;
  schedule: string;
  /** workflow_dispatch runs of this workflow, any order; null = the lookup failed. */
  runs: DispatchedRun[] | null;
  now: number;
}): GuardDecision {
  if (opts.event !== 'schedule') return { skip: false, reason: `${opts.event || 'unknown'} event: the guard only filters schedule runs` };
  if (!opts.schedule) return { skip: false, reason: 'schedule run without github.event.schedule: running' };
  let fired: number | null;
  try {
    fired = previousFire(opts.schedule, opts.now);
  } catch (e) {
    return { skip: false, reason: `cannot read cron "${opts.schedule}" (${e instanceof Error ? e.message : String(e)}): running` };
  }
  if (fired === null) return { skip: false, reason: `no fire time of "${opts.schedule}" in the last 8 days: running` };
  if (!opts.runs) {
    return { skip: false, reason: 'could not list dispatched runs: running', warning: 'Could not list dispatched runs; running the scheduled run anyway.' };
  }
  const since = fired - LEAD_MARGIN_MIN * MIN;
  const marker = schedulerMarker(opts.schedule);
  const covering = opts.runs.filter(
    (r) => (r.display_title ?? '').includes(marker) && Date.parse(r.created_at) >= since && !NOT_COUNTED.has(r.conclusion ?? ''),
  );
  const sinceIso = new Date(since).toISOString();
  if (covering.length) {
    const c = covering[0];
    return { skip: true, reason: `the Worker scheduler already ran this slot (${marker}, created ${c.created_at}${c.conclusion ? `, ${c.conclusion}` : ', running'}); skipping the fallback run` };
  }
  return {
    skip: false,
    reason: `no dispatched run marked ${marker} since ${sinceIso}: running as fallback`,
    warning: `No run dispatched by the external scheduler for "${opts.schedule}" since ${sinceIso}: running as fallback. Check https://push.watchboard.dev/health (GITHUB_DISPATCH_TOKEN).`,
  };
}

// ── CLI ─────────────────────────────────────────────────────────────────

async function listDispatchedRuns(env: NodeJS.ProcessEnv, workflow: string): Promise<DispatchedRun[] | null> {
  const api = env.GITHUB_API_URL || 'https://api.github.com';
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  const url = `${api}/repos/${env.GITHUB_REPOSITORY}/actions/workflows/${workflow}/runs?event=workflow_dispatch&per_page=30`;
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'watchboard-schedule-guard',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { workflow_runs?: DispatchedRun[] };
    return Array.isArray(body.workflow_runs) ? body.workflow_runs : null;
  } catch {
    return null;
  }
}

export async function main(env: NodeJS.ProcessEnv = process.env, now = Date.now()): Promise<GuardDecision> {
  const event = env.EVENT_NAME ?? '';
  const schedule = env.EVENT_SCHEDULE ?? '';
  const workflow = env.WORKFLOW_FILE ?? '';
  let runs: DispatchedRun[] | null = [];
  if (event === 'schedule') {
    if (!/^[a-z0-9-]+\.ya?ml$/.test(workflow) || !env.GITHUB_REPOSITORY) runs = null;
    else runs = await listDispatchedRuns(env, workflow);
  }
  const d = decideSkip({ event, schedule, runs, now });
  if (d.warning) console.log(`::warning title=Schedule guard::${d.warning}`);
  console.log(d.reason);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `skip=${d.skip}\n`);
  return d;
}

if (process.argv[1] && /schedule-guard\.ts$/.test(process.argv[1])) {
  main().catch((e) => {
    // Never block a run because the guard broke.
    console.log(`::warning title=Schedule guard::guard failed (${e instanceof Error ? e.message : String(e)}); running`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'skip=false\n');
  });
}
