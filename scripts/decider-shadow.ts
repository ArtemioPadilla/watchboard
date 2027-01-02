/**
 * Shadow run of a local decision model next to the light scan's keyword
 * routing (docs/proposals/decision-models.md). Changes nothing the light scan
 * does: it re-routes the light-scan candidates of a past window with policy B
 * and records the differences.
 *
 *   DECIDER_URL=http://localhost:8011 npx tsx scripts/decider-shadow.ts --out rows.jsonl
 *
 * Reads  public/_hourly/triage-log.json (light decisions and, later, the heavy
 *        scan's verdict on the same URLs) and the active trackers.
 * Writes public/_metrics/decider-shadow.json (one entry per day, 30 days) and
 *        the run's rows to --out (uploaded as an artifact, not committed).
 * Exits 1 when more than a fifth of the model calls failed: a shadow run that
 * silently asked nothing would report "no difference".
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { buildKeywordIndices } from '../src/lib/keyword-match.js';
import { loadAllTrackers } from './lib/load-trackers-node.js';
import { askDecider } from './decider/client.js';
import {
  buildRequest,
  heavyVerdicts,
  lightCandidatesInWindow,
  lightRoute,
  mergeDay,
  parseAnswer,
  keywordInputs,
  policyB,
  shadowWindow,
  shortlistFor,
  stopBefore,
  summarize,
  trackerDescriptions,
  type ShadowFile,
  type ShadowRow,
  type TrackerDescription,
  type TriageEntry,
} from './lib/decider-shadow.js';

const TRIAGE = 'public/_hourly/triage-log.json';
const OUT_FILE = 'public/_metrics/decider-shadow.json';
const SHORTLIST = 8;
/**
 * The light scan logs 1,000-1,800 candidates a day and one run in three stands
 * down on a slow CPU, so about four runs a day have to take them all.
 */
