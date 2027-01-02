/**
 * The heavy scan's decision-model prefilter (docs/proposals/decision-models.md,
 * phase 2). Runs in hourly-scan.yml's scan job, after the poll and before the
 * Claude triage:
 *
 *   DECIDER_URL=http://127.0.0.1:8011 npx tsx scripts/decider/prefilter.ts /tmp/hourly-candidates.json
 *
 * Re-routes the candidates about to go to the Claude triage with policy B
 * (scripts/lib/decider-shadow.ts) and, only while the gate in
 * src/lib/decider-gate.ts is open, removes the ones policy B discards from the
 * candidates file and records each in heavy-triage.json as a `discard` with
 * the reason PREFILTER_REASON. Which candidates are eligible:
 * scripts/decider/prefilter-plan.ts.
 *
 * Fail-open by construction: with the gate closed, the model unavailable, any
 * call failed, the time budget spent, or any error at all, the candidates file
 * is left exactly as it was and the step exits 0 with a warning. The heavy
 * scan never stops because of the decision model.
 *
 * Env: DECIDER_URL, DECIDER_MODEL, DECIDER_REVISION (from the decider-serve
 * action), DECIDER_SERVE_OUTCOME (that step's outcome), DECIDER_SLOW ('true' when
 * it found the runner too slow: nobody is asked), DECIDER_PREFILTER_BUDGET_S
 * (default 360: the most this step may spend asking once the model is up).
 * Outputs (GITHUB_OUTPUT): mode, remaining, dropped, would_drop, recorded.
 */
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildKeywordIndices, HIGH_THRESHOLD, routeCandidate } from '../../src/lib/keyword-match.js';
import { describeGate, evaluateGate, type GateResult } from '../../src/lib/decider-gate.js';
import { heavyTriagePath, readTriageLog, recordHeavyDecisions } from '../../src/lib/triage-log.js';
import { loadAllTrackers } from '../lib/load-trackers-node.js';
import { loadPending, PATHS, type Candidate, type TriageLogEntry } from '../hourly-types.js';
import {
  buildRequest,
  keywordInputs,
  parseAnswer,
  shortlistFor,
  trackerDescriptions,
  type TrackerConfigLike,
} from '../lib/decider-shadow.js';
import { askDecider, type AskOptions } from './client.js';
import {
  dropConfidence,
  eligible,
  lightAlertedUrls,
  MIN_CANDIDATES,
  planPrefilter,
  PREFILTER_REASON,
  type PrefilterMode,
  type PrefilterPlan,
  type PrefilterRow,
} from './prefilter-plan.js';

const SHORTLIST = 8;

export interface PrefilterOptions {
  candidatesPath: string;
  env?: Record<string, string | undefined>;
  /** Written by decider-shadow.yml only; read here for the gate. */
  shadowFile?: string;
  heavyTriageFile?: string;
  pendingFile?: string;
  triageLogFile?: string;
  trackers?: TrackerConfigLike[];
  ask?: Pick<AskOptions, 'fetchImpl' | 'sleep'>;
  log?: (line: string) => void;
}

export interface PrefilterResult {
  mode: PrefilterMode | 'skipped';
  remaining: number;
  dropped: number;
  wouldDrop: number;
  recorded: number;
  /** Markdown for the step summary. */
  summary: string[];
}

function readGate(path: string, model: string, revision: string): GateResult {
  try {
    const file = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
    return evaluateGate(file, { model: model || undefined, revision: revision || undefined });
  } catch {
    return evaluateGate(null); // closed: "no shadow data"
  }
}

/** The variables this script reads, spelled out so scripts/list-env-vars.ts finds them. */
function processEnv(): Record<string, string | undefined> {
  return {
    DECIDER_URL: process.env.DECIDER_URL,
    DECIDER_MODEL: process.env.DECIDER_MODEL,
    DECIDER_REVISION: process.env.DECIDER_REVISION,
    DECIDER_SERVE_OUTCOME: process.env.DECIDER_SERVE_OUTCOME,
    DECIDER_SLOW: process.env.DECIDER_SLOW,
    DECIDER_PREFILTER_BUDGET_S: process.env.DECIDER_PREFILTER_BUDGET_S,
  };
}

const cell = (s: string) => s.replace(/[|\n\r]/g, ' ').slice(0, 140);

