/**
 * Which heavy-scan candidates the decision-model prefilter may drop before the
 * Claude triage, and what happens when it may not. Pure; the I/O is in
 * scripts/decider/prefilter.ts. Proposal: docs/proposals/decision-models.md
 * (phase 2).
 *
 * A candidate is dropped only when every one of these holds:
 *   - the keywords route it to the queue. A keyword alert is never touched
 *     (policy B), and a keyword discard is left alone because the shadow run
 *     measures only keyword-queued candidates against the heavy scan — the
 *     gate's evidence says nothing about the others;
 *   - the light scan did not alert it (its pending score reached the alert
 *     threshold, or the triage log has a light `update` for the URL);
 *   - the model answered for it, and policy B turns that answer into discard;
 *   - the model did not call it breaking news with no tracker in the
 *     shortlist: that is the story the Claude triage may turn into a new
 *     tracker, and only the triage can.
 * Nothing is dropped unless the gate is open (src/lib/decider-gate.ts), and
 * nothing at all when any model call failed: the heavy scan then triages
 * everything, as it did before the prefilter existed.
 */
import type { Candidate } from '../hourly-types.js';
import { policyB, type Decision, type ModelAnswer } from '../lib/decider-shadow.js';

/** The reason every dropped candidate carries in heavy-triage.json. */
export const PREFILTER_REASON = 'decision-model prefilter (gate open)';

/** Fewer candidates than this and the workflow does not start the model at all. */
export const MIN_CANDIDATES = 3;

/** An entry of public/_hourly/pending-candidates.json. */
export interface PendingLike {
  candidate?: { url?: string };
  score?: number;
}
export interface TriageLike {
  candidate?: { url?: string };
  decision?: string;
  scanType?: string;
}

/**
 * URLs the light scan sent down its alert path: pending score ≥ threshold, or
 * a light `update` in the triage log. The threshold is the caller's
 * HIGH_THRESHOLD (src/lib/keyword-match.ts).
 */
export function lightAlertedUrls(pending: PendingLike[], triage: TriageLike[], highThreshold: number): Set<string> {
  const out = new Set<string>();
  for (const p of pending) if (p.candidate?.url && typeof p.score === 'number' && p.score >= highThreshold) out.add(p.candidate.url);
  for (const e of triage) if (e.scanType === 'light' && e.decision === 'update' && e.candidate?.url) out.add(e.candidate.url);
  return out;
}

export interface PrefilterRow {
  candidate: Candidate;
  /** The light scan's keyword route for this candidate. */
  kw: Decision;
  lightAlerted: boolean;
  shortlist: string[];
  /** null when the model was not asked. */
  model: ModelAnswer | null;
}

/** Whether a row needs a model answer at all: only a candidate that could be dropped does. */
export function eligible(row: Pick<PrefilterRow, 'kw' | 'lightAlerted' | 'shortlist'>): boolean {
  return row.kw.decision === 'queue' && !row.lightAlerted && row.shortlist.length > 0;
}

export interface Verdict {
  drop: boolean;
  b: Decision;
  why: string;
}

export function verdict(row: PrefilterRow): Verdict {
  if (row.kw.decision === 'alert') return { drop: false, b: row.kw, why: 'keyword alert' };
  if (row.lightAlerted) return { drop: false, b: row.kw, why: 'the light scan alerted it' };
  if (row.kw.decision !== 'queue') return { drop: false, b: row.kw, why: 'keyword discard (no shadow evidence)' };
  if (!row.model) return { drop: false, b: row.kw, why: 'model not asked' };
  // Breaking news that no shortlisted tracker covers is what the Claude
  // triage turns into a new tracker; policy B would discard it ("none"), so
  // the prefilter keeps it. Seen in the first smoke run: a deadly earthquake
  // in China that the keywords had matched to china-tech-revolution.
  if (row.model.route === 'alert' && !row.model.tracker) {
    return { drop: false, b: row.kw, why: 'model: breaking, no tracker in the shortlist (possible new tracker)' };
  }
  const b = policyB(row.kw, row.model);
  return b.decision === 'discard'
    ? { drop: true, b, why: row.model.route === 'discard' ? 'model: discard' : 'model: no tracker in the shortlist' }
    : { drop: false, b, why: `model: ${b.decision} ${b.tracker}` };
}

export type PrefilterMode = 'enforce' | 'shadow' | 'fallback';

export interface PrefilterPlan {
  mode: PrefilterMode;
  /** What goes to the Claude triage, in the original order. */
  keep: Candidate[];
  /** What is dropped (enforce only). */
  drop: { row: PrefilterRow; verdict: Verdict }[];
  /** What policy B would drop (every mode but fallback): the shadow log. */
  wouldDrop: { row: PrefilterRow; verdict: Verdict }[];
}

/**
 * `failures` > 0 means some model call failed (or the run ran out of time):
 * fall back to sending everything. Gate closed: log what would be dropped and
 * send everything. Gate open: drop it.
 */
export function planPrefilter(rows: PrefilterRow[], opts: { gateOpen: boolean; failures: number }): PrefilterPlan {
  const all = rows.map((r) => r.candidate);
  if (opts.failures > 0) return { mode: 'fallback', keep: all, drop: [], wouldDrop: [] };
  const judged = rows.map((row) => ({ row, verdict: verdict(row) }));
  const wouldDrop = judged.filter((j) => j.verdict.drop);
  if (!opts.gateOpen) return { mode: 'shadow', keep: all, drop: [], wouldDrop };
  return { mode: 'enforce', keep: judged.filter((j) => !j.verdict.drop).map((j) => j.row.candidate), drop: wouldDrop, wouldDrop };
}

/** Confidence for the audit entry: the model's probability for what made it a discard. */
export function dropConfidence(model: ModelAnswer | null): number {
  if (!model) return 0;
  const p = model.route === 'discard' ? model.routeProbs?.discard : model.trackerConfidence;
  return typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 1 ? p : 0;
}