const DEFAULT_MAX_CANDIDATES = '600';
/** Asking stops here and records what it has: the job has 45 minutes, about 5 of them to start the model. */
const ASK_BUDGET_MS = 30 * 60_000;
/** Consecutive failed candidates after which the server is taken as down and nobody else is asked. */
const MAX_CONSECUTIVE_FAILURES = 3;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const url = process.env.DECIDER_URL ?? 'http://localhost:8011';
  const model = process.env.DECIDER_MODEL ?? 'StrandsAgents/strands-decider-E2B-gemma4-v2-2611';
  const revision = process.env.DECIDER_REVISION ?? '';
  const max = Number(process.env.DECIDER_MAX_CANDIDATES || DEFAULT_MAX_CANDIDATES);
  const out = arg('--out') ?? 'decider-shadow-rows.jsonl';
  const now = new Date();

  const file: ShadowFile = existsSync(OUT_FILE)
    ? JSON.parse(readFileSync(OUT_FILE, 'utf8'))
    : { version: 1, model, revision, lastWindowEnd: null, days: {} };
  file.model = model;
  file.revision = revision;

  const log = JSON.parse(readFileSync(TRIAGE, 'utf8'));
  const entries: TriageEntry[] = Array.isArray(log) ? log : log.entries ?? [];
  const { from, to } = shadowWindow(file.lastWindowEnd, now);
  const cands = lightCandidatesInWindow(entries, from, to).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  console.log(`[decider-shadow] window ${from.toISOString()} → ${to.toISOString()}: ${cands.length} candidates (at most ${max} this run)`);
  const last = file.lastWindowEnd ? Date.parse(file.lastWindowEnd) : NaN;
  if (from.getTime() > last) {
    console.log(`::warning::decider shadow: the last window ended ${file.lastWindowEnd}, before the oldest this run may read; the candidates in between are not measured`);
  }

  // The same corpus the light scan builds its indices from.
  const trackers = (loadAllTrackers() as any[]).filter((t) => t.status === 'active');
  const indices = buildKeywordIndices(keywordInputs(trackers));
  const desc: Map<string, TrackerDescription> = trackerDescriptions(trackers);
  const heavy = heavyVerdicts(entries);

  const rows: ShadowRow[] = [];
  let failures = 0;
  let consecutive = 0;
  let windowEnd = to.toISOString();
  const started = Date.now();
  for (const [i, e] of cands.entries()) {
    if (stopBefore(cands, i, Date.now() - started, max, ASK_BUDGET_MS)) {
      windowEnd = cands[i - 1].timestamp;
      console.log(`[decider-shadow] stopped after ${i} of ${cands.length} candidates; the next run starts at ${windowEnd}`);
      break;
    }
    const c = e.candidate;
    const cand = { title: c.title, url: c.url ?? '', source: c.source ?? '', timestamp: c.timestamp ?? '', matchedTracker: null, feedOrigin: 'rss', sourceTier: c.sourceTier } as any;
    const shortlist = shortlistFor(cand, indices, SHORTLIST);
    const kw = { decision: lightRoute(e.decision), tracker: c.matchedTracker ?? '' };
    let answer = null;
    let ms: number | null = null;
    if (shortlist.length && consecutive >= MAX_CONSECUTIVE_FAILURES) {
      // The server looks down: count the rest as failed instead of spending
      // three timed-out attempts on each of them.
      failures++;
    } else if (shortlist.length) {
      try {
        // 503 (queue timeout) and timeouts are retried twice, 5 s then 10 s.
        const r = await askDecider(url, buildRequest(c, shortlist, desc), {
          onRetry: (n, err, wait) => console.log(`[decider-shadow] attempt ${n} failed (${(err as Error).message}); retrying in ${wait / 1000} s`),
        });
        answer = parseAnswer(r.json);
        ms = r.ms;
        consecutive = 0;
      } catch (err) {
        failures++;
        consecutive++;
        console.log(`::warning::decider call failed for ${c.url ?? c.title}: ${(err as Error).message}`);
      }
    }
    rows.push({
      at: e.timestamp,
      url: c.url ?? '',
      title: c.title,
      source: c.source ?? '',
      kw,
      shortlist,
      model: answer,
      b: policyB(kw, answer),
      heavy: c.url ? heavy.get(c.url) ?? null : null,
      ms,
    });
  }

  writeFileSync(out, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
  const run = summarize(rows);
  const day = now.toISOString().slice(0, 10);
  const next = mergeDay(file, day, run, windowEnd);
  writeFileSync(OUT_FILE, JSON.stringify(next, null, 2) + '\n');

  const attempts = rows.filter((r) => r.shortlist.length).length;
  const lines = [
    `## Decider shadow run — ${rows.length} candidates`,
    '',
    `Window ${from.toISOString()} → ${windowEnd}; model ${model}${revision ? `@${revision.slice(0, 12)}` : ''}; asked ${run.asked} of ${attempts} with a shortlist; ${failures} failed calls.`,
    '',
    '| keywords → policy B | count |',
    '|---|---|',
    ...Object.entries(run.transitions).sort().map(([k, v]) => `| ${k} | ${v} |`),
    '',
    `Against the heavy scan (${run.vsHeavy.n} triaged URLs): keywords agreed ${run.vsHeavy.kwRight}, policy B agreed ${run.vsHeavy.bRight}. ` +
      `Policy B dropped ${run.vsHeavy.droppedHeavyAgreed + run.vsHeavy.droppedHeavyDisagreed} that the keywords queued: the heavy scan also discarded ${run.vsHeavy.droppedHeavyAgreed}, used ${run.vsHeavy.droppedHeavyDisagreed}.`,
  ];
  if (run.rescued.length) {
    lines.push('', 'Rescued (keywords discarded, policy B would queue) — for a human to check:', '');
    for (const r of run.rescued) lines.push(`- ${r.tracker}: ${r.title.replace(/[|\n]/g, ' ')}`);
  }
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');

  if (attempts > 0 && failures / attempts > 0.2) {
    console.log(`::error::decider-shadow: ${failures} of ${attempts} model calls failed`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
