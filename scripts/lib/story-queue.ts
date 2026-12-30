/**
 * story-queue.ts — the one queue for stories no tracker covers yet
 * (docs/proposals/trackers-scout-raiz.md, item E7 / E7-03).
 *
 * Before this, each detector had its own exit: Scout opened one GitHub issue
 * per candidate (55 since August, 0 of the 26 since 15 October reached a
 * tracker, Tunisia proposed three times), and the heavy scan created a draft
 * tracker for each `new_tracker` decision. Nobody chose between them, so a
 * 60-day auto-close decided by default.
 *
 * Now the detectors only PROPOSE (a third since 29 Dec 2026: names the network
 * finds growing in several topics with none of their own, network-proposals.ts). This module — pure, deterministic, no LLM —
 * decides, and every story leaves the queue by exactly one of three exits:
 *
 *   fold    the story belongs to an existing tracker: it becomes a
 *           `storyHints` entry in that tracker's review manifest for its next
 *           FOLD_HINT_RUNS nightly runs (scripts/generate-review-manifest.ts),
 *           researched with the turns that run already had. Costs no quota.
 *   draft   a new tracker, only within a weekly budget (TRACKER_DRAFTS_PER_WEEK,
 *           0 by default: the owner's "none for now") and only while the Claude
 *           Max window reads under DRAFT_QUOTA_MAX. The board proposes it; a
 *           human ticks the box and init-tracker.yml creates it as a draft.
 *   expire  nobody saw it again for EXPIRE_DAYS: it leaves a tombstone for
 *           TOMBSTONE_DAYS so the next proposal of the same story adds a
 *           sighting to the tombstone instead of re-entering the queue,
 *           unless it collects REVIVE_SIGHTINGS new sightings.
 *
 * The state (scripts/state/story-queue.json) has one writer: the `queue` job
 * of tracker-lifecycle.yml (ADR-0004's one-writer rule). The board is one
 * GitHub issue that job rewrites; see renderBoard().
 */
import { COUNTRY_ALIASES, COUNTRY_NAMES } from '../../src/lib/country-names.js';
import {
  buildKeywordIndices,
  scoreCandidateDetailed,
  type KeywordIndex,
} from '../../src/lib/keyword-match.js';
import { optionalRunVerdict, type QuotaReading } from '../metrics/quota.js';
import { isValidTrackerSlug } from './triage-plan.js';

// ── Rules (fixed in code; calibrated on docs/proposals/scout-migration.json) ──

/** Same country and a start date this close: the same story. */
export const SAME_STORY_DATE_DAYS = 10;
/** Token Jaccard of name + topic at or above this: the same story. */
export const SAME_STORY_JACCARD = 0.5;
/**
 * Same country and close start dates also need this much token overlap. The
 * proposal's bare "same country, ±10 days" merged the FAA ground stop (US,
 * 13 Nov) with the Nvidia chip-diversion scandal (US, 23 Nov) on the
 * migration fixture: in a large country, two stories routinely start within
 * ten days of each other.
 */
export const SAME_STORY_DATE_JACCARD = 0.1;
/** A fold needs an anchor and a keyword score at least this high... */
export const FOLD_MIN_SCORE = 0.5;
/** ...or this high when the tracker's country is the story's... */
export const FOLD_COUNTRY_SCORE = 0.25;
/** (owners within this of the best score are tied; see routeStory) */
export const FOLD_TIE = 0.02;
/** ...and a fold hint is shown to the tracker's next this-many nightly runs. */
export const FOLD_HINT_RUNS = 2;
/** No sighting for this long: the story expires and leaves a tombstone. */
export const EXPIRE_DAYS = 21;
/** How long a tombstone (expired or rejected story) is kept. */
export const TOMBSTONE_DAYS = 90;
/** New sightings that bring a tombstoned story back into the queue. */
export const REVIVE_SIGHTINGS = 3;
/** Rank half-life, in days since the last sighting. */
export const RANK_HALF_LIFE_DAYS = 7;
/** Drafts are proposed only while the Max window reads under this. */
export const DRAFT_QUOTA_MAX = 0.7;
/** A quota reading older than this is not trusted to spend quota on. */
export const QUOTA_MAX_AGE_HOURS = 72;
/** Shock fast lane (D-03): thresholds for an immediate ops-chat note. */
export const SHOCK_MIN_CONFIDENCE = 0.95;
export const SHOCK_MIN_TIER12 = 2;
export const SHOCK_WINDOW_HOURS = 6;
/** Sightings kept per story (the oldest are dropped; the count lives on). */
export const MAX_SIGHTINGS = 20;
/** Board list caps, so the issue body stays far below GitHub's 65,536 chars. */
export const BOARD_MAX_ROWS = 30;

const DAY_MS = 86_400_000;

// ── Types ──

