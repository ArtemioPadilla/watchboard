/**
 * Shadow mode for a local decision model (Strands Decider) next to the light
 * scan's keyword routing. Pure helpers; scripts/decider-shadow.ts does the I/O.
 * Proposal and offline evaluation: docs/proposals/decision-models.md.
 *
 * Nothing here changes what the light scan does. Each run re-routes the
 * light-scan candidates of a past window with "policy B" and records how it
 * differs from what the keywords did, and — where the heavy scan has since
 * triaged the same URL — which of the two agreed with it.
 */

import { scoreCandidateDetailed, type KeywordIndex } from '../../src/lib/keyword-match.js';

export type Route = 'alert' | 'queue' | 'discard';

export interface TriageEntry {
  timestamp: string;
  candidate: {
    title: string;
    url?: string;
    source?: string;
    sourceTier?: number;
    matchedTracker?: string | null;
    timestamp?: string;
  };
  decision: string;
  scanType?: string;
}

export interface TrackerDescription {
  slug: string;
  name?: string;
  tags?: string[];
  searchContext?: string;
}

export interface ModelAnswer {
  route: Route;
  routeProbs?: Record<string, number>;
  /** null when the model chose "none" or was not asked (empty shortlist). */
  tracker: string | null;
  trackerConfidence?: number;
}

export interface Decision {
  decision: Route;
  tracker: string;
}

export interface ShadowRow {
  at: string;
  url: string;
  title: string;
  source: string;
  kw: Decision;
  shortlist: string[];
  model: ModelAnswer | null;
  b: Decision;
  /** What the heavy scan did with the same URL, when it has seen it. */
  heavy: { decision: 'actionable' | 'discard'; tracker: string } | null;
  ms: number | null;
}

/** The light scan logs alert as `update` and queue as `defer`. */
export function lightRoute(decision: string): Route {
  if (decision === 'update') return 'alert';
  if (decision === 'defer') return 'queue';
  return 'discard';
}

