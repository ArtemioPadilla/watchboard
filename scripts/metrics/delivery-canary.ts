#!/usr/bin/env tsx
/**
 * delivery-canary.ts — is the pipeline actually delivering? (review item O-03)
 *
 * The credential canary proves a token still authenticates; it said nothing
 * while the light scan ran 3% of its schedule, telegram-notify sent nothing
 * for four months and deploys sat behind data commits. These checks look at
 * the artefacts instead:
 *
 *   light-scan  last light scan < LIGHT_SCAN_MAX_AGE_MIN (default 60) — the
 *               `generated` stamp of public/_hourly/alerts.json, which the light
 *               scan rewrites on every run, even an empty one.
 *               The review asked for < 30 min. GitHub runs `*\/15` crons late
 *               and drops most of them (97 of 2,880 in 30 days), so 30 would
 *               page every few hours about a known platform limit. 60 until
 *               the Worker scheduler of #416 dispatches the scan; then set the
 *               repo variable LIGHT_SCAN_MAX_AGE_MIN=30.
 *   telegram    last public Telegram send < 26 h — newest of the light scan's
 *               state.json `alerted`, telegram-sent.json (`sent`), and the
 *               daily video's video-post-*.json `posted.telegram`.
 *   deploy      the last successful Pages deploy started after the last commit
 *               that touched trackers/ (GitHub API), allowing DEPLOY_GRACE_MIN
 *               for the deploy that commit triggers. The rule lives in
 *               scripts/self-heal/watchdog.ts (evaluateDeployLag): the hourly
 *               self-heal watchdog applies the same one and dispatches the
 *               deploy, so this canary only reports it.
 *   artifact    the last deploy's `github-pages` artifact < 1 GB (Pages limit);
 *               `warn` from 0.85 GB. It grew 0.59 → 0.70 GB in one week of
 *               December 2026: the warning leaves weeks, not hours, to cut.
 *   scheduler   the Worker's external scheduler dispatched light-scan.yml
 *               within SCHEDULER_MAX_AGE_MIN (default 30): GET
 *               https://push.watchboard.dev/health, `dispatch.workflows
 *               ["light-scan.yml"]` present, `ok: true`, `at` recent. Fails
 *               when it is missing (no GITHUB_DISPATCH_TOKEN, or the Worker is
 *               down), `ok: false` (token expired or revoked: HTTP 401) or
 *               stale (the cron trigger stopped). Runbook:
 *               docs/runbooks/secrets-and-variables.md, GITHUB_DISPATCH_TOKEN.
 *
 * A check that cannot be evaluated (no token, API down) is `unknown`: a
 * warning, never a pass and never an alert. `--break <check>` replaces that
 * check's input with a broken value — the dry-run that proves the alert fires.
 *
 * Usage: npx tsx scripts/metrics/delivery-canary.ts [--alert] [--break light-scan|telegram|deploy|artifact|scheduler]
 * Env:   GITHUB_TOKEN, GITHUB_REPOSITORY (deploy, artifact); SCHEDULER_HEALTH_URL
 *        (default the Worker's /health) and SCHEDULER_MAX_AGE_MIN; TELEGRAM_BOT_TOKEN +
 *        TELEGRAM_ALERT_CHAT_ID for the alert (scripts/ci/ops-alert.sh, private chat only).
 * Exit:  0 all ok/unknown, 1 a check failed.
 */
