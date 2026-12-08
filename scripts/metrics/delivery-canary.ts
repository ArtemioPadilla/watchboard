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
 *   telegram    last public Telegram send < 24 h — newest of the light scan's
 *               state.json `alerted`, telegram-sent.json (`sent`), and the
 *               daily video's video-post-*.json `posted.telegram`.
 *   deploy      the last successful Pages deploy started after the last commit
 *               that touched trackers/ (GitHub API), allowing DEPLOY_GRACE_MIN
 *               for the deploy that commit triggers.
 *   artifact    the last deploy's `github-pages` artifact < 1 GB (Pages limit).
 *
 * A check that cannot be evaluated (no token, API down) is `unknown`: a
 * warning, never a pass and never an alert. `--break <check>` replaces that
 * check's input with a broken value — the dry-run that proves the alert fires.
 *
 * Usage: npx tsx scripts/metrics/delivery-canary.ts [--alert] [--break light-scan|telegram|deploy|artifact]
 * Env:   GITHUB_TOKEN, GITHUB_REPOSITORY (deploy, artifact); TELEGRAM_BOT_TOKEN +
 *        TELEGRAM_ALERT_CHAT_ID for the alert (scripts/ci/ops-alert.sh, private chat only).
 * Exit:  0 all ok/unknown, 1 a check failed.
 */
import { existsSync, readFileSync, readdirSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const CHECK_IDS = ['light-scan', 'telegram', 'deploy', 'artifact'] as const;
export type CheckId = (typeof CHECK_IDS)[number];

export interface DeliveryInputs {
  lightScanAt: string | null;
  telegramAt: string | null;
  lastDataCommitAt: string | null;
  lastDeployStartedAt: string | null;
  artifactBytes: number | null;
}

export interface Thresholds {
  lightScanMaxAgeMin: number;
  telegramMaxAgeH: number;
  deployGraceMin: number;
  artifactMaxBytes: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  lightScanMaxAgeMin: 60,
  telegramMaxAgeH: 24,
  deployGraceMin: 180,
  artifactMaxBytes: 1_000_000_000,
};

export interface CheckResult { id: CheckId; status: 'ok' | 'fail' | 'unknown'; detail: string }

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

  const commitAge = ageMin(i.lastDataCommitAt, now);
  if (commitAge == null || i.lastDeployStartedAt == null) {
    out.push({ id: 'deploy', status: 'unknown', detail: 'last data commit or last successful deploy not readable' });
  } else if (Date.parse(i.lastDeployStartedAt) >= Date.parse(i.lastDataCommitAt as string)) {
    out.push({ id: 'deploy', status: 'ok', detail: `last deploy started after the last data commit (${fmtAge(commitAge)} ago)` });
  } else if (commitAge <= th.deployGraceMin) {
    out.push({ id: 'deploy', status: 'ok', detail: `data commit ${fmtAge(commitAge)} old, within the ${th.deployGraceMin} min grace for its deploy` });
  } else {
    out.push({ id: 'deploy', status: 'fail', detail: `data committed ${fmtAge(commitAge)} ago is not live: last successful deploy started ${i.lastDeployStartedAt}` });
  }

  if (i.artifactBytes == null) {
    out.push({ id: 'artifact', status: 'unknown', detail: 'Pages artifact size not readable' });
  } else {
    const gb = (i.artifactBytes / 1e9).toFixed(2);
    out.push({ id: 'artifact', status: i.artifactBytes < th.artifactMaxBytes ? 'ok' : 'fail', detail: `Pages artifact ${gb} GB (limit ${(th.artifactMaxBytes / 1e9).toFixed(0)} GB)` });
  }
  return out;
}

/** A dry-run: the named input set to a value that must fail. */
export function breakInput(i: DeliveryInputs, id: CheckId, now: Date): DeliveryInputs {
  const longAgo = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  switch (id) {
    case 'light-scan': return { ...i, lightScanAt: longAgo };
    case 'telegram': return { ...i, telegramAt: longAgo };
    case 'deploy': return { ...i, lastDataCommitAt: new Date(now.getTime() - 86_400_000).toISOString(), lastDeployStartedAt: longAgo };
    case 'artifact': return { ...i, artifactBytes: 2_000_000_000 };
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
  const state = readJson<{ alerted?: { ts?: string }[] }>(join(hourly, 'state.json'), {});
  const sent = readJson<{ entries?: { sentAt?: string; status?: string }[] }>(join(hourly, 'telegram-sent.json'), {});
  const social = join(root, 'public', '_social');
  const videoFiles = existsSync(social) ? readdirSync(social).filter((f) => /^video-post-.*\.json$/.test(f)).sort().slice(-6) : [];
  return latest([
    ...(state.alerted ?? []).map((a) => a.ts),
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
  };
}

export function thresholdsFromEnv(env: NodeJS.ProcessEnv): Thresholds {
  const n = (v: string | undefined, d: number) => { const x = Number(v); return v && Number.isFinite(x) && x > 0 ? x : d; };
  return {
    lightScanMaxAgeMin: n(env.LIGHT_SCAN_MAX_AGE_MIN, DEFAULT_THRESHOLDS.lightScanMaxAgeMin),
    telegramMaxAgeH: n(env.TELEGRAM_MAX_AGE_H, DEFAULT_THRESHOLDS.telegramMaxAgeH),
    deployGraceMin: n(env.DEPLOY_GRACE_MIN, DEFAULT_THRESHOLDS.deployGraceMin),
    artifactMaxBytes: DEFAULT_THRESHOLDS.artifactMaxBytes,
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

  const icon = { ok: '✅', fail: '❌', unknown: '⚪' } as const;
  const table = ['## Delivery canary' + (brk ? ` (dry-run: ${brk} broken on purpose)` : ''), '', '| Check | Result | Detail |', '|---|---|---|',
    ...results.map((r) => `| ${r.id} | ${icon[r.status]} ${r.status} | ${r.detail} |`)];
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table.join('\n') + '\n');
  console.log(table.join('\n'));
  for (const r of results) if (r.status === 'unknown') console.log(`::warning::delivery ${r.id}: ${r.detail}`);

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
