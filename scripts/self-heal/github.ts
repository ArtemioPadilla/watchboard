/**
 * github.ts — the watchdog's I/O: read runs, jobs, logs and commits from the
 * GitHub REST API, and execute the two remedies it may take (re-run failed
 * jobs, dispatch a workflow). Everything here is thin; the decisions are in
 * watchdog.ts.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  failingStepExcerpt,
  firstErrorLine,
  isTransient,
  normaliseError,
  saysDoNotRerun,
} from './log-analysis.js';
import type { CommitInfo, FailureInfo, RunInfo, TriageItem, WatchedWorkflow } from './watchdog.js';

export interface Gh {
  repo: string;
  token?: string;
  api: string;
  fetch: typeof fetch;
  log: (line: string) => void;
}

export function ghFromEnv(env: NodeJS.ProcessEnv = process.env): Gh {
  return {
    repo: env.GITHUB_REPOSITORY || 'ArtemioPadilla/watchboard',
    token: env.GH_TOKEN || env.GITHUB_TOKEN,
    api: env.GITHUB_API_URL || 'https://api.github.com',
    fetch,
    log: (l) => console.log(l),
  };
}

function headers(gh: Gh, accept = 'application/vnd.github+json'): Record<string, string> {
  return { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', ...(gh.token ? { Authorization: `Bearer ${gh.token}` } : {}) };
}

export async function ghJson<T>(gh: Gh, path: string): Promise<T> {
  const url = path.startsWith('http') ? path : `${gh.api}/repos/${gh.repo}${path}`;
  let last: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await gh.fetch(url, { headers: headers(gh), signal: AbortSignal.timeout(30_000) });
      if (r.ok) return (await r.json()) as T;
      last = new Error(`GET ${path} → HTTP ${r.status}`);
      if (r.status < 500 && r.status !== 429) break;
    } catch (err) {
      last = err;
    }
    await new Promise((res) => setTimeout(res, 1000 * attempt));
  }
  throw last instanceof Error ? last : new Error(String(last));
}

export async function ghText(gh: Gh, path: string): Promise<string> {
  const r = await gh.fetch(`${gh.api}/repos/${gh.repo}${path}`, { headers: headers(gh), signal: AbortSignal.timeout(60_000), redirect: 'follow' });
  if (!r.ok) throw new Error(`GET ${path} → HTTP ${r.status}`);
  return r.text();
}

export async function ghPost(gh: Gh, path: string, body?: unknown): Promise<void> {
  const r = await gh.fetch(`${gh.api}/repos/${gh.repo}${path}`, {
    method: 'POST',
    headers: { ...headers(gh), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new Error(`POST ${path} → HTTP ${r.status} ${(await r.text().catch(() => '')).slice(0, 200)}`);
}

// ── Runs ─────────────────────────────────────────────────────────────────

interface ApiRun {
  id: number;
  event: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  updated_at: string;
  run_attempt?: number;
  head_branch?: string;
}

export const toRun = (workflow: string, r: ApiRun): RunInfo => ({
  id: r.id,
  workflow,
  event: r.event,
  status: r.status,
  conclusion: r.conclusion,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  runAttempt: r.run_attempt ?? 1,
});

/** The newest `perPage` runs of a workflow on main, newest first. */
export async function listRuns(gh: Gh, file: string, perPage = 100, extra = ''): Promise<RunInfo[]> {
  const body = await ghJson<{ workflow_runs: ApiRun[] }>(gh, `/actions/workflows/${file}/runs?branch=main&per_page=${perPage}${extra}`);
  return body.workflow_runs.filter((r) => !r.head_branch || r.head_branch === 'main').map((r) => toRun(file, r));
}

// ── Failure analysis ─────────────────────────────────────────────────────

interface ApiJob {
  id: number;
  name: string;
  conclusion: string | null;
  completed_at: string | null;
  steps?: { name: string; conclusion: string | null; number: number; started_at?: string | null; completed_at?: string | null }[];
}

/** The job that failed first, notify-* jobs last (they fail because something else did). */
export function pickFailedJob(jobs: ApiJob[]): ApiJob | undefined {
  const failed = jobs.filter((j) => j.conclusion === 'failure' || j.conclusion === 'timed_out');
  const rank = (j: ApiJob) => (/notify|alert/i.test(j.name) ? 1 : 0);
  return failed.sort((a, b) => rank(a) - rank(b) || String(a.completed_at).localeCompare(String(b.completed_at)))[0];
}

/** Matrix suffixes ("update (iran-conflict)") would split one failure into one signature per tracker. */
export const jobKey = (name: string) => name.replace(/\s*\(.*\)\s*$/, '').trim();

