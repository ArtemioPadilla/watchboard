/**
 * External scheduler: the Worker's cron trigger dispatches GitHub workflows.
 *
 * GitHub's own `schedule:` events are throttled for this repo: on 2026-12-06
 * only 3-4 of the 96 quarter-hour light-scan slots ran, and the 14:00 nightly
 * starts 6.5-9.5 h late (docs/reviews/2026-12/audits/latencia.md, P-02).
 * `workflow_dispatch` is an API call, not a cron entry, so it does not wait in
 * that queue. The Worker already has a 15-minute cron trigger (wrangler.toml);
 * this module piggybacks on it instead of spending another of the five cron
 * triggers a free Cloudflare account gets.
 *
 * Security model (decision D1):
 *   - The token is a fine-grained PAT with only `Actions: write` on this one
 *     repository, stored as the Worker secret GITHUB_DISPATCH_TOKEN. That
 *     permission can dispatch ANY workflow_dispatch workflow in the repo,
 *     including the Claude Code Action ones that spend the Max quota, so the
 *     workflow list below is hard-coded and nothing about it comes from a
 *     request, a KV value or an env var.
 *   - No HTTP route calls `runScheduledDispatch`. Only `scheduled()` does.
 *
 * Without the secret this logs a warning and does nothing: the workflows keep
 * running on GitHub's own schedule, exactly as before.
 */

import type { KVNamespace } from '@cloudflare/workers-types';

export const GITHUB_REPO = 'ArtemioPadilla/watchboard';
export const DISPATCH_REF = 'main';

/**
 * The cron expression in wrangler.toml whose ticks drive dispatch. Any other
 * cron trigger added later must not dispatch too, or every slot would be
 * dispatched twice.
 */
export const DISPATCH_CRON = '*/15 * * * *';

export interface DispatchRule {
  /** Workflow file under .github/workflows/. Must declare `workflow_dispatch`. */
  workflow: string;
  /** UTC hours the rule fires in; `'*'` = every hour. */
  hours: readonly number[] | '*';
  /** UTC minutes (multiples of 15) the rule fires at. */
  minutes: readonly number[];
  /** UTC weekdays (0 = Sunday) the rule fires on; omitted = every day. */
  days?: readonly number[];
  /**
   * The cron of the workflow's own `schedule:` entry this dispatch stands in
   * for, sent as the input `scheduler_slot`. The workflow names the run after
   * it and its guard job skips GitHub's late run of the same cron
   * (scripts/ci/schedule-guard.ts). Every rule with a slot fires 15 minutes
   * before that cron, so the dispatched run always exists by the time the
   * schedule run looks for it (tests/worker-dispatch.test.ts).
   */
  slot?: string;
}

/**
 * The allowlist. Only workflows that tolerate GitHub's leftover `schedule:`
 * firing late in the same slot, or skip it, are here:
 *
 *   - light-scan.yml: its `guard` job skips a schedule run when a
 *     workflow_dispatch run was created in the previous 15 min.
 *   - post-social-queue.yml: checks out `ref: main`, keeps per-platform
 *     `postedTo` state and serialises on the `main-commits` concurrency group,
 *     so a second run in the same slot finds nothing due and posts nothing.
 *   - The daily and weekly jobs below with a `slot`: each declares the
 *     `scheduler_slot` input and a `guard` job that skips GitHub's schedule
 *     run of a cron the Worker already dispatched (scripts/ci/schedule-guard.ts,
 *     wave 2). Chosen because a late or skipped run there is visible to
 *     readers or to the owner: translations (a locale serves English while
 *     it waits), the daily metrics and the canary (both measure lateness
 *     themselves), the Sunday thread and the Monday retrospective, and
 *     (#677) Sunday's tracker-lifecycle.yml and Tuesday's self-review.yml.
 *     Of tracker-lifecycle.yml only the Sunday cron (Scout + queue + Prune)
 *     is dispatched: a dispatch with the default inputs (mode both) runs the
 *     same jobs as that schedule run.
 *
 * Deliberately NOT here, although P-02 lists them:
 *   - hourly-scan.yml needs no Worker slot: the light scan dispatches it on
 *     demand (scripts/ci/heavy-dispatch.ts, ADR-0004), and its own `guard`
 *     job, reading lastHeavyScan from the state/hourly-scan branch
 *     (ADR-0005), skips a raced or late schedule run. Its `schedule:` is
 *     only the fallback for when the light scan is down.
 *   - update-data.yml checks out the event SHA, not main. A late GitHub
 *     schedule run that queues behind a dispatched one would update from
 *     pre-run state and spend the Claude quota twice. It needs an early-exit
 *     guard like light-scan.yml's before it can be added.
 *   - tracker-lifecycle.yml's daily queue-only cron stays GitHub's (its
 *     Sunday cron is dispatched, above).
 */