import { existsSync, readFileSync, readdirSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { evaluateDeployLag } from '../self-heal/watchdog.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const CHECK_IDS = ['light-scan', 'telegram', 'deploy', 'artifact', 'scheduler'] as const;
export type CheckId = (typeof CHECK_IDS)[number];

/** What GET /health of the Worker said about the light-scan dispatch. */
export interface SchedulerHealth {
  /** The endpoint answered with JSON. */
  reachable: boolean;
  error?: string;
  /** `dispatch.configured`: GITHUB_DISPATCH_TOKEN is set on the Worker. */
  configured?: boolean;
  /** `dispatch.workflows["light-scan.yml"]`, or null when absent. */
  lightScan?: { at?: string; ok?: boolean; status?: number; error?: string } | null;
}

export interface DeliveryInputs {
  lightScanAt: string | null;
  telegramAt: string | null;
  lastDataCommitAt: string | null;
  lastDeployStartedAt: string | null;
  artifactBytes: number | null;
  /** Absent: not checked (older callers); the check is then `unknown`. */
  scheduler?: SchedulerHealth | null;
}

export interface Thresholds {
  lightScanMaxAgeMin: number;
  telegramMaxAgeH: number;
  deployGraceMin: number;
  artifactMaxBytes: number;
  /** From here the artifact check warns (does not fail). */
  artifactWarnBytes: number;
  schedulerMaxAgeMin: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  lightScanMaxAgeMin: 60,
  // The evening roundup is the one message of a quiet day, and its run starts anywhere from 20:00 to 21:00 UTC.
  telegramMaxAgeH: 26,
  deployGraceMin: 180,
  artifactMaxBytes: 1_000_000_000,
  artifactWarnBytes: 850_000_000,
  // The Worker dispatches every 15 min; two missed slots is a real stop.
  schedulerMaxAgeMin: 30,
};

export const SCHEDULER_HEALTH_URL = 'https://push.watchboard.dev/health';

/** `warn`: still working, close to a limit — a `::warning::`, never an alert or a red run. */
export interface CheckResult { id: CheckId; status: 'ok' | 'warn' | 'fail' | 'unknown'; detail: string }

const ageMin = (iso: string | null, now: Date) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? null : (now.getTime() - t) / 60_000;
};
const fmtAge = (min: number) => (min < 120 ? `${Math.round(min)} min` : `${(min / 60).toFixed(1)} h`);

export function evaluateDelivery(i: DeliveryInputs, now: Date, th: Thresholds = DEFAULT_THRESHOLDS): CheckResult[] {
  const out: CheckResult[] = [];

  const ls = ageMin(i.lightScanAt, now);
  out.push(ls == null
    ? { id: 'light-scan', status: 'fail', detail: 'no light-scan timestamp in public/_hourly/alerts.json' }
    : { id: 'light-scan', status: ls <= th.lightScanMaxAgeMin ? 'ok' : 'fail', detail: `last light scan ${fmtAge(ls)} ago (limit ${th.lightScanMaxAgeMin} min)` });

  const tg = ageMin(i.telegramAt, now);
  out.push(tg == null
    ? { id: 'telegram', status: 'fail', detail: 'no Telegram send recorded anywhere' }
    : { id: 'telegram', status: tg <= th.telegramMaxAgeH * 60 ? 'ok' : 'fail', detail: `last Telegram send ${fmtAge(tg)} ago (limit ${th.telegramMaxAgeH} h)` });

  // One rule for "data committed but not live", shared with the self-heal
  // watchdog, which also dispatches deploy.yml when it fails
  // (scripts/self-heal/watchdog.ts, evaluateDeployLag). This check keeps
  // reporting it every 3 h; the watchdog is the one that acts.
  out.push({ id: 'deploy', ...evaluateDeployLag(i.lastDataCommitAt, i.lastDeployStartedAt, now.toISOString(), th.deployGraceMin) });

  if (i.artifactBytes == null) {
    out.push({ id: 'artifact', status: 'unknown', detail: 'Pages artifact size not readable' });
  } else {
    const gb = (i.artifactBytes / 1e9).toFixed(2);
    const status = i.artifactBytes >= th.artifactMaxBytes ? 'fail' : i.artifactBytes >= th.artifactWarnBytes ? 'warn' : 'ok';
    out.push({ id: 'artifact', status, detail: `Pages artifact ${gb} GB (warn ${(th.artifactWarnBytes / 1e9).toFixed(2)} GB, limit ${(th.artifactMaxBytes / 1e9).toFixed(0)} GB)` });
  }

  out.push(evaluateScheduler(i.scheduler, now, th.schedulerMaxAgeMin));
  return out;
}

/**
 * The external scheduler (Worker cron → workflow_dispatch of light-scan.yml).
 * Missing, `ok: false` or older than `maxAgeMin` fails: the light scan then
 * runs only on GitHub's own schedule, 3-4 of 96 slots a day in Dec 2026.
 */