export function analyseFailure(workflow: string, run: RunInfo, job: ApiJob | undefined, log: string | null): FailureInfo {
  if (run.conclusion === 'startup_failure' || !job) {
    const error = run.conclusion === 'startup_failure' ? 'the workflow did not start (startup_failure: invalid workflow file?)' : 'no failed job found';
    return { runId: run.id, at: run.updatedAt, job: '-', step: '-', error, signature: `${workflow}|-|-|${error}`, transient: false, doNotRerun: false };
  }
  const failedStep = job.steps?.find((s) => s.conclusion === 'failure');
  const step = failedStep?.name ?? (job.conclusion === 'timed_out' ? '(timed out)' : '(no failed step)');
  const excerpt = log ? failingStepExcerpt(log, 150, failedStep) : [];
  const error = (excerpt.length ? firstErrorLine(excerpt) : '') || (job.conclusion === 'timed_out' ? 'job timed out' : 'log not available');
  return {
    runId: run.id,
    at: run.updatedAt,
    job: jobKey(job.name),
    step,
    error: error.slice(0, 400),
    signature: `${workflow}|${jobKey(job.name)}|${step}|${normaliseError(error)}`,
    transient: excerpt.length ? isTransient(excerpt) : false,
    doNotRerun: excerpt.length ? saysDoNotRerun(excerpt) : false,
  };
}

export async function fetchFailedJob(gh: Gh, runId: number): Promise<{ job?: ApiJob; log: string | null }> {
  const { jobs } = await ghJson<{ jobs: ApiJob[] }>(gh, `/actions/runs/${runId}/jobs?per_page=100&filter=latest`);
  const job = pickFailedJob(jobs);
  if (!job) return { job, log: null };
  try {
    return { job, log: await ghText(gh, `/actions/jobs/${job.id}/logs`) };
  } catch (err) {
    gh.log(`::warning::self-heal: log of job ${job.id} not readable: ${String(err)}`);
    return { job, log: null };
  }
}

// ── Jobs that ran out of time ────────────────────────────────────────────

/** What GitHub writes on a job it cut at its `timeout-minutes`. */
const TIME_LIMIT = /exceeded the maximum execution time(?: of (\w+))?/i;
/** A run a newer one replaced ends in seconds; no job here has a limit under this. */
const SHORTEST_TIMEOUT_MS = 2 * 60_000;

/**
 * GitHub gives a job that ran out of its `timeout-minutes` the same word as a
 * run somebody cancelled or a newer one replaced: `cancelled`. The rules skip
 * that word, so the nightly that lost its metrics and its social queue on
 * 2026-12-23 was "no problem" for the watchdog. Only the job's annotation tells
 * them apart: a run with such a job is judged as `timed_out` from here on
 * (`runs` is changed in place) and its analysis is returned, never as a
 * transient failure: what the job had already published would be done twice.
 *
 * Looks at the cancelled runs newer than the last success, at most `depth` of
 * each workflow.
 */
export async function markTimeouts(gh: Gh, runs: Record<string, RunInfo[]>, cached: Record<string, FailureInfo>, depth = 3): Promise<Record<string, FailureInfo>> {
  const out: Record<string, FailureInfo> = {};
  for (const [file, list] of Object.entries(runs)) {
    const green = list.findIndex((r) => r.conclusion === 'success');
    const cut = list
      .slice(0, green < 0 ? undefined : green)
      .filter((r) => r.status === 'completed' && r.conclusion === 'cancelled' && Date.parse(r.updatedAt) - Date.parse(r.createdAt) >= SHORTEST_TIMEOUT_MS)
      .slice(0, depth);
    for (const run of cut) {
      const known = cached[String(run.id)];
      if (known && known.at === run.updatedAt) {
        run.conclusion = 'timed_out';
        continue;
      }
      try {
        const { jobs } = await ghJson<{ jobs: ApiJob[] }>(gh, `/actions/runs/${run.id}/jobs?per_page=100&filter=latest`);
        for (const job of jobs.filter((j) => j.conclusion === 'cancelled').slice(0, 5)) {
          const notes = await ghJson<{ message?: string }[]>(gh, `/check-runs/${job.id}/annotations`);
          const limit = notes.map((n) => TIME_LIMIT.exec(n.message ?? '')).find(Boolean);
          if (!limit) continue;
          run.conclusion = 'timed_out';
          const error = `the job ran out of its time limit${limit[1] ? ` (${limit[1]})` : ''}`;
          const step = job.steps?.find((x) => x.conclusion === 'cancelled' || (!x.conclusion && x.started_at))?.name ?? '(timed out)';
          out[String(run.id)] = {
            runId: run.id,
            at: run.updatedAt,
            job: jobKey(job.name),
            step,
            error,
            signature: `${file}|${jobKey(job.name)}|${step}|${normaliseError(error)}`,
            transient: false,
            doNotRerun: true,
          };
          break;
        }
      } catch (err) {
        gh.log(`::warning::self-heal: could not tell why ${file} run ${run.id} was cancelled: ${String(err)}`);
      }
    }
  }
  return out;
}