export const DISPATCH_RULES: readonly DispatchRule[] = [
  { workflow: 'light-scan.yml', hours: '*', minutes: [0, 15, 30, 45] },
  { workflow: 'post-social-queue.yml', hours: [8, 13, 18, 22], minutes: [0] },
  // Translations: one rule per cron, since the cron decides locale and size.
  { workflow: 'translate-data.yml', hours: [21], minutes: [45], days: [0], slot: '0 22 * * 0' },
  { workflow: 'translate-data.yml', hours: [21], minutes: [45], days: [2], slot: '0 22 * * 2' },
  { workflow: 'translate-data.yml', hours: [21], minutes: [45], days: [3], slot: '0 22 * * 3' },
  { workflow: 'translate-data.yml', hours: [21], minutes: [45], days: [4], slot: '0 22 * * 4' },
  { workflow: 'translate-data.yml', hours: [21], minutes: [45], days: [1, 5, 6], slot: '0 22 * * 1,5,6' },
  { workflow: 'metrics-daily.yml', hours: [5], minutes: [30], slot: '41 5 * * *' },
  { workflow: 'credential-canary.yml', hours: [5], minutes: [45], slot: '0 6 * * *' },
  { workflow: 'credential-canary.yml', hours: [0, 3, 6, 9, 12, 15, 18, 21], minutes: [15], slot: '23 */3 * * *' },
  { workflow: 'weekly-digest.yml', hours: [15], minutes: [45], days: [0], slot: '0 16 * * 0' },
  { workflow: 'weekly-retro.yml', hours: [13], minutes: [15], days: [1], slot: '29 13 * * 1' },
  { workflow: 'tracker-lifecycle.yml', hours: [9], minutes: [45], days: [0], slot: '0 10 * * 0' },
  { workflow: 'self-review.yml', hours: [8], minutes: [45], days: [2], slot: '0 9 * * 2' },
];

/** Rules due in the quarter-hour slot that contains `scheduledTime`. */
export function rulesDue(
  scheduledTime: number,
  rules: readonly DispatchRule[] = DISPATCH_RULES,
): DispatchRule[] {
  const d = new Date(scheduledTime);
  const hour = d.getUTCHours();
  const day = d.getUTCDay();
  // Cron ticks land on the minute, but round down to the slot anyway so a
  // tick reported a few seconds late still maps to its own slot.
  const minute = Math.floor(d.getUTCMinutes() / 15) * 15;
  return rules.filter(
    (r) => (r.hours === '*' || r.hours.includes(hour)) && r.minutes.includes(minute) && (!r.days || r.days.includes(day)),
  );
}

/** Workflows due in the quarter-hour slot that contains `scheduledTime`. */
export function workflowsDue(
  scheduledTime: number,
  rules: readonly DispatchRule[] = DISPATCH_RULES,
): string[] {
  return rulesDue(scheduledTime, rules).map((r) => r.workflow);
}

export interface DispatchRecord {
  workflow: string;
  /** ISO time of the attempt. */
  at: string;
  /** ISO time of the cron slot that triggered it. */
  slot: string;
  ok: boolean;
  /** HTTP status from GitHub, or 0 when the request itself failed. */
  status: number;
  /** Run id, when GitHub returns one (200 responses since 2026). */
  runId?: number;
  error?: string;
}

export interface DispatchEnv {
  PUSH_SUBSCRIPTIONS: KVNamespace;
  GITHUB_DISPATCH_TOKEN?: string;
}

export interface DispatchDeps {
  fetch: typeof fetch;
  now: () => number;
  log: Pick<Console, 'log' | 'warn' | 'error'>;
}

export type DispatchOutcome =
  | { skipped: 'other-cron' | 'no-token' | 'nothing-due'; records: [] }
  | { skipped?: undefined; records: DispatchRecord[] };