export async function runPrefilter(opts: PrefilterOptions): Promise<PrefilterResult> {
  const env = opts.env ?? processEnv();
  const log = opts.log ?? ((l: string) => console.log(l));
  const shadowFile = opts.shadowFile ?? join(dirname(PATHS.triageLog), '..', '_metrics', 'decider-shadow.json');
  const candidates = JSON.parse(readFileSync(opts.candidatesPath, 'utf8')) as Candidate[];
  if (!Array.isArray(candidates)) throw new Error(`${opts.candidatesPath} is not an array`);
  const total = candidates.length;
  if (total < MIN_CANDIDATES) {
    log(`[prefilter] ${total} candidate(s), fewer than ${MIN_CANDIDATES}: nothing to do`);
    return { mode: 'skipped', remaining: total, dropped: 0, wouldDrop: 0, recorded: 0, summary: [] };
  }

  const url = env.DECIDER_URL ?? '';
  const model = env.DECIDER_MODEL ?? '';
  const revision = env.DECIDER_REVISION ?? '';
  const outcome = env.DECIDER_SERVE_OUTCOME;
  const budgetMs = Number(env.DECIDER_PREFILTER_BUDGET_S || '360') * 1000;
  const gate = readGate(shadowFile, model, revision);
  log(`[prefilter] ${describeGate(gate)}`);

  const fallback = (why: string): PrefilterResult => {
    log(`::warning::decision-model prefilter: ${why} — all ${total} candidate(s) go to the triage unchanged`);
    return {
      mode: 'fallback', remaining: total, dropped: 0, wouldDrop: 0, recorded: 0,
      summary: ['## Decision-model prefilter', '', `Fallback: ${why}. All ${total} candidates go to the Claude triage. ${describeGate(gate)}.`],
    };
  };
  if ((outcome && outcome !== 'success') || !url || env.DECIDER_SLOW === 'true') {
    // Green but no use: cpu-fit.sh stood down on a CPU without bf16 (no URL), or
    // the server is up and its speed probe was slow. Asking it would only spend
    // the budget on timeouts.
    const why = outcome === 'success' ? "this runner's CPU cannot serve it in time" : `serve step: ${outcome || 'no URL'}`;
    return fallback(`the model server is not available (${why})`);
  }

  const trackers = (opts.trackers ?? loadAllTrackers()).filter((t) => t.status === 'active');
  const indices = buildKeywordIndices(keywordInputs(trackers));
  const desc = trackerDescriptions(trackers);
  const alerted = lightAlertedUrls(
    loadPending(opts.pendingFile ?? PATHS.pendingCandidates).entries,
    readTriageLog(opts.triageLogFile ?? PATHS.triageLog).entries,
    HIGH_THRESHOLD,
  );

  const started = Date.now();
  const rows: PrefilterRow[] = [];
  let failures = 0;
  let asked = 0;
  let failure = '';
  for (const c of candidates) {
    const r = routeCandidate(c, indices);
    const row: PrefilterRow = {
      candidate: c,
      kw: { decision: r.decision, tracker: r.tracker },
      lightAlerted: alerted.has(c.url),
      shortlist: shortlistFor(c, indices, SHORTLIST),
      model: null,
    };
    rows.push(row);
    // Only a candidate that could be dropped is worth a model call; after the
    // first failure nobody else is asked (the plan falls back anyway).
    if (failures > 0 || !eligible(row)) continue;
    if (Date.now() - started > budgetMs) {
      failures++;
      failure = `time budget of ${budgetMs / 1000} s spent after ${asked} call(s)`;
      continue;
    }
    try {
      const res = await askDecider(url, buildRequest(c, row.shortlist, desc), {
        ...opts.ask,
        onRetry: (n, err, wait) => log(`[prefilter] attempt ${n} failed (${(err as Error).message}); retrying in ${wait / 1000} s`),
      });
      row.model = parseAnswer(res.json);
      asked++;
    } catch (err) {
      failures++;
      failure = `a model call failed (${(err as Error).message}) for ${c.url}`;
    }
  }
  const elapsed = Math.round((Date.now() - started) / 1000);
  const plan = planPrefilter(rows, { gateOpen: gate.open, failures });
  if (plan.mode === 'fallback') return fallback(failure);

  let recorded = 0;
  if (plan.mode === 'enforce' && plan.drop.length > 0) {
    recorded = applyDrops(opts.candidatesPath, opts.heavyTriageFile ?? heavyTriagePath(PATHS.triageLog), plan, model, revision);
  }

  const lines = [
    '## Decision-model prefilter',
    '',
    `${describeGate(gate)}.`,
    '',
    `${total} candidates; ${rows.filter(eligible).length} keyword-queued and not alerted, ${asked} asked in ${elapsed} s. ` +
      (plan.mode === 'enforce'
        ? `**Dropped ${plan.drop.length}** (recorded in heavy-triage.json as discards); ${plan.keep.length} go to the Claude triage.`
        : `Shadow only: policy B would drop ${plan.wouldDrop.length}; all ${plan.keep.length} go to the Claude triage.`),
  ];
  if (plan.wouldDrop.length) {
    lines.push('', `| ${plan.mode === 'enforce' ? 'dropped' : 'would drop'} | keywords | why |`, '|---|---|---|');
    for (const { row, verdict } of plan.wouldDrop.slice(0, 30)) {
      lines.push(`| ${cell(row.candidate.title)} | ${row.kw.tracker} | ${verdict.why} |`);
    }
    if (plan.wouldDrop.length > 30) lines.push('', `…and ${plan.wouldDrop.length - 30} more.`);
  }
  return {
    mode: plan.mode,
    remaining: plan.keep.length,
    dropped: plan.drop.length,
    wouldDrop: plan.wouldDrop.length,
    recorded,
    summary: lines,
  };
}