export function evaluateScheduler(h: SchedulerHealth | null | undefined, now: Date, maxAgeMin: number): CheckResult {
  const id = 'scheduler' as const;
  if (h === undefined) return { id, status: 'unknown', detail: 'scheduler health not checked' };
  if (!h || !h.reachable) return { id, status: 'fail', detail: `Worker /health not reachable (${h?.error ?? 'no answer'})` };
  const ls = h.lightScan;
  if (!ls) {
    return { id, status: 'fail', detail: h.configured === false
      ? 'no light-scan.yml dispatch recorded: GITHUB_DISPATCH_TOKEN is not set on the Worker'
      : 'no light-scan.yml dispatch recorded by the Worker' };
  }
  if (ls.ok !== true) {
    return { id, status: 'fail', detail: `last light-scan.yml dispatch failed (HTTP ${ls.status ?? '?'}${ls.error ? `: ${String(ls.error).slice(0, 120)}` : ''}) — token expired or revoked?` };
  }
  const age = ageMin(ls.at ?? null, now);
  if (age == null) return { id, status: 'fail', detail: 'last light-scan.yml dispatch has no readable time' };
  return age <= maxAgeMin
    ? { id, status: 'ok', detail: `light-scan.yml dispatched ${fmtAge(age)} ago (limit ${maxAgeMin} min)` }
    : { id, status: 'fail', detail: `last light-scan.yml dispatch ${fmtAge(age)} ago (limit ${maxAgeMin} min): the Worker cron stopped dispatching` };
}

/** GET the Worker's /health and keep what the scheduler check needs. */
export async function fetchSchedulerHealth(url: string, fetchFn: typeof fetch = fetch): Promise<SchedulerHealth> {
  try {
    const r = await fetchFn(url, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
    if (!r.ok) return { reachable: false, error: `HTTP ${r.status}` };
    const body = await r.json() as { dispatch?: { configured?: boolean; workflows?: Record<string, SchedulerHealth['lightScan']> } };
    return {
      reachable: true,
      configured: body?.dispatch?.configured,
      lightScan: body?.dispatch?.workflows?.['light-scan.yml'] ?? null,
    };
  } catch (err) {
    return { reachable: false, error: String(err instanceof Error ? err.message : err) };
  }
}

/** A dry-run: the named input set to a value that must fail. */
export function breakInput(i: DeliveryInputs, id: CheckId, now: Date): DeliveryInputs {
  const longAgo = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  switch (id) {
    case 'light-scan': return { ...i, lightScanAt: longAgo };
    case 'telegram': return { ...i, telegramAt: longAgo };
    case 'deploy': return { ...i, lastDataCommitAt: new Date(now.getTime() - 86_400_000).toISOString(), lastDeployStartedAt: longAgo };
    case 'artifact': return { ...i, artifactBytes: 2_000_000_000 };
    case 'scheduler': return { ...i, scheduler: { reachable: true, configured: true, lightScan: { at: longAgo, ok: true, status: 204 } } };
  }
}

const readJson = <T>(path: string, fallback: T): T => {
  if (!existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; }
};

const latest = (values: (string | null | undefined)[]): string | null =>
  values.filter((v): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))).sort().pop() ?? null;

/** Newest public Telegram send across the three writers. */
export function lastTelegramSend(root: string): string | null {
  const hourly = join(root, 'public', '_hourly');
  const state = readJson<{ alerted?: { ts?: string; telegram?: string }[] }>(join(hourly, 'state.json'), {});
  const sent = readJson<{ entries?: { sentAt?: string; status?: string }[] }>(join(hourly, 'telegram-sent.json'), {});
  const social = join(root, 'public', '_social');
  const videoFiles = existsSync(social) ? readdirSync(social).filter((f) => /^video-post-.*\.json$/.test(f)).sort().slice(-6) : [];
  return latest([
    ...(state.alerted ?? []).filter((a) => a.telegram !== 'held').map((a) => a.ts),
    // Legacy entries have no status and were all sent.
    ...(sent.entries ?? []).filter((e) => !e.status || e.status === 'sent').map((e) => e.sentAt),
    ...videoFiles.map((f) => readJson<{ posted?: { telegram?: { postedAt?: string } } }>(join(social, f), {}).posted?.telegram?.postedAt),
  ]);
}

async function gh<T>(path: string): Promise<T | null> {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) return null;
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) { console.log(`::warning::delivery-canary: GET ${path} → HTTP ${r.status}`); return null; }
    return (await r.json()) as T;
  } catch (err) {
    console.log(`::warning::delivery-canary: GET ${path} failed: ${String(err)}`);
    return null;
  }
}

