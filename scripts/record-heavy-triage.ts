/**
 * record-heavy-triage.ts — writes the heavy scan's triage decisions to the
 * audit trail (review item P-09).
 *
 * Usage: npx tsx scripts/record-heavy-triage.ts <candidates.json> <action-plan.json> [heavy-triage.json]
 *
 * The heavy scan (hourly-scan.yml) hands up to 80 candidates to an AI triage
 * step, which writes an action plan: updates per tracker and new trackers,
 * each citing source URLs. None of that reached the triage log: in 30 days
 * all 6,901 entries were `scanType: light`, the one `new_tracker` decision
 * included. The only record was public/_hourly/discarded/, which marked a
 * candidate "discarded" when its *tracker* got no update (not the candidate
 * itself) and was never committed.
 *
 * One entry per candidate, by URL:
 *   - cited by a kept update        -> 'update'      (tracker = the plan's)
 *   - cited by a kept new tracker   -> 'new_tracker'
 *   - cited by an entry parse-triage-plan drops -> 'discard', with the reason
 *   - cited by nothing              -> 'discard'
 * A plan event whose sources match no candidate still gets an entry, built
 * from the plan (the reason says so), so no update is missing from the log.
 *
 * The model's own reason and confidence per candidate (`decisions[]`, which
 * the triage prompt has asked for since AI-03) are recorded too (2026-12-20,
 * round-3 audit agents #5: all 4,508 heavy discards read "not cited by any
 * update or new tracker in the plan" with confidence 0, and all 443 updates
 * carried the 0.6 floor, because nothing read `decisions`). The decision
 * itself still comes from what the plan cites: a `decisions[]` entry can
 * explain it, never change it.
 *
 * Written to public/_hourly/heavy-triage.json, never to triage-log.json: see
 * src/lib/triage-log.ts for why the main log keeps a single writer. The light
 * scan folds these entries into triage-log.json on its next run.
 *
 * No plan file (the AI step failed): nothing is recorded, and a warning says
 * how many candidates went untriaged -- logging them as discards would claim
 * a decision nobody made.
 */
import { existsSync, readFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Candidate, TriageLogEntry } from './hourly-types.js';
import { PATHS } from './hourly-types.js';
import { parseTriagePlan, isValidTrackerSlug } from './lib/triage-plan.js';
import { isFrozen } from './lib/freezer.js';
import { recordHeavyDecisions, heavyTriagePath } from '../src/lib/triage-log.js';

type Obj = Record<string, unknown>;

const asArray = (v: unknown): Obj[] =>
  Array.isArray(v) ? v.filter((x): x is Obj => !!x && typeof x === 'object') : [];

const asSources = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.length > 0) : [];

/** The plan carries no per-item confidence; the prompt's floors are what we know. */
export const CONFIDENCE_FLOOR = { update: 0.6, new_tracker: 0.8 } as const;

/** A numeric confidence the plan did supply, if any, else the prompt's floor. */
function confidenceOf(v: unknown, floor: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : floor;
}