/** Light-scan entries logged in (from, to], one per URL (or title when there is none). */
export function lightCandidatesInWindow(entries: TriageEntry[], from: Date, to: Date): TriageEntry[] {
  const seen = new Set<string>();
  const out: TriageEntry[] = [];
  for (const e of entries) {
    if (e.scanType !== 'light') continue;
    const t = Date.parse(e.timestamp);
    if (!(t > from.getTime() && t <= to.getTime())) continue;
    const key = e.candidate.url || e.candidate.title;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

/**
 * The heavy scan's verdict per URL: `update` (or `new_tracker`) is actionable
 * for the tracker it named, anything else is discard. The latest entry wins.
 */
export function heavyVerdicts(entries: TriageEntry[]): Map<string, { decision: 'actionable' | 'discard'; tracker: string }> {
  const out = new Map<string, { decision: 'actionable' | 'discard'; tracker: string }>();
  for (const e of entries) {
    if (e.scanType !== 'heavy' || !e.candidate.url) continue;
    const actionable = e.decision === 'update' || e.decision === 'new_tracker';
    out.set(e.candidate.url, {
      decision: actionable ? 'actionable' : 'discard',
      tracker: actionable ? e.candidate.matchedTracker ?? '' : '',
    });
  }
  return out;
}

/**
 * Policy B: the model decides queue vs discard and the tracker; a keyword
 * alert is never touched, so public alerts stay exactly as they are; the model
 * never creates an alert. With no model answer (empty shortlist, model down)
 * the keyword decision stands.
 */
export function policyB(kw: Decision, model: ModelAnswer | null): Decision {
  if (kw.decision === 'alert') return kw;
  if (!model) return kw;
  if (model.route === 'discard' || !model.tracker) return { decision: 'discard', tracker: '' };
  return { decision: 'queue', tracker: model.tracker };
}

/** The tracker fields the keyword indices and the model's options are built from. */
export interface TrackerConfigLike {
  slug: string;
  name?: string;
  status?: string;
  tags?: unknown;
  ai?: { searchContext?: string };
}

/** The light scan's keyword-index inputs: tags plus name, and the search context. */
export function keywordInputs(trackers: TrackerConfigLike[]): { slug: string; keywords: string[]; searchContext?: string }[] {
  return trackers.map((t) => ({
    slug: t.slug,
    keywords: [...(Array.isArray(t.tags) ? (t.tags as string[]) : []), ...(t.name ? [t.name] : [])],
    searchContext: t.ai?.searchContext,
  }));
}

export function trackerDescriptions(trackers: TrackerConfigLike[]): Map<string, TrackerDescription> {
  return new Map(
    trackers.map((t) => [
      t.slug,
      { slug: t.slug, name: t.name, tags: Array.isArray(t.tags) ? (t.tags as string[]) : [], searchContext: t.ai?.searchContext },
    ]),
  );
}

/** The `size` trackers the keywords score highest for a headline (score > 0), best first. */
export function shortlistFor(
  cand: Parameters<typeof scoreCandidateDetailed>[0],
  indices: Map<string, KeywordIndex>,
  size = 8,
): string[] {
  return [...indices]
    .map(([slug, idx]) => ({ slug, s: scoreCandidateDetailed(cand, idx, indices).score }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, size)
    .map((x) => x.slug);
}

export const ROUTE_CRITERIA: Record<Route, string> = {
  alert:
    'Breaking news: a new hard event such as deaths, strikes or attacks, disasters, arrests, resignations or removals, election results, launches, or a major official decision.',
  queue: 'Relevant but not breaking: a follow-up, statement, analysis, explainer, video, live blog, feature or opinion piece.',
  discard: 'Not news for a world-events tracker: sport, shopping, celebrity, markets or unrelated local crime.',
};

/** One-line description of a tracker for a choice option, as in the offline evaluation. */
export function describeTracker(t: TrackerDescription): string {
  const tags = (t.tags ?? []).join(', ');
  return `${t.name ?? t.slug}. ${tags}. ${t.searchContext ?? ''}`.slice(0, 160);
}

/** The /v1/systemone request body: one route question, and a tracker question when there is a shortlist. */
export function buildRequest(
  c: TriageEntry['candidate'],
  shortlist: string[],
  trackers: Map<string, TrackerDescription>,
): { state: Record<string, unknown>; questions: Record<string, unknown> } {
  const questions: Record<string, unknown> = {
    route: { type: 'choice', instructions: 'How should a news-monitoring scan route this headline?', criteria: ROUTE_CRITERIA },
  };
  const options = shortlist.filter((s) => trackers.has(s));
  if (options.length) {
    const criteria: Record<string, string> = {};
    for (const s of options) criteria[s] = describeTracker(trackers.get(s)!);
    criteria.none = 'No tracker in this list covers this story.';
    questions.tracker = { type: 'choice', instructions: 'Which news tracker does this headline belong to?', criteria };
  }
  return {
    state: {
      // GDACS titles list dozens of countries; the headline is what matters.
      headline: c.title.slice(0, 300),
      publisher: c.source ?? '',
      'source tier (1 official, 4 unverified)': c.sourceTier ?? 4,
    },
    questions,
  };
}

/** Reads a /v1/systemone response into a ModelAnswer; throws on a malformed one. */
export function parseAnswer(resp: any): ModelAnswer {
  const a = resp?.answers;
  const route = a?.route?.choice;
  if (route !== 'alert' && route !== 'queue' && route !== 'discard') throw new Error(`bad route answer: ${JSON.stringify(a?.route)}`);
  const tr = a?.tracker?.choice;
  return {
    route,
    routeProbs: a.route.probabilities,
    tracker: tr && tr !== 'none' ? tr : null,
    trackerConfidence: a?.tracker?.confidence,
  };
}

export interface DaySummary {
  runs: number;
  candidates: number;
  asked: number;
  /** "kw→b" decision pairs, e.g. "queue→discard". */
  transitions: Record<string, number>;
  /** Rows the heavy scan has triaged (only what the keywords sent it). */
  vsHeavy: { n: number; kwRight: number; bRight: number; droppedHeavyAgreed: number; droppedHeavyDisagreed: number };
  latencyMs: number[];
  /** kw discard → B queue: the rescues no automatic truth covers, for a human to look at. */
  rescued: { title: string; url: string; tracker: string }[];
}

export interface ShadowFile {
  version: 1;
  model: string;
  revision: string;
  lastWindowEnd: string | null;
  days: Record<string, DaySummary & { latencyP50: number | null }>;
}

const actionable = (d: Decision) => d.decision !== 'discard';

/** Whether a decision matches the heavy scan's: same side, and the same tracker when actionable. */
export function agreesWithHeavy(d: Decision, heavy: NonNullable<ShadowRow['heavy']>): boolean {
  if (heavy.decision === 'discard') return !actionable(d);
  return actionable(d) && d.tracker === heavy.tracker;
}

export function summarize(rows: ShadowRow[], maxRescued = 10): DaySummary {
  const s: DaySummary = {
    runs: 1,
    candidates: rows.length,
    asked: rows.filter((r) => r.model).length,
    transitions: {},
    vsHeavy: { n: 0, kwRight: 0, bRight: 0, droppedHeavyAgreed: 0, droppedHeavyDisagreed: 0 },
    latencyMs: rows.flatMap((r) => (r.ms == null ? [] : [r.ms])),
    rescued: [],
  };
  for (const r of rows) {
    const k = `${r.kw.decision}→${r.b.decision}`;
    s.transitions[k] = (s.transitions[k] ?? 0) + 1;
    if (r.heavy) {
      s.vsHeavy.n++;
      if (agreesWithHeavy(r.kw, r.heavy)) s.vsHeavy.kwRight++;
      if (agreesWithHeavy(r.b, r.heavy)) s.vsHeavy.bRight++;
      if (actionable(r.kw) && !actionable(r.b)) {
        if (r.heavy.decision === 'discard') s.vsHeavy.droppedHeavyAgreed++;
        else s.vsHeavy.droppedHeavyDisagreed++;
      }
    }
    if (r.kw.decision === 'discard' && r.b.decision === 'queue' && s.rescued.length < maxRescued) {
      s.rescued.push({ title: r.title.slice(0, 200), url: r.url, tracker: r.b.tracker });
    }
  }
  return s;
}

function p50(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Folds one run's summary into the file under `day`, keeping the last `keepDays` days. */
export function mergeDay(file: ShadowFile, day: string, run: DaySummary, windowEnd: string, keepDays = 30): ShadowFile {
  const prev = file.days[day];
  const merged: DaySummary = prev
    ? {
        runs: prev.runs + run.runs,
        candidates: prev.candidates + run.candidates,
        asked: prev.asked + run.asked,
        transitions: { ...prev.transitions },
        vsHeavy: {
          n: prev.vsHeavy.n + run.vsHeavy.n,
          kwRight: prev.vsHeavy.kwRight + run.vsHeavy.kwRight,
          bRight: prev.vsHeavy.bRight + run.vsHeavy.bRight,
          droppedHeavyAgreed: prev.vsHeavy.droppedHeavyAgreed + run.vsHeavy.droppedHeavyAgreed,
          droppedHeavyDisagreed: prev.vsHeavy.droppedHeavyDisagreed + run.vsHeavy.droppedHeavyDisagreed,
        },
        // Latency is kept as a sample, not every value: the file stays small.
        latencyMs: [...prev.latencyMs, ...run.latencyMs].slice(-200),
        rescued: [...prev.rescued, ...run.rescued].slice(0, 20),
      }
    : { ...run, latencyMs: run.latencyMs.slice(-200) };
  if (prev) for (const [k, v] of Object.entries(run.transitions)) merged.transitions[k] = (merged.transitions[k] ?? 0) + v;
  const days = { ...file.days, [day]: { ...merged, latencyP50: p50(merged.latencyMs) } };
  const kept = Object.keys(days).sort().slice(-keepDays);
  return { ...file, lastWindowEnd: windowEnd, days: Object.fromEntries(kept.map((d) => [d, days[d]])) };
}

/**
 * Whether a run stops before candidate `i` (oldest first), because it has its
 * maximum or has spent its time. Only between two timestamps: the next window
 * starts strictly after the last one asked, so a cut inside a group logged at
 * the same instant would lose the rest of the group.
 */
export function stopBefore(cands: TriageEntry[], i: number, elapsedMs: number, max: number, budgetMs: number): boolean {
  if (i === 0 || cands[i].timestamp === cands[i - 1].timestamp) return false;
  return i >= max || elapsedMs >= budgetMs;
}

/**
 * The window a run re-routes: from the end of the previous run's window (or
 * `initialHours` back) to `lagHours` ago, so the heavy scan has had time to
 * triage what the keywords queued. Never further back than `maxHours`: 7 days,
 * the least the triage log always holds (src/lib/triage-log.ts). It was 48 h
 * until 2026-12-30, and with runs that could not keep up every window started
 * at that limit, so what a skipped run left behind was lost.
 */
export function shadowWindow(lastWindowEnd: string | null, now: Date, lagHours = 8, initialHours = 30, maxHours = 168): { from: Date; to: Date } {
  const to = new Date(now.getTime() - lagHours * 3600_000);
  const floor = now.getTime() - maxHours * 3600_000;
  const start = lastWindowEnd ? Date.parse(lastWindowEnd) : now.getTime() - initialHours * 3600_000;
  const from = new Date(Math.max(start, floor));
  // A second run inside the lag sees an empty window, never a backwards one
  // (which would move lastWindowEnd back and re-route the same candidates).
  return { from, to: to < from ? from : to };
}