/**
 * Records the drops, then replaces the candidates file. The new file is
 * written beside the old one first and renamed last, so a failure anywhere
 * leaves the original in place (and the triage sees every candidate).
 */
function applyDrops(candidatesPath: string, heavyTriageFile: string, plan: PrefilterPlan, model: string, revision: string): number {
  const tmp = `${candidatesPath}.prefilter`;
  writeFileSync(tmp, JSON.stringify(plan.keep, null, 2), 'utf8');
  try {
    const now = new Date().toISOString();
    const by = `strands-decider ${model}${revision ? `@${revision.slice(0, 12)}` : ''}`;
    const entries: TriageLogEntry[] = plan.drop.map(({ row }) => ({
      timestamp: now,
      candidate: row.candidate,
      decision: 'discard',
      reason: PREFILTER_REASON,
      confidence: dropConfidence(row.model),
      model: by,
      scanType: 'heavy',
    }));
    const recorded = recordHeavyDecisions(entries, heavyTriageFile);
    renameSync(tmp, candidatesPath);
    return recorded;
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

function setOutputs(r: Pick<PrefilterResult, 'mode' | 'remaining' | 'dropped' | 'wouldDrop' | 'recorded'>): void {
  if (!process.env.GITHUB_OUTPUT) return;
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `mode=${r.mode}\nremaining=${r.remaining}\ndropped=${r.dropped}\nwould_drop=${r.wouldDrop}\nrecorded=${r.recorded}\n`,
  );
}

/**
 * `--gate`: the gate's verdict from the shadow numbers alone, before anything
 * is served. Model and revision are not compared here (nothing is served yet);
 * that only adds reasons to close, so "closed" now means closed after serving
 * too, and an "open" is checked again by the prefilter against what it serves.
 * Closed, the heavy scan neither downloads nor serves the model: with the gate
 * closed the prefilter drops nothing, and the shadow numbers come from
 * decider-shadow.yml, which serves its own copy. Any error reads as closed
 * (the triage then gets every candidate, as with every other failure here).
 */
export function gateVerdict(shadowFile = join(dirname(PATHS.triageLog), '..', '_metrics', 'decider-shadow.json')): GateResult {
  return readGate(shadowFile, '', '');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1] && process.argv[2] === '--gate') {
  let gate: GateResult;
  try {
    gate = gateVerdict(process.argv[3] || undefined);
  } catch {
    gate = evaluateGate(null);
  }
  const line = `Decision-model gate: ${describeGate(gate)}.` +
    (gate.open ? ' Serving the model for the prefilter.' : ' The model is not served this run; decider-shadow.yml keeps measuring.');
  console.log(line);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `open=${gate.open}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Decision-model prefilter\n\n${line}\n`);
} else if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runPrefilter({ candidatesPath: process.argv[2] ?? '/tmp/hourly-candidates.json' })
    .then((r) => {
      setOutputs(r);
      if (r.summary.length) {
        console.log(r.summary.join('\n'));
        if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, r.summary.join('\n') + '\n');
      }
    })
    .catch((err) => {
      // Never fail the heavy scan: the candidates file is untouched on any
      // error before the final rename, so the triage sees every candidate.
      // `remaining` stays unset, which keeps the AI triage step on — only
      // because hourly-scan.yml compares format('{0}', remaining) != '0': a
      // bare `remaining != '0'` is false for null in GitHub expressions.
      console.log(`::warning::decision-model prefilter failed (${(err as Error)?.message ?? err}); the triage gets every candidate`);
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'mode=fallback\n');
      process.exit(0);
    });
}