export type StoryStatus = 'queued' | 'folded' | 'drafted' | 'expired' | 'rejected';
export type SightingSource = 'network' | 'drawer' | 'scout' | 'heavy' | 'manual' | 'migration';

export interface Sighting {
  at: string;
  source: SightingSource;
  /** Idempotency key within its source: a URL, an issue, a scout run. */
  ref: string;
  confidence: number;
  /** Tier 1-2 sources behind this sighting (0 when unknown). */
  tier12: number;
}

export interface Proposal {
  slug: string;
  name: string;
  topic: string;
  domain?: string;
  region?: string;
  /** ISO 3166-1 alpha-2, upper case. */
  country?: string;
  startDate?: string;
  sighting: Sighting;
}

export interface Fold {
  tracker: string;
  score: number;
  at: string;
  /** Nightly runs of `tracker` seen since the fold (update-log lastNightlyRun, else lastRun). */
  runsSeen: number;
  lastRunSeen?: string;
}

export interface Story {
  id: string;
  slug: string;
  name: string;
  topic: string;
  domain?: string;
  region?: string;
  country?: string;
  startDate?: string;
  firstSeen: string;
  lastSeen: string;
  /** Every sighting ever counted, including those trimmed from `sightings`. */
  sightingCount: number;
  sightings: Sighting[];
  status: StoryStatus;
  statusAt: string;
  reason: string;
  fold?: Fold;
  /** A human said "this deserves its own tracker": never folded again. */
  ownTracker?: boolean;
  /** For expired/rejected stories: when the tombstone is dropped. */
  tombstoneUntil?: string;
  /** Sightings received while tombstoned (REVIVE_SIGHTINGS revives). */
  sightingsSinceTombstone?: number;
  /** The GitHub issue it came from, when migrated from the loose Scout issues. */
  issue?: number;
  shockAlertedAt?: string;
}

export interface QueueState {
  version: 1;
  updatedAt: string;
  /** The board issue's number, once created. */
  boardIssue?: number;
  /** Drafts dispatched, for the weekly budget. */
  drafts: Array<{ slug: string; at: string }>;
  stories: Story[];
}

export interface TrackerInfo {
  slug: string;
  name: string;
  status: 'active' | 'archived' | 'draft' | string;
  country?: string;
  temporal?: 'live' | 'historical' | string;
  /** A tracker that ended before a story began cannot own it. */
  endDate?: string;
  tags?: string[];
  searchContext?: string;
  /** The drawer for news without a topic: no story is folded into it. */
  catchAll?: boolean;
}

export const emptyState = (now: Date): QueueState => ({
  version: 1, updatedAt: now.toISOString(), drafts: [], stories: [],
});

// ── Text helpers ──

const STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'by', 'as', 'is', 'are',
  'was', 'be', 'its', 'his', 'her', 'their', 'from', 'after', 'over', 'into', 'about', 'that', 'this',
  'tracker', 'crisis', 'new', 'plus', 'including', 'covering', 'following', 'than', 'more', 'amid',
]);

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Content tokens of a story: folded, no stopwords, no bare numbers. */
export function storyTokens(...texts: Array<string | undefined>): Set<string> {
  const out = new Set<string>();
  for (const t of texts) {
    for (const w of fold(t ?? '').split(/[^a-z0-9]+/)) {
      if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
      out.add(w);
    }
  }
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

let countryPatterns: Array<{ re: RegExp; code: string; len: number }> | null = null;
/**
 * The first country a text names (longest name wins at the same position),
 * from the same multilingual table the gazetteer uses. Undefined when none.
 */
export function countryInText(text: string): string | undefined {
  if (!countryPatterns) {
    countryPatterns = [];
    for (const [code, name] of Object.entries(COUNTRY_NAMES)) {
      for (const n of [name, ...(COUNTRY_ALIASES[code] ?? [])]) {
        const f = fold(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (f.length >= 4) countryPatterns.push({ re: new RegExp(`\\b${f}\\b`), code, len: f.length });
      }
    }
  }
  const t = fold(text);
  let best: { at: number; len: number; code: string } | undefined;
  for (const p of countryPatterns) {
    const m = p.re.exec(t);
    if (!m) continue;
    if (!best || m.index < best.at || (m.index === best.at && p.len > best.len)) {
      best = { at: m.index, len: p.len, code: p.code };
    }
  }
  return best?.code;
}

const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

// ── Dedupe ──

type StoryLike = Pick<Story, 'slug' | 'name' | 'topic' | 'country' | 'startDate'>;

/**
 * Whether two proposals describe the same story: the same slug; or a token
 * Jaccard of at least SAME_STORY_JACCARD (of the names, or of slug + name +
 * topic); or the same country, a start date within SAME_STORY_DATE_DAYS and
 * a Jaccard of at least SAME_STORY_DATE_JACCARD.
 */
export function sameStory(a: StoryLike, b: StoryLike): boolean {
  if (a.slug && a.slug === b.slug) return true;
  // Names alone too: three heavy-scan proposals of one Serbian factory blast
  // had near-identical names and unrelated one-line summaries.
  const j = Math.max(
    jaccard(storyTokens(a.slug, a.name, a.topic), storyTokens(b.slug, b.name, b.topic)),
    jaccard(storyTokens(a.name), storyTokens(b.name)),
  );
  if (j >= SAME_STORY_JACCARD) return true;
  return !!a.country && a.country === b.country && !!a.startDate && !!b.startDate
    && daysBetween(a.startDate, b.startDate) <= SAME_STORY_DATE_DAYS && j >= SAME_STORY_DATE_JACCARD;
}

const sightingKey = (s: Sighting) => `${s.source}:${s.ref}`;

function uniqueId(state: QueueState, slug: string): string {
  const ids = new Set(state.stories.map((s) => s.id));
  if (!ids.has(slug)) return slug;
  for (let i = 2; ; i++) if (!ids.has(`${slug}-${i}`)) return `${slug}-${i}`;
}

/**
 * Adds proposals to the queue. A proposal of a story already present adds a
 * sighting (at most once per source + ref, so re-reading the same triage log
 * or Scout output is idempotent) instead of a new entry; a tombstoned story
 * comes back to the queue only after REVIVE_SIGHTINGS new sightings.
 */
export function ingest(state: QueueState, proposals: Proposal[], now: Date): QueueState {
  const stories = state.stories.map((s) => ({ ...s, sightings: [...s.sightings] }));
  const next: QueueState = { ...state, stories };
  const iso = now.toISOString();
  for (const p of proposals) {
    if (!isValidTrackerSlug(p.slug)) continue;
    const story = stories.find((s) => sameStory(s, p));
    if (!story) {
      stories.push({
        id: uniqueId(next, p.slug), slug: p.slug, name: p.name, topic: p.topic,
        domain: p.domain, region: p.region, country: p.country, startDate: p.startDate,
        firstSeen: p.sighting.at, lastSeen: p.sighting.at, sightingCount: 1, sightings: [p.sighting],
        status: 'queued', statusAt: iso, reason: `proposed by ${p.sighting.source}`,
      });
      continue;
    }
    if (story.sightings.some((s) => sightingKey(s) === sightingKey(p.sighting))) continue;
    story.sightings = [...story.sightings, p.sighting]
      .sort((a, b) => a.at.localeCompare(b.at)).slice(-MAX_SIGHTINGS);
    story.sightingCount += 1;
    if (p.sighting.at > story.lastSeen) story.lastSeen = p.sighting.at;
    story.country ??= p.country;
    story.startDate ??= p.startDate;
    if (story.status === 'expired' || story.status === 'rejected') {
      story.sightingsSinceTombstone = (story.sightingsSinceTombstone ?? 0) + 1;
      if (story.sightingsSinceTombstone >= REVIVE_SIGHTINGS) {
        story.status = 'queued';
        story.statusAt = iso;
        story.reason = `back from a tombstone after ${story.sightingsSinceTombstone} new sightings`;
        delete story.tombstoneUntil;
        delete story.sightingsSinceTombstone;
      }
    }
  }
  return next;
}

// ── Route (fold) ──

export interface RouteContext {
  trackers: TrackerInfo[];
  /** Corpus-aware indices over the foldable (active + draft) trackers. */
  indices: Map<string, KeywordIndex>;
}

/** Same index inputs as the light scan (scripts/hourly-light-scan.ts). */
export function buildRouteContext(trackers: TrackerInfo[]): RouteContext {
  const foldable = trackers.filter((t) => (t.status === 'active' || t.status === 'draft') && !t.catchAll);
  const indices = buildKeywordIndices(foldable.map((t) => ({
    slug: t.slug,
    keywords: [...(t.tags ?? []), ...(t.name ? [t.name] : [])],
    searchContext: t.searchContext,
  })));
  return { trackers, indices };
}

export interface RouteResult { tracker: string; score: number; why: string }

/**
 * Where a story folds, or null when no tracker owns it.
 *
 * A tracker with the story's own slug owns it outright (the heavy scan's draft
 * of the same story, a tracker created since). Otherwise name + topic are
 * scored against every active or draft tracker that has not ended before the
 * story began, with the light scan's scorer (sibling veto included). The text
 * is a description, not a headline, so it is scored at tier 1: the source
 * multiplier only means something for a publisher.
 *
 * A tracker owns the story when the text names one of its anchors (its own
 * entity name: "chile", "poland", "papua"), names all of them or also hits
 * the tracker's subject, AND scores FOLD_MIN_SCORE, or FOLD_COUNTRY_SCORE
 * when the tracker's country is the story's. Among owners,
 * the best score wins; within FOLD_TIE of it, a live tracker beats a
 * historical one ("china-tech-revolution" over "china"), then the tracker
 * with the shorter slug, the more general home ("chile" over
 * "chile-allende-pinochet").
 */
export function routeStory(story: StoryLike, ctx: RouteContext, now = new Date()): RouteResult | null {
  const own = ctx.trackers.find((t) => t.slug === story.slug && (t.status === 'active' || t.status === 'draft'));
  if (own) return { tracker: own.slug, score: 1, why: `a ${own.status} tracker already has this slug` };
  const title = `${story.name}. ${story.topic}`;
  const since = story.startDate ?? now.toISOString().slice(0, 10);
  const byslug = new Map(ctx.trackers.map((t) => [t.slug, t]));
  const owners: Array<RouteResult & { live: boolean; coverage: number }> = [];
  for (const [slug, index] of ctx.indices) {
    const t = byslug.get(slug);
    if (!t || (t.endDate && t.endDate < since)) continue;
    const d = scoreCandidateDetailed(
      { title, url: '', source: '', timestamp: '', matchedTracker: null, feedOrigin: 'rss', sourceTier: 1 },
      index, ctx.indices,
    );
    const anchors = d.anchorHits ?? 0;
    if (anchors === 0) continue;
    // A tracker named after one entity ("chile", "germany") owns what the
    // text says about it; one named after a subject as well
    // ("china-tech-revolution") also needs a hit on the subject, or every
    // Chinese earthquake folds into the tech tracker.
    const words = slug.split('-').filter((w) => !/^\d+$/.test(w)).length;
    const coverage = 1 / Math.max(1, words);
    if (words > 1 && d.specificHits + d.phraseHits === 0) continue;
    const sameCountry = !!story.country && t.country === story.country;
    if (d.score < (sameCountry ? FOLD_COUNTRY_SCORE : FOLD_MIN_SCORE)) continue;
    owners.push({
      tracker: slug, score: Math.round(d.score * 100) / 100,
      why: `keyword score ${d.score.toFixed(2)}, ${anchors} anchor(s)${sameCountry ? `, same country ${story.country}` : ''}`,
      live: t.temporal !== 'historical', coverage,
    });
  }
  if (owners.length === 0) return null;
  const top = Math.max(...owners.map((o) => o.score));
  const best = owners
    .filter((o) => o.score >= top - FOLD_TIE)
    .sort((a, b) => Number(b.live) - Number(a.live) || b.coverage - a.coverage || b.score - a.score || a.tracker.localeCompare(b.tracker))[0];
  return { tracker: best.tracker, score: best.score, why: best.why };
}

// ── Rank, shock, expire, budget ──

/**
 * score = Σ sighting confidence × (1 + tier 1-2 sources) × 0.5^(days since the
 * last sighting / RANK_HALF_LIFE_DAYS). Repetition is what the queue can add
 * that no single detector sees.
 */
export function rankScore(story: Pick<Story, 'sightings' | 'lastSeen'>, now: Date): number {
  const conf = story.sightings.reduce((a, s) => a + s.confidence, 0);
  const tier12 = story.sightings.reduce((a, s) => a + s.tier12, 0);
  const age = Math.max(0, (now.getTime() - Date.parse(story.lastSeen)) / DAY_MS);
  return conf * (1 + tier12) * 0.5 ** (age / RANK_HALF_LIFE_DAYS);
}

/** Queued stories, best first; ties by last sighting, then id. */
export function rankQueue(state: QueueState, now: Date): Story[] {
  return state.stories
    .filter((s) => s.status === 'queued')
    .map((s) => ({ s, r: rankScore(s, now) }))
    .sort((a, b) => b.r - a.r || b.s.lastSeen.localeCompare(a.s.lastSeen) || a.s.id.localeCompare(b.s.id))
    .map(({ s }) => s);
}

/**
 * D-03's "shock moment": a sighting at SHOCK_MIN_CONFIDENCE or more, at least
 * SHOCK_MIN_TIER12 tier 1-2 sources, and sightings from two different scans
 * within SHOCK_WINDOW_HOURS. Such a story is never folded away, and the queue
 * job tells the private ops chat. It creates nothing by itself.
 */
export function isShock(story: Pick<Story, 'sightings'>): boolean {
  const s = story.sightings;
  if (!s.some((x) => x.confidence >= SHOCK_MIN_CONFIDENCE)) return false;
  if (s.reduce((a, x) => a + x.tier12, 0) < SHOCK_MIN_TIER12) return false;
  const times = s.map((x) => Date.parse(x.at)).sort((a, b) => a - b);
  for (let i = 1; i < times.length; i++) {
    if (times[i] - times[i - 1] <= SHOCK_WINDOW_HOURS * 3_600_000 && times[i] !== times[i - 1]) return true;
  }
  return false;
}

export interface BudgetInput {
  perWeek: number;
  quota: { updatedAt?: string; latest: QuotaReading | null } | null;
  drafts: QueueState['drafts'];
  now: Date;
}

export interface Budget { perWeek: number; used: number; available: number; detail: string }

/** Parses TRACKER_DRAFTS_PER_WEEK: a non-negative integer, else 0. */
export function parsePerWeek(raw: string | undefined): number {
  const n = Number((raw ?? '').trim() || '0');
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

/**
 * Drafts the board may propose now: the weekly budget minus the drafts of the
 * last 7 days, and none unless the latest quota reading is fresh and under
 * DRAFT_QUOTA_MAX (an unknown quota spends nothing).
 */
export function draftBudget({ perWeek, quota, drafts, now }: BudgetInput): Budget {
  const used = drafts.filter((d) => now.getTime() - Date.parse(d.at) < 7 * DAY_MS).length;
  const left = Math.max(0, perWeek - used);
  if (perWeek === 0) return { perWeek, used, available: 0, detail: 'TRACKER_DRAFTS_PER_WEEK is 0: no drafts this week' };
  if (left === 0) return { perWeek, used, available: 0, detail: `weekly budget spent (${used}/${perWeek})` };
  const latest = quota?.latest ?? null;
  if (!latest) return { perWeek, used, available: 0, detail: 'no quota reading in public/_metrics/quota.json' };
  const age = (now.getTime() - Date.parse(latest.observedAt)) / 3_600_000;
  if (!(age <= QUOTA_MAX_AGE_HOURS)) {
    return { perWeek, used, available: 0, detail: `quota reading is ${Math.round(age)} h old (more than ${QUOTA_MAX_AGE_HOURS} h)` };
  }
  const verdict = optionalRunVerdict(latest, DRAFT_QUOTA_MAX);
  return verdict.proceed
    ? { perWeek, used, available: left, detail: `${left} of ${perWeek} left this week; ${verdict.detail}` }
    : { perWeek, used, available: 0, detail: verdict.detail };
}

/** The stories the board proposes as drafts: the top of the queue, within budget. */
export function draftCandidates(state: QueueState, budget: Budget, trackers: TrackerInfo[], now: Date): Story[] {
  if (budget.available <= 0) return [];
  const taken = new Set(trackers.map((t) => t.slug));
  return rankQueue(state, now).filter((s) => !taken.has(s.slug)).slice(0, budget.available);
}

export interface StepInput {
  ctx: RouteContext;
  /** update-log `lastRun` per tracker slug. */
  lastRuns: Record<string, string | undefined>;
  now: Date;
}

/**
 * One daily pass, after ingest: count the nightly runs folded stories have
 * had, fold what a tracker now owns, expire the quiet, drop old tombstones.
 */
export function step(state: QueueState, { ctx, lastRuns, now }: StepInput): QueueState {
  const iso = now.toISOString();
  const stories: Story[] = [];
  for (const orig of state.stories) {
    const s: Story = { ...orig, fold: orig.fold ? { ...orig.fold } : undefined };
    if (s.status === 'folded' && s.fold) {
      const run = lastRuns[s.fold.tracker];
      if (run && run > s.fold.at && run !== s.fold.lastRunSeen && s.fold.runsSeen < FOLD_HINT_RUNS) {
        s.fold.runsSeen += 1;
        s.fold.lastRunSeen = run;
      }
    }
    // A name of the network is told by several topics already: folding it into one would only hide it.
    // One that goes on in the drawer (other-news) is there because the triage found no topic for it.
    const spread = s.sightings.every((x) => x.source === 'network') || s.sightings.some((x) => x.source === 'drawer');
    if (s.status === 'queued' && !s.ownTracker && !spread && !isShock(s)) {
      const r = routeStory(s, ctx, now);
      if (r) {
        s.status = 'folded';
        s.statusAt = iso;
        s.reason = `folded into ${r.tracker}: ${r.why}`;
        s.fold = { tracker: r.tracker, score: r.score, at: iso, runsSeen: 0 };
      }
    }
    if (s.status === 'queued' && now.getTime() - Date.parse(s.lastSeen) > EXPIRE_DAYS * DAY_MS) {
      s.status = 'expired';
      s.statusAt = iso;
      s.reason = `no sighting in ${EXPIRE_DAYS} days`;
      s.tombstoneUntil = new Date(now.getTime() + TOMBSTONE_DAYS * DAY_MS).toISOString();
      s.sightingsSinceTombstone = 0;
    }
    // Retention: a tombstone lives TOMBSTONE_DAYS; a folded or drafted story
    // is kept as long, from its last sighting, so a re-proposal still dedupes.
    const until = s.tombstoneUntil
      ?? (s.status === 'folded' || s.status === 'drafted'
        ? new Date(Date.parse(s.lastSeen > s.statusAt ? s.lastSeen : s.statusAt) + TOMBSTONE_DAYS * DAY_MS).toISOString()
        : undefined);
    if (until && until < iso) continue;
    stories.push(s);
  }
  const drafts = state.drafts.filter((d) => now.getTime() - Date.parse(d.at) < TOMBSTONE_DAYS * DAY_MS);
  return { ...state, updatedAt: iso, stories, drafts };
}

/** The fold hints a tracker's next nightly reads (generate-review-manifest.ts). */
export interface StoryHint {
  id: string;
  name: string;
  topic: string;
  country?: string;
  startDate?: string;
  lastSeen: string;
  sightings: number;
  refs: string[];
  run: number;
  of: number;
}

export function hintsFor(state: QueueState, slug: string): StoryHint[] {
  return state.stories
    .filter((s) => s.status === 'folded' && s.fold?.tracker === slug && s.fold.runsSeen < FOLD_HINT_RUNS)
    .map((s) => ({
      id: s.id, name: s.name, topic: s.topic, country: s.country, startDate: s.startDate,
      lastSeen: s.lastSeen, sightings: s.sightingCount,
      refs: s.sightings.map((x) => x.ref).filter((r) => /^https?:\/\//.test(r)).slice(-3),
      run: (s.fold?.runsSeen ?? 0) + 1, of: FOLD_HINT_RUNS,
    }));
}

// ── Board ──

export const BOARD_MARKER = '<!-- story-queue-board v1 -->';
export const BOARD_TITLE = 'Cola de trackers (historias ausentes)';

export type BoardAction = 'draft' | 'reject' | 'own';
const box = (action: BoardAction, id: string, label: string) => `- [ ] ${label} <!-- sq:${action}:${id} -->`;

const day = (iso: string | undefined) => (iso ?? '').slice(0, 10) || '—';
const esc = (s: string) => s.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();

export interface BoardInput {
  state: QueueState;
  budget: Budget;
  proposed: Story[];
  now: Date;
}

/**
 * The board issue's body. Rewritten whole on every run: one checkbox per
 * decision a human can take, keyed by story id in an HTML comment that
 * parseBoardChecks() reads back from the edited body.
 */
export function renderBoard({ state, budget, proposed, now }: BoardInput): string {
  const queued = rankQueue(state, now);
  const proposedIds = new Set(proposed.map((s) => s.id));
  const folded = state.stories.filter((s) => s.status === 'folded')
    .sort((a, b) => b.statusAt.localeCompare(a.statusAt) || a.id.localeCompare(b.id));
  const drafted = state.stories.filter((s) => s.status === 'drafted');
  const tombs = state.stories.filter((s) => s.status === 'expired' || s.status === 'rejected')
    .sort((a, b) => b.statusAt.localeCompare(a.statusAt));
  const line = (s: Story) => [
    `**${esc(s.name)}** · \`${s.slug}\``,
    `puntaje ${rankScore(s, now).toFixed(2)}`,
    `${s.sightingCount} avistamiento${s.sightingCount === 1 ? '' : 's'}`,
    `visto ${day(s.lastSeen)}`,
    s.country ? s.country : null,
    s.startDate ? `desde ${s.startDate}` : null,
    s.issue ? `#${s.issue}` : null,
  ].filter(Boolean).join(' · ');

  const out: string[] = [
    BOARD_MARKER,
    `Una sola cola para las historias que ningún tracker cubre (docs/proposals/trackers-scout-raiz.md). Scout y el heavy scan solo proponen; \`scripts/story-queue.ts\` deduplica, integra, ordena y expira, sin LLM. Marca una casilla para decidir; el siguiente run la aplica y reescribe este issue.`,
    '',
    `**Actualizado:** ${now.toISOString().replace('T', ' ').slice(0, 16)} UTC · **En cola:** ${queued.length} · **Integradas:** ${folded.length} · **Lápidas:** ${tombs.length}`,
    `**Presupuesto de borradores:** ${budget.used}/${budget.perWeek} esta semana — ${esc(budget.detail)}`,
    '',
    '## Propuestas para borrador',
    '',
  ];
  if (proposed.length === 0) out.push('_Ninguna: sin presupuesto o sin candidatos._');
  for (const s of proposed) {
    out.push(`- ${line(s)}`, `  ${box('draft', s.id, 'crear borrador (init-tracker.yml, status draft, sin seed)')}`);
  }
  out.push('', '## En cola', '');
  if (queued.length === 0) out.push('_Vacía._');
  for (const s of queued.slice(0, BOARD_MAX_ROWS)) {
    out.push(`- ${line(s)}${proposedIds.has(s.id) ? ' · **propuesta**' : ''}`, `  > ${esc(s.topic)}`, `  ${box('reject', s.id, 'descartar')}`);
  }
  if (queued.length > BOARD_MAX_ROWS) out.push(`- … y ${queued.length - BOARD_MAX_ROWS} más en \`scripts/state/story-queue.json\``);
  out.push('', '## Integradas en un tracker', '',
    '_La historia entra como `storyHints` en el review manifest del tracker durante sus siguientes ' +
    `${FOLD_HINT_RUNS} runs del nightly. Si el enrutamiento escondió una historia grande, márcala._`, '');
  if (folded.length === 0) out.push('_Ninguna._');
  for (const s of folded.slice(0, BOARD_MAX_ROWS)) {
    const f = s.fold!;
    out.push(`- ${line(s)} → \`${f.tracker}\` (enrutado ${f.score.toFixed(2)}, pista ${Math.min(f.runsSeen, FOLD_HINT_RUNS)}/${FOLD_HINT_RUNS} runs)`,
      `  ${box('own', s.id, 'merece su propio tracker (vuelve a la cola)')}`);
  }
  if (drafted.length) {
    out.push('', '## Borradores creados', '');
    for (const s of drafted) out.push(`- ${line(s)} — aprobar: \`gh workflow run approve-tracker.yml -f slug=${s.slug}\``);
  }
  out.push('', '<details><summary>Lápidas (no vuelven a la cola salvo ' + `${REVIVE_SIGHTINGS} avistamientos nuevos)</summary>`, '');
  for (const s of tombs.slice(0, BOARD_MAX_ROWS)) out.push(`- ${line(s)} — ${s.status === 'rejected' ? 'descartada' : 'expirada'} ${day(s.statusAt)}: ${esc(s.reason)}`);
  if (tombs.length === 0) out.push('_Ninguna._');
  out.push('', '</details>', '');
  return out.join('\n');
}

export interface BoardCheck { action: BoardAction; id: string }

/** The ticked boxes of an edited board body. */
export function parseBoardChecks(body: string): BoardCheck[] {
  if (!body.includes(BOARD_MARKER)) return [];
  const out: BoardCheck[] = [];
  const re = /^\s*[-*] \[[xX]\] .*?<!-- sq:(draft|reject|own):([a-z0-9][a-z0-9-]{0,63}) -->/gm;
  for (const m of body.matchAll(re)) out.push({ action: m[1] as BoardAction, id: m[2] });
  return out;
}

export interface ApplyResult { state: QueueState; drafts: Story[]; ignored: string[] }

/**
 * Applies ticked boxes. A draft box counts only while its story is still
 * among `proposed` (recomputed now, against the budget), so a box left
 * ticked from an older board can never exceed the week's budget.
 */
export function applyBoardChecks(state: QueueState, checks: BoardCheck[], proposed: Story[], now: Date): ApplyResult {
  const iso = now.toISOString();
  const proposedIds = new Set(proposed.map((s) => s.id));
  const stories = state.stories.map((s) => ({ ...s }));
  const drafts: Story[] = [];
  const ignored: string[] = [];
  const draftLog = [...state.drafts];
  for (const c of checks) {
    const s = stories.find((x) => x.id === c.id);
    if (!s) { ignored.push(`${c.action}:${c.id} (unknown story)`); continue; }
    if (c.action === 'reject' && s.status === 'queued') {
      Object.assign(s, {
        status: 'rejected', statusAt: iso, reason: 'discarded on the board',
        tombstoneUntil: new Date(now.getTime() + TOMBSTONE_DAYS * DAY_MS).toISOString(), sightingsSinceTombstone: 0,
      });
    } else if (c.action === 'own' && s.status === 'folded') {
      Object.assign(s, { status: 'queued', statusAt: iso, reason: 'marked on the board as deserving its own tracker', ownTracker: true });
      delete s.fold;
    } else if (c.action === 'draft' && s.status === 'queued' && proposedIds.has(s.id)) {
      Object.assign(s, { status: 'drafted', statusAt: iso, reason: 'draft approved on the board' });
      draftLog.push({ slug: s.slug, at: iso });
      drafts.push(s);
    } else {
      ignored.push(`${c.action}:${c.id} (story is ${s.status}${c.action === 'draft' ? ', or not proposed now' : ''})`);
    }
  }
  return { state: { ...state, updatedAt: iso, stories, drafts: draftLog }, drafts, ignored };
}

// ── Proposal adapters (detector output → Proposal) ──

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d);
const str = (v: unknown, n = 400) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const isoDate = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
const iso2 = (v: unknown) => (typeof v === 'string' && /^[A-Za-z]{2}$/.test(v.trim()) ? v.trim().toUpperCase() : undefined);

/** Scout's validated structured output ({candidates: [...]}) for one run. */
export function proposalsFromScout(output: unknown, at: string, runRef: string): Proposal[] {
  const list = Array.isArray(output) ? output
    : (output && typeof output === 'object' ? (output as { candidates?: unknown }).candidates : null);
  if (!Array.isArray(list)) return [];
  const out: Proposal[] = [];
  for (const c of list as Array<Record<string, unknown>>) {
    if (!c || typeof c !== 'object' || !isValidTrackerSlug(c.slug)) continue;
    const name = str(c.name, 120) || c.slug;
    const topic = str(c.topic);
    out.push({
      slug: c.slug, name, topic, domain: str(c.domain, 30) || undefined, region: str(c.region, 30) || undefined,
      country: iso2(c.country) ?? countryInText(`${name} ${topic}`), startDate: isoDate(c.startDate),
      sighting: { at, source: 'scout', ref: `${runRef}:${c.slug}`, confidence: num(c.confidence, 0.6), tier12: 0 },
    });
  }
  return out;
}

interface TriageEntryLike {
  timestamp?: string;
  decision?: string;
  reason?: string;
  confidence?: number;
  candidate?: { title?: string; url?: string; timestamp?: string; matchedTracker?: string | null; sourceTier?: number };
}

/**
 * The heavy scan's `new_tracker` decisions, as record-heavy-triage.ts writes
 * them ("heavy triage: new tracker <slug> (<name>) — <summary>").
 */
export function proposalsFromTriage(entries: unknown): Proposal[] {
  if (!Array.isArray(entries)) return [];
  const out: Proposal[] = [];
  for (const e of entries as TriageEntryLike[]) {
    if (!e || e.decision !== 'new_tracker' || !e.candidate) continue;
    const slug = e.candidate.matchedTracker;
    if (!isValidTrackerSlug(slug)) continue;
    const reason = e.reason ?? '';
    const name = str(reason.match(/new tracker \S+ \(([^)]*)\)/)?.[1], 120) || slug;
    const topic = str(reason.split(' — ').slice(1).join(' — ').replace(/\s*\(also cited by:.*$/, '').replace(/\s*\[.*\]$/, ''))
      || str(e.candidate.title);
    const at = e.timestamp ?? e.candidate.timestamp ?? '';
    if (!at) continue;
    out.push({
      slug, name, topic,
      country: countryInText(`${name} ${topic} ${e.candidate.title ?? ''}`),
      startDate: isoDate((e.candidate.timestamp ?? '').slice(0, 10)),
      sighting: {
        at, source: 'heavy', ref: e.candidate.url || `${at}:${slug}`,
        confidence: num(e.confidence, 0.8),
        tier12: typeof e.candidate.sourceTier === 'number' && e.candidate.sourceTier <= 2 ? 1 : 0,
      },
    });
  }
  return out;
}

// ── One-off migration of the loose Scout issues (docs/proposals/scout-migration.json) ──

export type MigrationAction = 'fold' | 'queue' | 'close' | 'duplicate';

export interface MigrationRow {
  issue?: number;
  slug: string;
  action: MigrationAction;
  tracker?: string | null;
  reason: string;
  /** fold only: false when the tracker already covers it (no storyHints sent). */
  hint?: boolean;
  story: {
    name: string; topic: string; domain?: string; region?: string; country?: string;
    startDate?: string; confidence?: number; proposedAt: string;
  };
}

/**
 * Brings migrated issues into the queue with their original dates. Idempotent:
 * a row whose sighting is already recorded changes nothing.
 */
export function importMigration(state: QueueState, rows: MigrationRow[], now: Date): QueueState {
  const iso = now.toISOString();
  let next = state;
  for (const r of rows) {
    const ref = r.issue ? `issue:${r.issue}` : `manual:${r.slug}`;
    const known = next.stories.some((s) => s.sightings.some((x) => x.source === 'migration' && x.ref === ref));
    if (known || !isValidTrackerSlug(r.slug)) continue;
    const before = new Set(next.stories.map((s) => s.id));
    next = ingest(next, [{
      slug: r.slug, name: r.story.name, topic: r.story.topic, domain: r.story.domain, region: r.story.region,
      country: iso2(r.story.country), startDate: isoDate(r.story.startDate),
      sighting: { at: r.story.proposedAt, source: 'migration', ref, confidence: num(r.story.confidence, 0.6), tier12: 0 },
    }], now);
    const story = next.stories.find((s) => !before.has(s.id));
    if (!story) continue; // merged into an existing story as one more sighting
    story.issue = r.issue;
    story.reason = r.reason;
    if ((r.action === 'fold' || r.action === 'duplicate') && isValidTrackerSlug(r.tracker)) {
      story.status = 'folded';
      story.fold = { tracker: r.tracker, score: 1, at: iso, runsSeen: r.action === 'fold' && r.hint !== false ? 0 : FOLD_HINT_RUNS };
    } else if (r.action === 'close') {
      story.status = 'expired';
      story.tombstoneUntil = new Date(now.getTime() + TOMBSTONE_DAYS * DAY_MS).toISOString();
      story.sightingsSinceTombstone = 0;
    }
  }
  return { ...next, updatedAt: iso };
}
