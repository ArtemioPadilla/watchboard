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
import { buildKeywordIndices, scoreCandidateDetailed } from '../src/lib/keyword-match.js';
import { loadAllTrackers } from './lib/load-trackers-node.js';
import {
  buildRequest,
  heavyVerdicts,
  lightCandidatesInWindow,
  lightRoute,
  mergeDay,
  parseAnswer,
  policyB,
  shadowWindow,
  summarize,
  type ShadowFile,
  type ShadowRow,
  type TrackerDescription,
  type TriageEntry,
} from './lib/decider-shadow.js';

const TRIAGE = 'public/_hourly/triage-log.json';
const OUT_FILE = 'public/_metrics/decider-shadow.json';
const SHORTLIST = 8;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function ask(url: string, body: unknown): Promise<{ json: any; ms: number }> {
  const t = Date.now();
  const res = await fetch(`${url.replace(/\/$/, '')}/v1/systemone`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { json: await res.json(), ms: Date.now() - t };
}

async function main() {
  const url = process.env.DECIDER_URL ?? 'http://localhost:8011';
  const model = process.env.DECIDER_MODEL ?? 'StrandsAgents/strands-decider-E2B-gemma4-v2-2611';
  const revision = process.env.DECIDER_REVISION ?? '';
  const max = Number(process.env.DECIDER_MAX_CANDIDATES || '150');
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
  let cands = lightCandidatesInWindow(entries, from, to).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const truncated = cands.length > max;
  if (truncated) cands = cands.slice(0, max);
  const windowEnd = truncated ? cands[cands.length - 1].timestamp : to.toISOString();
  console.log(`[decider-shadow] window ${from.toISOString()} → ${to.toISOString()}: ${cands.length} candidates${truncated ? ` (capped at ${max})` : ''}`);

  // The same corpus the light scan builds its indices from.
  const trackers = (loadAllTrackers() as any[]).filter((t) => t.status === 'active');
  const indices = buildKeywordIndices(
    trackers.map((t) => ({ slug: t.slug, keywords: [...(Array.isArray(t.tags) ? t.tags : []), ...(t.name ? [t.name] : [])], searchContext: t.ai?.searchContext })),
  );
  const desc = new Map<string, TrackerDescription>(
    trackers.map((t) => [t.slug, { slug: t.slug, name: t.name, tags: Array.isArray(t.tags) ? t.tags : [], searchContext: t.ai?.searchContext }]),
  );
  const heavy = heavyVerdicts(entries);

  const rows: ShadowRow[] = [];
  let failures = 0;
  for (const e of cands) {
    const c = e.candidate;
    const cand = { title: c.title, url: c.url ?? '', source: c.source ?? '', timestamp: c.timestamp ?? '', matchedTracker: null, feedOrigin: 'rss', sourceTier: c.sourceTier } as any;
    const shortlist = [...indices]
      .map(([slug, idx]) => ({ slug, s: scoreCandidateDetailed(cand, idx, indices).score }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, SHORTLIST)
      .map((x) => x.slug);
    const kw = { decision: lightRoute(e.decision), tracker: c.matchedTracker ?? '' };
    let answer = null;
    let ms: number | null = null;
    if (shortlist.length) {
      try {
        const r = await ask(url, buildRequest(c, shortlist, desc));
        answer = parseAnswer(r.json);
        ms = r.ms;
      } catch (err) {
        failures++;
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
    `## Decider shadow run — ${cands.length} candidates`,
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
