#!/usr/bin/env tsx
/**
 * dispatch-replay.ts — replays the light → heavy dispatch rules
 * (scripts/ci/heavy-dispatch.ts decideDispatch) on what the light scan really
 * queued, to see what a change to the caps or intervals would do to the time
 * a queued candidate waits for triage. Read-only: it reads the triage log and
 * prints a table; it dispatches nothing and writes nothing.
 *
 * Model: a light scan every 15 min; a dispatched heavy run polls 3 min later
 * and triages the queue (at most MAX_TRIAGE_CANDIDATES, strongest first, the
 * order hourly-scan.ts uses), and is in flight for RUN_MINUTES; the four
 * schedule fallbacks run unless a heavy scan polled within
 * FALLBACK_MIN_INTERVAL_MIN (guardHeavyRun) and do not count against the
 * caps. Heavy runs never fail here, so the numbers are a floor: the
 * 2026-12-15/18 outage, when every heavy run failed, is not in them.
 *
 * Usage (after `npx tsx scripts/ci/state-branch.ts pull light-scan`):
 *   npx tsx scripts/metrics/dispatch-replay.ts [--from ISO] [--to ISO]
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BOT_LOGIN, DISPATCH_POLICY, decideDispatch, guardHeavyRun, type DispatchPolicy, type RunSummary } from '../ci/heavy-dispatch.js';
import { PATHS } from '../hourly-types.js';

export interface QueuedItem { at: number; score: number }
export interface ReplayResult {
  triaged: number;
  /** Minutes from queueing to the heavy poll that triaged it. */
  waitP50: number;
  waitP90: number;
  strongP50: number;
  strongP90: number;
  dispatchesPerDay: number;
  /** Share of dispatches between 21:00 and 06:00 UTC. */
  nightShare: number;
  /** Light-scan ticks with a ≥ 0.85 candidate waiting, by the reason nothing was dispatched. */
  blocked: Record<string, number>;
}

const TICK_MS = 15 * 60_000;
const RUN_MINUTES = 25;
const BATCH = 80;
const SCHEDULE: ReadonlyArray<[number, number]> = [[0, 39], [6, 31], [12, 28], [18, 26]];

const quantile = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
};

/** Pure: replays [from, to) with `policy`. `queued` sorted or not. */
export function replayDispatch(queued: readonly QueuedItem[], from: number, to: number, policy: DispatchPolicy = DISPATCH_POLICY): ReplayResult {
  const items = [...queued].filter((q) => q.at >= from && q.at < to).sort((a, b) => a.at - b.at);
  const runs: Array<RunSummary & { status: string }> = [];
  const waiting: QueuedItem[] = [];
  const waits: number[] = [];
  const strong: number[] = [];
  const blocked: Record<string, number> = {};
  let last: number | undefined;
  let next = 0;
  let dispatched = 0;
  let night = 0;
  const triage = (pollAt: number) => {
    waiting.sort((a, b) => b.score - a.score || a.at - b.at);
    for (const q of waiting.splice(0, BATCH)) {
      const w = (pollAt - q.at) / 60_000;
      waits.push(w);
      if (q.score >= 0.85) strong.push(w);
    }
    last = pollAt;
  };
  for (let t = from; t < to; t += TICK_MS) {
    while (next < items.length && items[next].at <= t) waiting.push(items[next++]);
    for (const r of runs) if (r.status !== 'completed' && Date.parse(r.created_at) + RUN_MINUTES * 60_000 <= t) { r.status = 'completed'; r.conclusion = 'success'; }
    for (const [h, m] of SCHEDULE) {
      const at = new Date(t);
      at.setUTCHours(h, m, 0, 0);
      const s = at.getTime();
      if (s < t - TICK_MS || s >= t) continue;
      const g = guardHeavyRun({ event: 'schedule', lastHeavyScan: last === undefined ? undefined : new Date(last).toISOString(), now: new Date(s) });
      if (g.skip || runs.some((r) => r.status !== 'completed')) continue;
      runs.unshift({ status: 'in_progress', conclusion: null, created_at: new Date(s).toISOString(), event: 'schedule' });
      triage(s + 2 * 60_000);
    }
    const recent = runs.filter((r) => Date.parse(r.created_at) > t - 24 * 3_600_000);
    const d = decideDispatch({ waiting, lastHeavyScan: last === undefined ? undefined : new Date(last).toISOString(), runs: recent, now: new Date(t), policy });
    if (!d.dispatch) {
      if (waiting.some((q) => q.score >= 0.85)) blocked[d.reason] = (blocked[d.reason] ?? 0) + 1;
      continue;
    }
    runs.unshift({ status: 'in_progress', conclusion: null, created_at: new Date(t + 60_000).toISOString(), event: 'workflow_dispatch', actor: { login: BOT_LOGIN } });
    dispatched++;
    const h = new Date(t).getUTCHours();
    if (h >= 21 || h < 6) night++;
    triage(t + 3 * 60_000);
  }
  return {
    triaged: waits.length,
    waitP50: quantile(waits, 0.5), waitP90: quantile(waits, 0.9),
    strongP50: quantile(strong, 0.5), strongP90: quantile(strong, 0.9),
    dispatchesPerDay: dispatched / ((to - from) / 86_400_000),
    nightShare: dispatched ? night / dispatched : 0,
    blocked,
  };
}

function main(argv: string[]): void {
  const arg = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const log = JSON.parse(readFileSync(PATHS.triageLog, 'utf8')) as { entries: Array<{ scanType?: string; decision?: string; timestamp: string; confidence: number }> };
  const queued = log.entries
    .filter((e) => e.scanType === 'light' && e.decision !== 'discard')
    .map((e) => ({ at: Date.parse(e.timestamp), score: e.confidence }));
  const to = Date.parse(arg('--to') ?? new Date().toISOString().slice(0, 10));
  const from = Date.parse(arg('--from') ?? new Date(to - 12 * 86_400_000).toISOString());
  const P = DISPATCH_POLICY;
  const variants: Array<[string, DispatchPolicy]> = [
    [`current (${P.highMinIntervalMin}/${P.pendingMinIntervalMin} min, ${P.maxPer24h}/day, ${P.maxPerWindow}/${P.windowHours} h)`, P],
    ['pending interval 120 min', { ...P, pendingMinIntervalMin: 120 }],
    ['4 per 6 h', { ...P, maxPerWindow: 4 }],
    ['14 per day, 4 per 6 h', { ...P, maxPer24h: 14, maxPerWindow: 4 }],
  ];
  console.log(`Replay ${new Date(from).toISOString()} → ${new Date(to).toISOString()}: ${queued.filter((q) => q.at >= from && q.at < to).length} queued candidates`);
  console.log('| rules | wait p50 / p90 (min) | ≥ 0.85 p50 / p90 | dispatches a day | at night | ticks blocked with ≥ 0.85 waiting |');
  console.log('|---|---|---|---|---|---|');
  for (const [name, policy] of variants) {
    const r = replayDispatch(queued, from, to, policy);
    console.log(`| ${name} | ${r.waitP50.toFixed(0)} / ${r.waitP90.toFixed(0)} | ${r.strongP50.toFixed(0)} / ${r.strongP90.toFixed(0)} | ${r.dispatchesPerDay.toFixed(1)} | ${Math.round(r.nightShare * 100)} % | ${Object.entries(r.blocked).map(([k, v]) => `${k} ${v}`).join(', ')} |`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