export const KV_LAST_PREFIX = 'dispatch:last:';
/** Last attempt per workflow; read by GET /health. */
export const kvKeyFor = (workflow: string) => `${KV_LAST_PREFIX}${workflow}`;

const REQUEST_TIMEOUT_MS = 10_000;

async function dispatchOne(
  rule: DispatchRule,
  token: string,
  slot: string,
  deps: DispatchDeps,
): Promise<DispatchRecord> {
  const { workflow } = rule;
  const url = `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${workflow}/dispatches`;
  const base = { workflow, at: new Date(deps.now()).toISOString(), slot };
  try {
    const res = await deps.fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        // GitHub rejects REST calls without a User-Agent.
        'User-Agent': 'watchboard-scheduler',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(
        rule.slot ? { ref: DISPATCH_REF, inputs: { scheduler_slot: rule.slot } } : { ref: DISPATCH_REF },
      ),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.status === 204 || res.status === 200) {
      let runId: number | undefined;
      if (res.status === 200) {
        try {
          const body = (await res.json()) as { workflow_run_id?: unknown };
          if (typeof body.workflow_run_id === 'number') runId = body.workflow_run_id;
        } catch {
          // A 200 without a JSON body is still a dispatched run.
        }
      }
      return { ...base, ok: true, status: res.status, ...(runId !== undefined ? { runId } : {}) };
    }
    const text = (await res.text().catch(() => '')).slice(0, 300);
    return { ...base, ok: false, status: res.status, error: text || res.statusText };
  } catch (e) {
    return { ...base, ok: false, status: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Called from `scheduled()` only. Never wire this to an HTTP route: the
 * workflow list is the security boundary for the token.
 */
export async function runScheduledDispatch(
  event: { cron: string; scheduledTime: number },
  env: DispatchEnv,
  deps: DispatchDeps = { fetch: (...a) => fetch(...a), now: Date.now, log: console },
): Promise<DispatchOutcome> {
  if (event.cron !== DISPATCH_CRON) return { skipped: 'other-cron', records: [] };

  const dueRules = rulesDue(event.scheduledTime);
  const due = dueRules.map((r) => r.workflow);
  if (due.length === 0) return { skipped: 'nothing-due', records: [] };

  const token = env.GITHUB_DISPATCH_TOKEN?.trim();
  if (!token) {
    deps.log.warn(
      `[dispatch] GITHUB_DISPATCH_TOKEN is not set; not dispatching ${due.join(', ')}. ` +
        'The workflows still run on GitHub schedule only. See docs/runbooks/secrets-and-variables.md.',
    );
    return { skipped: 'no-token', records: [] };
  }

  const slot = new Date(event.scheduledTime).toISOString();
  const records = await Promise.all(dueRules.map((r) => dispatchOne(r, token, slot, deps)));

  for (const r of records) {
    if (r.ok) {
      deps.log.log(`[dispatch] ${r.workflow} dispatched (HTTP ${r.status}${r.runId ? `, run ${r.runId}` : ''})`);
    } else {
      // No retry inside the slot: the next tick is 15 min away, and the
      // GitHub schedule is still there as a fallback.
      deps.log.error(`[dispatch] ${r.workflow} failed: HTTP ${r.status} ${r.error ?? ''}`.trim());
    }
    try {
      await env.PUSH_SUBSCRIPTIONS.put(kvKeyFor(r.workflow), JSON.stringify(r));
    } catch (e) {
      deps.log.error(`[dispatch] could not record ${r.workflow} in KV:`, e);
    }
  }
  return { records };
}

/**
 * Read-only status for GET /health: last attempt per allowlisted workflow and
 * whether a token is configured. Never returns the token.
 */
export async function dispatchStatus(env: DispatchEnv): Promise<{
  configured: boolean;
  workflows: Record<string, DispatchRecord | null>;
}> {
  const workflows: Record<string, DispatchRecord | null> = {};
  for (const rule of DISPATCH_RULES) {
    if (rule.workflow in workflows) continue;
    workflows[rule.workflow] = (await env.PUSH_SUBSCRIPTIONS.get(
      kvKeyFor(rule.workflow),
      'json',
    )) as DispatchRecord | null;
  }
  return { configured: Boolean(env.GITHUB_DISPATCH_TOKEN?.trim()), workflows };
}
