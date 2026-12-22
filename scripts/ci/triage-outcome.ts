#!/usr/bin/env tsx
/**
 * triage-outcome.ts — what to do after a session of the heavy scan's AI triage.
 *
 * Between 18 and 22 Dec 2026 the triage failed five times (plan T1). Twice the
 * session had written its plan and gone one turn over `--max-turns`, and the
 * job threw the plan away; three times the Max window was spent and the
 * session ended in 0.4 s. The first needs its plan read, the second needs the
 * window to open again, and only a session that ended without a plan for some
 * other reason is worth a second one:
 *
 *   ok     the plan file can be used, whatever the action said about the step
 *   quota  no plan, and the session was refused for quota: do not try again
 *   retry  no plan (or one that cannot be used, which is moved aside)
 *
 * Usage: npx tsx scripts/ci/triage-outcome.ts --plan <plan.json> --queue <candidates.json> [--execution <file>]
 * Writes `verdict` and `detail` to GITHUB_OUTPUT. Exit 0 always: the step
 * "Fail when candidates went untriaged" is the one that turns the job red.
 */
import { appendFileSync, existsSync, readFileSync, renameSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { levelOf, parseExecutionFile, readingFromMessages } from '../metrics/quota.js';
import { urlKey } from '../hourly-types.js';

export type TriageVerdict = 'ok' | 'quota' | 'retry';

/** Why a plan cannot be used, or null when it can. */
export function planProblem(raw: string | null): string | null {
  if (raw === null || !raw.trim()) return 'no plan was written';
  let plan: unknown;
  try {
    plan = JSON.parse(raw);
  } catch (err) {
    return `the plan is not valid JSON (${(err as Error).message.slice(0, 80)})`;
  }
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return 'the plan is not an object';
  const { updates, decisions } = plan as { updates?: unknown; decisions?: unknown };
  if (!Array.isArray(updates)) return 'the plan has no `updates` list';
  if (!Array.isArray(decisions) || decisions.length === 0) return 'the plan has no `decisions`';
  return null;
}

/** Candidates the plan says nothing about, by URL. */
export function undecided(raw: string, candidates: Array<{ url?: unknown }>): string[] {
  const { decisions } = JSON.parse(raw) as { decisions: Array<{ url?: unknown }> };
  const said = new Set(decisions.flatMap((d) => (typeof d?.url === 'string' ? [urlKey(d.url)] : [])));
  return candidates.flatMap((c) => (typeof c?.url === 'string' && !said.has(urlKey(c.url)) ? [c.url] : []));
}

export function triageVerdict(planRaw: string | null, executionRaw: string | null): { verdict: TriageVerdict; detail: string } {
  const problem = planProblem(planRaw);
  if (!problem) return { verdict: 'ok', detail: 'the plan can be used' };
  const reading = readingFromMessages(executionRaw ? parseExecutionFile(executionRaw) : [], 'heavy-triage', '');
  if (levelOf(reading) === 'rejected') {
    return { verdict: 'quota', detail: `the quota window is spent${reading.resetsAt ? ` until ${reading.resetsAt}` : ''}: ${problem}` };
  }
  return { verdict: 'retry', detail: problem };
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const readIf = (p: string | undefined): string | null => (p && existsSync(p) ? readFileSync(p, 'utf8') : null);

function main(): void {
  const plan = arg('plan');
  if (!plan) throw new Error('usage: triage-outcome.ts --plan <plan.json> --queue <candidates.json> [--execution <file>]');
  const raw = readIf(plan);
  const { verdict, detail } = triageVerdict(raw, readIf(arg('execution')));
  console.log(`[triage-outcome] ${verdict}: ${detail}`);
  if (verdict === 'ok') {
    const candidates = JSON.parse(readIf(arg('queue')) ?? '[]') as Array<{ url?: unknown }>;
    const left = undecided(raw!, candidates);
    if (left.length > 0) console.log(`::warning::the triage plan says nothing about ${left.length} of ${candidates.length} candidate(s); they are recorded as discarded for that reason`);
  } else if (raw !== null) {
    renameSync(plan, `${plan}.unusable`);
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `verdict=${verdict}\ndetail=${detail.replace(/[\r\n]+/g, ' ')}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
