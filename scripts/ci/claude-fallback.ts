#!/usr/bin/env tsx
/**
 * claude-fallback.ts — when a Claude session was cut off by the subscription's
 * plan limit, may this one run again with the API key?
 *
 * On 2026-12-25 the seven-day window ran out at about 15:10 UTC, 59 h before
 * its reset: the nightly lost its last topics, its deploy was skipped, and
 * every later AI job ended in under a second. The secret
 * CLAUDE_FALLBACK_API_KEY (a Claude API key, billed per use, with its own
 * monthly limit in the Claude Console) lets two jobs go on: the nightly's
 * most pressing topics and the heavy scan. Nothing else reads it.
 *
 * Without the secret nothing changes. With it, a session always tries the
 * subscription first; the key is used only after that session reported
 * `rate_limit_event` status `rejected`. A crash, a turn limit or a bad plan is
 * not a reason to spend money.
 *
 * What bounds the spending, besides the key's own limit (costs are the
 * `total_cost_usd` the runs of 24–25 Dec 2026 logged):
 *   - the nightly retries at most FALLBACK_NIGHTLY_MAX topics (median $2.24
 *     each; the whole night of 46 was $105);
 *   - a heavy scan retries its triage (about $1.90) and the first
 *     FALLBACK_SCAN_MAX updates (about $0.65 each), and the light scan starts
 *     one at most every FALLBACK_SCAN_INTERVAL_MIN (heavy-dispatch.ts);
 *   - each session carries --max-budget-usd.
 *
 *   npx tsx scripts/ci/claude-fallback.ts decide --execution <file> [--index <n>] [--max <n>] [--allowed true|false] [--what <text>]
 *     Env: HAS_FALLBACK_KEY=true when the secret is set.
 *     Writes `rejected`, `fallback` and `detail` to GITHUB_OUTPUT, and on a yes
 *     CLAUDE_ON_API_KEY=true to GITHUB_ENV: the two sessions share one `with:`
 *     block, which cannot name this step because it runs after the first one.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { FALLBACK_SCAN_MAX, limitFrom } from '../lib/claude-fallback-limits.js';
import { parseExecutionFile, readingFromMessages } from '../metrics/quota.js';

export interface FallbackInput {
  /** The session reported that the plan limit cut it off. */
  rejected: boolean;
  /** The secret is set. */
  hasKey: boolean;
  /** This job is one of those the caller lets spend. */
  allowed?: boolean;
  /** Position of this job in its matrix, and how many of them may spend. */
  index?: number;
  max?: number;
}

export function decideFallback(i: FallbackInput): { fallback: boolean; detail: string } {
  if (!i.rejected) return { fallback: false, detail: 'the plan limit did not cut this session off' };
  if (!i.hasKey) return { fallback: false, detail: 'cut off by the plan limit; CLAUDE_FALLBACK_API_KEY is not set' };
  if (i.allowed === false) return { fallback: false, detail: 'cut off by the plan limit; the API key does not cover this one' };
  if (i.index !== undefined && i.max !== undefined && i.index >= i.max) {
    return { fallback: false, detail: `cut off by the plan limit; the API key covers the first ${i.max} update(s) of a scan and this is number ${i.index + 1}` };
  }
  return { fallback: true, detail: 'cut off by the plan limit: running again with the API key, billed per use' };
}

function main(): void {
  const [cmd, ...args] = process.argv.slice(2);
  const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  if (cmd !== 'decide') {
    console.error('usage: claude-fallback.ts decide --execution <file> [--index <n>] [--max <n>] [--allowed true|false] [--what <text>]');
    process.exit(2);
  }
  const file = arg('--execution');
  const messages = file && existsSync(file) ? parseExecutionFile(readFileSync(file, 'utf8')) : [];
  const rejected = readingFromMessages(messages, 'fallback', '').level === 'rejected';
  const index = arg('--index');
  const { fallback, detail } = decideFallback({
    rejected,
    hasKey: process.env.HAS_FALLBACK_KEY === 'true',
    allowed: arg('--allowed') !== 'false',
    ...(index !== undefined ? { index: Number(index), max: limitFrom(arg('--max'), FALLBACK_SCAN_MAX) } : {}),
  });
  const what = arg('--what') ?? 'session';
  console.log(`${fallback ? '::notice::' : ''}[claude-fallback] ${what}: ${detail}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `rejected=${rejected}\nfallback=${fallback}\ndetail=${detail}\n`);
  if (fallback && process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, 'CLAUDE_ON_API_KEY=true\n');
  if (fallback && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${what}: ${detail}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