/** URL key for matching plan sources to candidates: no fragment, no trailing slash. */
export function urlKey(url: string): string {
  return url.trim().replace(/#.*$/, '').replace(/\/+$/, '');
}

const clip = (s: unknown, n: number): string => (typeof s === 'string' ? s : '').replace(/\s+/g, ' ').trim().slice(0, n);

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

interface Decision {
  decision: TriageLogEntry['decision'];
  tracker: string | null;
  reason: string;
  confidence: number;
  summary: string;
  timestamp: string;
}

export interface BuildInput {
  candidates: Candidate[];
  plan: unknown;
  trackerExists: (slug: string) => boolean;
  trackerStatus?: (slug: string) => string | undefined;
  trackerFrozen?: (slug: string) => boolean;
  now: Date;
  model: string | null;
}

/**
 * Pure: the triage-log entries for one heavy run. Rank when a URL is cited
 * twice: a kept new tracker, then a kept update, then a dropped entry; other
 * citations of the same URL are named in the reason.
 */
/** The model's word on one candidate, from the plan's `decisions[]`. */
export interface ModelDecision {
  decision: string;
  tracker: string | null;
  reason: string;
  confidence: number | null;
}

/** `decisions[]` by URL key. Entries without a URL, or with nothing to say, are skipped. */
export function modelDecisions(plan: unknown): Map<string, ModelDecision> {
  const out = new Map<string, ModelDecision>();
  const p = (plan && typeof plan === 'object' ? plan : {}) as Obj;
  for (const d of asArray(p.decisions)) {
    if (typeof d.url !== 'string' || !d.url.trim()) continue;
    const reason = clip(d.reason, 200);
    const decision = typeof d.decision === 'string' ? clip(d.decision, 20) : '';
    const confidence = typeof d.confidence === 'number' && Number.isFinite(d.confidence) && d.confidence >= 0 && d.confidence <= 1 ? d.confidence : null;
    if (!reason && !decision && confidence === null) continue;
    const key = urlKey(d.url);
    if (!out.has(key)) out.set(key, { decision, tracker: isValidTrackerSlug(d.tracker) ? (d.tracker as string) : null, reason, confidence });
  }
  return out;
}

export function buildHeavyTriageEntries(input: BuildInput): TriageLogEntry[] {
  const { candidates, trackerExists, trackerStatus, trackerFrozen, now, model } = input;
  const plan = (input.plan && typeof input.plan === 'object' ? input.plan : {}) as Obj;
  const said = modelDecisions(plan);
  const ts = now.toISOString();
  const rank = { new_tracker: 3, update: 2, discard: 1, defer: 0 } as const;

  const byUrl = new Map<string, Decision & { url: string; also: string[] }>();
  const cite = (url: string, d: Decision) => {
    const key = urlKey(url);
    const prev = byUrl.get(key);
    if (!prev) {
      byUrl.set(key, { ...d, url, also: [] });
      return;
    }
    const label = `${d.decision}${d.tracker ? ` ${d.tracker}` : ''}`;
    if (rank[d.decision] > rank[prev.decision]) {
      const prevLabel = `${prev.decision}${prev.tracker ? ` ${prev.tracker}` : ''}`;
      byUrl.set(key, { ...d, url, also: [...prev.also, prevLabel] });
    } else {
      prev.also.push(label);
    }
  };

  for (const u of asArray(plan.updates)) {
    const parsed = parseTriagePlan({ updates: [u] }, trackerExists, trackerStatus, trackerFrozen);
    const kept = parsed.entries.length > 0;
    const slug = isValidTrackerSlug(u.tracker) ? u.tracker : null;
    const dropReason = parsed.dropped[0]?.reason;
    for (const ev of asArray(u.events)) {
      const summary = clip(ev.summary, 200);
      const d: Decision = kept
        ? {
            decision: 'update', tracker: slug,
            reason: `heavy triage: update for ${slug} — ${summary || '(no summary)'}`,
            confidence: confidenceOf(ev.confidence ?? u.confidence, CONFIDENCE_FLOOR.update),
            summary, timestamp: clip(ev.timestamp, 40),
          }
        : {
            decision: 'discard', tracker: slug,
            reason: `heavy triage proposed an update for ${slug ?? 'an invalid slug'}, dropped by parse-triage-plan (${dropReason})`,
            confidence: 0, summary, timestamp: clip(ev.timestamp, 40),
          };
      const sources = asSources(ev.sources);
      if (sources.length === 0) cite(`plan:update:${slug ?? 'invalid'}:${byUrl.size}`, d);
      for (const s of sources) cite(s, d);
    }
  }

  const created = new Set<string>();
  for (const nt of asArray(plan.newTrackers)) {
    const slug = isValidTrackerSlug(nt.suggestedSlug) ? nt.suggestedSlug : null;
    const parsed = parseTriagePlan({ newTrackers: [nt] }, trackerExists, trackerStatus, trackerFrozen);
    let dropReason = parsed.dropped[0]?.reason;
    if (!dropReason && slug && created.has(slug)) dropReason = 'duplicate';
    if (!dropReason && slug) created.add(slug);
    const ev = (nt.triggerEvent && typeof nt.triggerEvent === 'object' ? nt.triggerEvent : {}) as Obj;
    const summary = clip(ev.summary, 200);
    const name = clip(nt.suggestedName, 80);
    const d: Decision = !dropReason
      ? {
          decision: 'new_tracker', tracker: slug,
          reason: `heavy triage: new tracker ${slug}${name ? ` (${name})` : ''} — ${summary || '(no summary)'}`,
          confidence: confidenceOf(ev.confidence ?? nt.confidence, CONFIDENCE_FLOOR.new_tracker),
          summary, timestamp: clip(ev.timestamp, 40),
        }
      : {
          decision: 'discard', tracker: slug,
          reason: `heavy triage proposed new tracker ${slug ?? 'with an invalid slug'}, dropped by parse-triage-plan (${dropReason})`,
          confidence: 0, summary, timestamp: clip(ev.timestamp, 40),
        };
    const sources = asSources(ev.sources);
    if (sources.length === 0) cite(`plan:new_tracker:${slug ?? 'invalid'}:${byUrl.size}`, d);
    for (const s of sources) cite(s, d);
  }

  const entries: TriageLogEntry[] = [];
  const reasonOf = (d: { reason: string; also: string[] }) =>
    d.also.length ? `${d.reason} (also cited by: ${[...new Set(d.also)].join(', ')})` : d.reason;
  const used = new Set<string>();

  for (const c of candidates) {
    const key = urlKey(c.url);
    if (used.has(key)) continue;
    used.add(key);
    const d = byUrl.get(key);
    const m = said.get(key);
    if (!d) {
      // Not cited: a discard. The model's reason says why; a decision it
      // named but the plan did not carry out is said too.
      const why = m?.reason ? ` — ${m.reason}` : '';
      const unacted = m && m.decision && m.decision !== 'discard' ? ` (decisions[] said ${m.decision}${m.tracker ? ` ${m.tracker}` : ''}, but no plan entry cites this URL)` : '';
      entries.push({
        timestamp: ts, candidate: c, decision: 'discard',
        reason: m ? `heavy triage: discard${why}${unacted}` : 'heavy triage: not cited by any update or new tracker in the plan',
        confidence: m?.confidence ?? 0, model, scanType: 'heavy',
      });
      continue;
    }
    const withModel = m?.reason && d.decision !== 'discard' ? { ...d, reason: `${d.reason} [model: ${m.reason}]` } : d;
    entries.push({
      timestamp: ts,
      candidate: { ...c, matchedTracker: d.tracker ?? c.matchedTracker },
      decision: d.decision, reason: reasonOf(withModel),
      confidence: d.decision !== 'discard' && m?.confidence !== null && m?.confidence !== undefined ? m.confidence : d.confidence,
      model, scanType: 'heavy',
    });
  }

  // Plan items no candidate URL matched: the update still happens, so it is
  // still logged, built from the plan. feedOrigin is unknown here; 'rss' is
  // the field's only neutral value, and the reason says where it came from.
  for (const [key, d] of byUrl) {
    if (used.has(key)) continue;
    used.add(key);
    const isPlanOnly = d.url.startsWith('plan:');
    const parsedTs = Date.parse(d.timestamp);
    entries.push({
      timestamp: ts,
      candidate: {
        title: d.summary || '(no summary)',
        url: isPlanOnly ? '' : d.url,
        source: isPlanOnly ? '' : hostOf(d.url),
        timestamp: Number.isFinite(parsedTs) && parsedTs <= now.getTime() ? new Date(parsedTs).toISOString() : ts,
        matchedTracker: d.tracker,
        feedOrigin: 'rss',
      },
      decision: d.decision,
      reason: `${reasonOf(d)} [${isPlanOnly ? 'the plan cites no source' : 'source not among the candidates'}; entry built from the plan]`,
      confidence: d.confidence, model, scanType: 'heavy',
    });
  }

  return entries;
}

/** Counts by decision, for the run log. */
export function tally(entries: TriageLogEntry[]): Record<TriageLogEntry['decision'], number> {
  const t = { update: 0, new_tracker: 0, defer: 0, discard: 0 };
  for (const e of entries) t[e.decision]++;
  return t;
}

function main(): void {
  const [candidatesPath, planPath, outArg] = process.argv.slice(2);
  if (!candidatesPath || !planPath) {
    console.error('usage: record-heavy-triage.ts <candidates.json> <action-plan.json> [heavy-triage.json]');
    process.exit(2);
  }
  const out = outArg ?? heavyTriagePath(PATHS.triageLog);
  const setOutput = (k: string, v: string | number) => {
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
  };

  const candidates = JSON.parse(readFileSync(candidatesPath, 'utf8')) as Candidate[];
  if (!existsSync(planPath)) {
    console.log(`::warning::record-heavy-triage: no action plan at ${planPath} — ${candidates.length} candidate(s) were not triaged; nothing recorded`);
    setOutput('recorded', 0);
    return;
  }
  let plan: unknown;
  try {
    plan = JSON.parse(readFileSync(planPath, 'utf8'));
  } catch (err) {
    console.log(`::warning::record-heavy-triage: action plan is not valid JSON (${(err as Error).message}) — ${candidates.length} candidate(s) not triaged; nothing recorded`);
    setOutput('recorded', 0);
    return;
  }

  const configPath = (slug: string) => join('trackers', slug, 'tracker.json');
  const entries = buildHeavyTriageEntries({
    candidates,
    plan,
    trackerExists: (slug) => existsSync(configPath(slug)),
    trackerStatus: (slug) => {
      try {
        const status = JSON.parse(readFileSync(configPath(slug), 'utf8')).status;
        return typeof status === 'string' ? status : undefined;
      } catch {
        return undefined;
      }
    },
    trackerFrozen: (slug) => {
      try {
        return isFrozen(JSON.parse(readFileSync(configPath(slug), 'utf8')));
      } catch {
        return false;
      }
    },
    now: new Date(),
    // The model the triage step ran on, when the workflow names one.
    model: process.env.TRIAGE_MODEL || 'claude-code-action default',
  });
  const added = recordHeavyDecisions(entries, out);
  const t = tally(entries);
  const claimed = (plan as Obj).discardedCount;
  console.log(
    `[record-heavy-triage] ${candidates.length} candidate(s) -> ${entries.length} entries ` +
      `(update=${t.update} new_tracker=${t.new_tracker} discard=${t.discard}); ${added} new in ${out}` +
      (typeof claimed === 'number' ? `; the plan's own discardedCount was ${claimed}` : ''),
  );
  setOutput('recorded', added);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
