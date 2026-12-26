#!/usr/bin/env tsx
/**
 * savings-mode.ts — lower limits for the two pipelines that spend the plan's
 * weekly quota, so the site's own automation leaves room for everything else
 * that shares the window (2026-12-26).
 *
 * Why: measured from the run logs of 21–25 Dec 2026 (`total_cost_usd`, the
 * list-price estimate each session prints; relative weights, not a bill), the
 * heavy scan was 54 % of what the workflows spent and the nightly 38 %. Until
 * 24 Dec a nightly topic cost 0.72–0.77 and a heavy-scan session about 0.6.
 * From 25 Dec (new model and longer prompt, #828–#831) a nightly topic cost
 * 2.15 (28 searches and 37 pages opened at the median, against 6 and 3) and a
 * heavy-scan session about 0.74. At that rate the automation alone would take
 * more than half of the weekly window (estimate). The nightly also wrote far more (208 new events
 * against 23), so this visits fewer topics a night instead of giving that up.
 *
 * The switch: repository variable SAVINGS_MODE, `on` or `off`; unset or
 * anything else = SAVINGS_MODE_DEFAULT. NIGHTLY_MAX_TRACKERS and
 * PULSE_MAX_PER_NIGHT still win over the numbers here when they are set.
 *
 * Usage:
 *   npx tsx scripts/ci/savings-mode.ts limits     # nightly_max / pulse_max lines for GITHUB_OUTPUT (none when off)
 *   npx tsx scripts/ci/savings-mode.ts research   # the nightly prompt's research ceiling
 */
import { pathToFileURL } from 'node:url';

export const SAVINGS_MODE_DEFAULT = true;

/** Topics a night takes by cadence. 21–25 Dec took 46–55; the rest stay due and come first the next night. */
export const SAVINGS_NIGHTLY_MAX = 16;
/** Topics the activity pulse adds on top. */
export const SAVINGS_PULSE_MAX = 2;
/** WebSearch / WebFetch calls of one nightly session. A request to the agent, not a hard stop. */
export const SAVINGS_MAX_SEARCHES = 14;
export const SAVINGS_MAX_FETCHES = 16;

/**
 * Heavy-scan dispatch limits. Replaying 13–25 Dec 2026
 * (scripts/metrics/dispatch-replay.ts), 5.3 dispatches a day instead of 11.5;
 * a candidate >= 0.85 waits 121 min at the median and 196 at the 90th
 * percentile, against 61 and 121. Nothing queued is lost: a later run takes it.
 * `pendingMinIntervalMin` stays under the 6 h schedule, so the fallback still
 * works every 6 h when the light scan is down.
 */
export const SAVINGS_DISPATCH = {
  highMinIntervalMin: 180,
  pendingMinIntervalMin: 300,
  maxPer24h: 6,
  maxPerWindow: 2,
} as const;

export function savingsMode(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.SAVINGS_MODE ?? '').trim().toLowerCase();
  if (v === 'on') return true;
  if (v === 'off') return false;
  return SAVINGS_MODE_DEFAULT;
}

/** GITHUB_OUTPUT lines; empty when off, so the workflow's own defaults apply. */
export function limitLines(on: boolean): string {
  return on ? `nightly_max=${SAVINGS_NIGHTLY_MAX}\npulse_max=${SAVINGS_PULSE_MAX}\n` : '';
}

/** Never empty: the prompt always carries the section. */
export function researchText(on: boolean): string {
  if (!on) return 'RESEARCH CEILING: none tonight beyond the minimum in STEP 2.\n';
  return [
    `RESEARCH CEILING: at most ${SAVINGS_MAX_SEARCHES} WebSearch and ${SAVINGS_MAX_FETCHES} WebFetch calls in the whole run, KPIs`,
    'included. Spend them in this order: what happened since the newest event on file,',
    'the KPIs shown first in kpis.json, the gap days. Read a page once and take from it',
    'everything it supports. When the calls run out, write what you have: a KPI you did',
    'not reach goes in kpisUnverified untouched, and a gap day stays for the next run.',
    'Never write from a search snippet, or without a page you opened, to save a call.',
    '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const on = savingsMode();
  const mode = process.argv[2];
  if (mode === 'limits') process.stdout.write(limitLines(on));
  else if (mode === 'research') process.stdout.write(researchText(on));
  else {
    console.error('usage: savings-mode.ts limits|research');
    process.exit(2);
  }
}