export async function gatherInputs(root: string): Promise<DeliveryInputs> {
  const alerts = readJson<{ generated?: string }>(join(root, 'public', '_hourly', 'alerts.json'), {});
  const commits = await gh<{ commit?: { committer?: { date?: string } } }[]>('/commits?path=trackers&per_page=1');
  const runs = await gh<{ workflow_runs?: { id: number; run_started_at?: string; created_at: string }[] }>(
    '/actions/workflows/deploy.yml/runs?status=success&branch=main&per_page=1',
  );
  const run = runs?.workflow_runs?.[0];
  let artifactBytes: number | null = null;
  if (run) {
    const arts = await gh<{ artifacts?: { name: string; size_in_bytes: number }[] }>(`/actions/runs/${run.id}/artifacts`);
    const pages = arts?.artifacts?.find((a) => a.name === 'github-pages');
    artifactBytes = pages ? pages.size_in_bytes : null;
  }
  if (!process.env.GITHUB_TOKEN) console.log('::warning::delivery-canary: GITHUB_TOKEN not set — deploy and artifact checks are unknown');
  return {
    lightScanAt: alerts.generated ?? null,
    telegramAt: lastTelegramSend(root),
    lastDataCommitAt: commits?.[0]?.commit?.committer?.date ?? null,
    lastDeployStartedAt: run ? run.run_started_at ?? run.created_at : null,
    artifactBytes,
    scheduler: await fetchSchedulerHealth(process.env.SCHEDULER_HEALTH_URL || SCHEDULER_HEALTH_URL),
  };
}

export function thresholdsFromEnv(env: NodeJS.ProcessEnv): Thresholds {
  const n = (v: string | undefined, d: number) => { const x = Number(v); return v && Number.isFinite(x) && x > 0 ? x : d; };
  return {
    lightScanMaxAgeMin: n(env.LIGHT_SCAN_MAX_AGE_MIN, DEFAULT_THRESHOLDS.lightScanMaxAgeMin),
    telegramMaxAgeH: n(env.TELEGRAM_MAX_AGE_H, DEFAULT_THRESHOLDS.telegramMaxAgeH),
    deployGraceMin: n(env.DEPLOY_GRACE_MIN, DEFAULT_THRESHOLDS.deployGraceMin),
    artifactMaxBytes: DEFAULT_THRESHOLDS.artifactMaxBytes,
    artifactWarnBytes: DEFAULT_THRESHOLDS.artifactWarnBytes,
    schedulerMaxAgeMin: n(env.SCHEDULER_MAX_AGE_MIN, DEFAULT_THRESHOLDS.schedulerMaxAgeMin),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const brk = args.includes('--break') ? args[args.indexOf('--break') + 1] : '';
  if (brk && !(CHECK_IDS as readonly string[]).includes(brk)) {
    console.error(`--break must be one of ${CHECK_IDS.join(', ')}`);
    process.exit(2);
  }
  const now = new Date();
  let inputs = await gatherInputs(ROOT);
  if (brk) inputs = breakInput(inputs, brk as CheckId, now);
  const results = evaluateDelivery(inputs, now, thresholdsFromEnv(process.env));

  const icon = { ok: '✅', warn: '⚠️', fail: '❌', unknown: '⚪' } as const;
  const table = ['## Delivery canary' + (brk ? ` (dry-run: ${brk} broken on purpose)` : ''), '', '| Check | Result | Detail |', '|---|---|---|',
    ...results.map((r) => `| ${r.id} | ${icon[r.status]} ${r.status} | ${r.detail} |`)];
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table.join('\n') + '\n');
  console.log(table.join('\n'));
  for (const r of results) if (r.status === 'unknown' || r.status === 'warn') console.log(`::warning::delivery ${r.id}: ${r.detail}`);

  const failed = results.filter((r) => r.status === 'fail');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `failed=${failed.map((f) => f.id).join(' ')}\n`);
  if (failed.length === 0) return;
  for (const f of failed) console.log(`::error::delivery ${f.id}: ${f.detail}`);
  if (args.includes('--alert')) {
    const text = `${brk ? '[DRY-RUN] ' : ''}🚚 Watchboard delivery canary FAILED\n${failed.map((f) => `• ${f.id}: ${f.detail}`).join('\n')}`;
    // Private ops chat only; ops-alert.sh refuses the public channel.
    spawnSync('bash', [join(ROOT, 'scripts/ci/ops-alert.sh'), text], { stdio: 'inherit' });
  }
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error('[delivery-canary] fatal:', err); process.exit(1); });
}