/**
 * Failure analyses the tick needs and the cache lacks: the newest run of each
 * workflow if it failed, and the newest consecutive failures up to `depth`.
 */
export async function analyseFailures(gh: Gh, runs: Record<string, RunInfo[]>, cached: Record<string, FailureInfo>, depth = 3): Promise<Record<string, FailureInfo>> {
  const out: Record<string, FailureInfo> = {};
  for (const [file, list] of Object.entries(runs)) {
    const done = list.filter((r) => r.status === 'completed' && r.conclusion && !['cancelled', 'skipped', 'neutral', 'stale', 'action_required'].includes(r.conclusion));
    for (const r of done.slice(0, depth)) {
      if (!['failure', 'timed_out', 'startup_failure'].includes(r.conclusion ?? '')) break;
      const key = String(r.id);
      // A re-run attempt changes the run's outcome: analyse it again.
      if (cached[key] && cached[key].at === r.updatedAt) continue;
      try {
        const { job, log } = r.conclusion === 'startup_failure' ? { job: undefined, log: null } : await fetchFailedJob(gh, r.id);
        out[key] = analyseFailure(file, r, job, log);
      } catch (err) {
        gh.log(`::warning::self-heal: could not analyse ${file} run ${r.id}: ${String(err)}`);
      }
    }
  }
  return out;
}

// ── Commits ──────────────────────────────────────────────────────────────

interface ApiCommit { commit: { committer?: { date?: string }; message: string } }

export async function listCommits(gh: Gh, since: string, until?: string, maxPages = 10, path = ''): Promise<CommitInfo[]> {
  const out: CommitInfo[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const q = `/commits?sha=main&since=${since}${until ? `&until=${until}` : ''}${path ? `&path=${path}` : ''}&per_page=100&page=${page}`;
    const list = await ghJson<ApiCommit[]>(gh, q);
    for (const c of list) out.push({ at: c.commit.committer?.date ?? '', subject: c.commit.message.split('\n')[0] });
    if (list.length < 100) break;
  }
  return out;
}

export async function lastDataCommit(gh: Gh, until?: string): Promise<string | null> {
  const list = await ghJson<ApiCommit[]>(gh, `/commits?sha=main&path=trackers&per_page=1${until ? `&until=${until}` : ''}`);
  return list[0]?.commit.committer?.date ?? null;
}

// ── Triage log (pulled from state/light-scan by the workflow) ───────────

interface RawTriage { timestamp?: string; scanType?: string; decision?: string; confidence?: number; candidate?: { url?: string } }

export function compactTriage(entries: RawTriage[], sinceMs: number): TriageItem[] {
  const out: TriageItem[] = [];
  for (const e of entries) {
    const at = e.timestamp ?? '';
    if (!(Date.parse(at) >= sinceMs) || !e.candidate?.url) continue;
    out.push({ at, url: e.candidate.url, scan: e.scanType === 'heavy' ? 'heavy' : 'light', decision: e.decision ?? '', confidence: Number(e.confidence ?? 0) });
  }
  return out;
}

/** public/_hourly/triage-log.json (main file only: it keeps about two weeks). null when absent. */
export function readTriage(root: string, sinceMs: number): TriageItem[] | null {
  const p = join(root, 'public', '_hourly', 'triage-log.json');
  if (!existsSync(p)) return null;
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8')) as { entries?: RawTriage[] };
    return compactTriage(raw.entries ?? [], sinceMs);
  } catch {
    return null;
  }
}

// ── Remedies ─────────────────────────────────────────────────────────────

export const rerunFailedJobs = (gh: Gh, runId: number) => ghPost(gh, `/actions/runs/${runId}/rerun-failed-jobs`);

/** workflow_dispatch on main with the workflow's default inputs. */
export const dispatchWorkflow = (gh: Gh, w: Pick<WatchedWorkflow, 'file'>) => ghPost(gh, `/actions/workflows/${w.file}/dispatches`, { ref: 'main' });
