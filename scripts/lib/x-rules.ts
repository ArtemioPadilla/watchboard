/**
 * x-rules.ts — what X (Twitter) may post without a human, and in what order.
 *
 * X was suspended in April 2026 for "inauthentic behavior" after a run of
 * high-volume automated "BREAKING:" posts, and from then on it posted only
 * what a human approved in /social/ — which nobody did, so it posted nothing
 * (owner, 2026-12-15: "¿No podemos prender X y que sí funcione?").
 *
 * With the repository variable `X_AUTO_MODE=rules`, X takes the entries the
 * deterministic judge approved (PUBLISH, `auto` or `rules` approval) under
 * rules stricter than Bluesky's:
 *   - types: digest, data_viz, contested, cross_tracker (`autoTypes`); never
 *     `breaking` (fast single-source news is what got the account flagged)
 *     and never a thread (threads are self-replies);
 *   - English only; no mentions; no "BREAKING:"-style opener; no hashtags in
 *     the text, and the post carries at most `hashtag` (none by default);
 *   - never the same text as an X post of the last `duplicateDays` (30), no
 *     near-duplicate of the same tracker's X posts of the last
 *     `nearDuplicateDays` (7), one X post per tracker per day, the contested
 *     cap, and `findInconsistency` against X's own recent posts;
 *   - text only, at most 280 weighted characters (links weigh 23), fitted by
 *     dropping whole sentences, never by cutting one; the AI label when it fits;
 *   - at most `maxPerDay` (3) X posts per UTC day, `minGapHours` (3) apart,
 *     the best-ranked eligible entry first (judge score, source tiers of the
 *     tracker's recent events, tracker activity, freshness), and never past
 *     what budget.json has left.
 * A human approval (`approval: 'manual'`) skips the type/language/judge
 * rules — the human decided — but not the pace, the budget or the
 * exact-duplicate check. Light-scan alerts never reach X: they are not queue
 * entries, and this poster reads only the queue.
 *
 * Pure: the poster (scripts/post-social-queue.ts) supplies files, history,
 * budget, clock and tracker signals.
 */
import type { HistoryEntry, QueueEntry, TweetType, BudgetData } from '../social-types.js';
import { approvalOf, lastPostedAt, utcDay, type Approval, type DueItem, type QueueFile, type TrackedEntry } from './social-due.js';
import { isBlueskyPostId } from './social-budget.js';
import { xLabelLine, xLength, X_MAX_CHARS } from './social-disclosure.js';
import { fitWhole, findInconsistency, pipelineSpeak, pipelineSpeakReason, unverifiedEventProblem, CONTESTED_PER_DAY, CONTESTED_CAP_REASON, SOCIAL_LANGUAGE } from './social-judge.js';
import { hasDisclosure } from '../../src/lib/ai-disclosure.js';

// ── Configuration ──

export interface XRules {
  maxPerDay: number;
  minGapHours: number;
  autoTypes: TweetType[];
  /** The one hashtag an X post may carry, or null for none. */
  hashtag: string | null;
  duplicateDays: number;
  nearDuplicateDays: number;
  /** X's price of one text post (social-config.json `apiCosts.contentCreate`). */
  costPerPost: number;
}

/** Types X never posts by rules, whatever social-config.json says. */
export const NEVER_AUTO_ON_X: readonly TweetType[] = ['breaking', 'thread'];

export const DEFAULT_X_RULES: XRules = {
  maxPerDay: 3,
  minGapHours: 3,
  autoTypes: ['digest', 'data_viz', 'contested', 'cross_tracker'],
  hashtag: null,
  duplicateDays: 30,
  nearDuplicateDays: 7,
  costPerPost: 0.01,
};

interface ConfigLike {
  x?: Partial<XRules>;
  apiCosts?: { contentCreate?: number };
}

const positive = (n: unknown, fallback: number) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : fallback);

/** social-config.json `x` over the defaults; `breaking` and `thread` are never let through. */
export function xRulesFrom(config: ConfigLike): XRules {
  const x = config.x ?? {};
  const types = Array.isArray(x.autoTypes) ? x.autoTypes : DEFAULT_X_RULES.autoTypes;
  const tag = typeof x.hashtag === 'string' && x.hashtag.trim() ? x.hashtag.trim() : null;
  return {
    maxPerDay: Math.floor(positive(x.maxPerDay, DEFAULT_X_RULES.maxPerDay)),
    minGapHours: positive(x.minGapHours, DEFAULT_X_RULES.minGapHours),
    autoTypes: types.filter((t) => !NEVER_AUTO_ON_X.includes(t)),
    hashtag: tag && !tag.startsWith('#') ? `#${tag}` : tag,
    duplicateDays: positive(x.duplicateDays, DEFAULT_X_RULES.duplicateDays),
    nearDuplicateDays: positive(x.nearDuplicateDays, DEFAULT_X_RULES.nearDuplicateDays),
    costPerPost: positive(config.apiCosts?.contentCreate, DEFAULT_X_RULES.costPerPost),
  };
}

export type XMode = 'rules' | 'off';

/**
 * The one switch: `X_AUTO_MODE=rules`. Anything else is off (human
 * approvals only). `X_ALLOW_AUTO_APPROVED` is retired: it let every
 * auto-approved entry through in arrival order with none of the X rules, so
 * it is ignored, with a warning when still set.
 */
export function xModeFrom(env: Record<string, string | undefined>): { mode: XMode; warnings: string[] } {
  const warnings: string[] = [];
  const raw = (env.X_AUTO_MODE ?? '').trim();
  let mode: XMode = 'off';
  if (raw === 'rules') mode = 'rules';
  else if (raw !== '' && raw !== 'off') warnings.push(`X_AUTO_MODE=${raw} is not a mode (use "rules" or leave it unset) — X posts only human approvals`);
  if ((env.X_ALLOW_AUTO_APPROVED ?? '').trim() !== '') {
    warnings.push('X_ALLOW_AUTO_APPROVED is retired and ignored; X_AUTO_MODE=rules is the switch (docs/runbooks/secrets-and-variables.md, "X")');
  }
  return { mode, warnings };
}

// ── X history ──

/** Rows of history.json that are X posts (older rows have no `platform`; AT URIs are Bluesky). */
export function isXRecord(h: Pick<HistoryEntry, 'platform' | 'tweetId'>): boolean {
  return h.platform === 'x' || (!h.platform && !isBlueskyPostId(h.tweetId));
}

export function xHistory(history: readonly HistoryEntry[]): HistoryEntry[] {
  return history.filter(isXRecord);
}

/**
 * X posts published on `day` (UTC YYYY-MM-DD): history rows plus queue
 * entries whose `postedTo.x` is not in history (a save that failed), by id.
 */
export function xPostsOn(day: string, files: readonly QueueFile[], xHist: readonly HistoryEntry[]): { id: string; tracker: string; type: string }[] {
  const out = new Map<string, { id: string; tracker: string; type: string }>();
  for (const h of xHist) if ((h.publishedAt ?? '').slice(0, 10) === day) out.set(h.tweetId, { id: h.tweetId, tracker: h.tracker, type: h.type });
  for (const f of files) {
    for (const e of f.entries) {
      const p = e.postedTo?.x;
      if (p && p.at.slice(0, 10) === day && !out.has(p.id)) out.set(p.id, { id: p.id, tracker: e.tracker, type: e.type });
    }
  }
  return [...out.values()];
}

// ── Text ──

/**
 * X's weighted length, conservatively: social-disclosure's `xLength` (links
 * weigh 23) plus one more for every character X counts double (twitter-text:
 * everything outside Latin, general punctuation and a few symbols, so emoji
 * and CJK weigh 2). An emoji sequence is over-counted, never under-counted.
 */
export function xWeight(text: string): number {
  let extra = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const single = cp <= 0x10ff || (cp >= 0x2000 && cp <= 0x200d) || (cp >= 0x2010 && cp <= 0x201f) || (cp >= 0x2032 && cp <= 0x2037);
    if (!single) extra++;
  }
  return xLength(text) + extra;
}

export type ComposedX = { text: string; labelled: boolean; trimmed: boolean } | { problem: string };

/**
 * One X post: body, the AI label line when it fits, the hashtag (if any),
 * and the link last. The label carries no link of its own: X drew every
 * card from it (the methodology page) instead of the event page (2026-12-17).
 * The whole body is kept when it fits (with the label if that fits too);
 * otherwise whole sentences are dropped from the end, the label kept if
 * possible. A body whose first sentence does not fit is refused: X never gets
 * a sentence or a word cut in the middle.
 */
export function composeX(parts: { body: string; link: string; lang?: string; hashtag?: string | null }): ComposedX {
  const body = parts.body.trim();
  if (!body) return { problem: 'empty text' };
  // The link goes last, so X renders its card (from the page's og:image) under the post.
  const tail = `${parts.hashtag ? `\n\n${parts.hashtag}` : ''}\n\n${parts.link}`;
  const label = hasDisclosure(body) ? null : xLabelLine(parts.lang);
  const build = (b: string, withLabel: boolean) => `${b}${withLabel && label ? `\n${label}` : ''}${tail}`;
  const fits = (s: string) => xWeight(s) <= X_MAX_CHARS;

  if (label && fits(build(body, true))) return { text: build(body, true), labelled: true, trimmed: false };
  if (fits(build(body, false))) return { text: build(body, false), labelled: false, trimmed: false };
  for (const withLabel of label ? [true, false] : [false]) {
    let budget = X_MAX_CHARS - xWeight(build('', withLabel));
    while (budget > 0) {
      const cand = fitWhole(body, budget);
      if (cand.endsWith('…') && !body.endsWith('…')) break; // only a cut word would fit
      if (fits(build(cand, withLabel))) return { text: build(cand, withLabel), labelled: withLabel && !!label, trimmed: true };
      budget -= 4;
    }
  }
  return { problem: `the first sentence does not fit X's ${X_MAX_CHARS} characters with the link, and X never gets a sentence cut` };
}

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'were', 'has', 'have', 'its', 'into', 'over', 'after', 'since']);

/** Lower case, no links, no hashtags, no AI label, punctuation as spaces. */
export function normalizeForDuplicates(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, ' ')
    .split('\n').filter((l) => !hasDisclosure(l)).join(' ')
    .toLowerCase()
    .normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function words(text: string): Set<string> {
  return new Set(normalizeForDuplicates(text).split(' ').filter((w) => w.length >= 3 && !STOP.has(w)));
}

/** Share of distinct words two posts have in common (Jaccard). */
export function wordOverlap(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (A.size === 0 || B.size === 0) return 0;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common / (A.size + B.size - common);
}

/** Two posts of the same tracker this alike are the same post twice. */
export const NEAR_DUPLICATE_OVERLAP = 0.6;

const DAY_MS = 86_400_000;

/** The same text as an X post of the last `duplicateDays`. Applies to every X post. */
export function exactDuplicate(text: string, xHist: readonly HistoryEntry[], now: Date, rules: XRules): string | null {
  const from = now.getTime() - rules.duplicateDays * DAY_MS;
  const mine = normalizeForDuplicates(text);
  for (const h of xHist) {
    const t = Date.parse(h.publishedAt);
    if (Number.isNaN(t) || t < from) continue;
    if (normalizeForDuplicates(h.text ?? '') === mine) return `same text as the X post of ${h.publishedAt.slice(0, 10)}`;
  }
  return null;
}

/** A near-duplicate, a repeat or a contradiction of the same tracker's recent X posts. */
export function nearDuplicate(entry: Pick<QueueEntry, 'tracker' | 'text'>, xHist: readonly HistoryEntry[], now: Date, rules: XRules): string | null {
  const from = now.getTime() - rules.nearDuplicateDays * DAY_MS;
  const recent = xHist.filter((h) => {
    const t = Date.parse(h.publishedAt);
    return h.tracker === entry.tracker && !Number.isNaN(t) && t >= from && t < now.getTime();
  });
  for (const h of recent) {
    const overlap = wordOverlap(entry.text, h.text ?? '');
    if (overlap >= NEAR_DUPLICATE_OVERLAP) {
      return `near-duplicate of the ${h.tracker} X post of ${h.publishedAt.slice(0, 10)} (${Math.round(overlap * 100)}% same words)`;
    }
  }
  return findInconsistency({ tracker: entry.tracker, text: entry.text }, recent.map((h) => ({ ...h, lang: h.lang ?? SOCIAL_LANGUAGE })), now);
}

const MENTION = /(^|[^\w@])@[A-Za-z0-9_]{1,15}\b/;
const ALERT_OPENER = /^\W*(?:breaking|urgent|just in|alert)\b/i;
const BODY_HASHTAG = /(^|\s)#[\p{L}\p{N}_]+/u;

export interface RuleContext {
  now: Date;
  xHist: readonly HistoryEntry[];
  rules: XRules;
  autoApproveThreshold: number;
  /** Trackers and types X posted today. */
  today: readonly { tracker: string; type: string }[];
  /** Event-page paths of events marked unverified (social-judge unverifiedEventProblem). */
  unverifiedEvents?: ReadonlySet<string>;
}

/**
 * Why X must not post this entry by rules, or null. For entries the judge
 * approved (`auto` or `rules`); a human approval is checked by
 * `exactDuplicate` only.
 */
export function xRuleProblem(entry: TrackedEntry, ctx: RuleContext): string | null {
  const { rules } = ctx;
  if (NEVER_AUTO_ON_X.includes(entry.type) || !rules.autoTypes.includes(entry.type)) {
    return entry.type === 'breaking'
      ? 'type breaking is never posted on X by rules (fast single-source news is what got the account suspended)'
      : `type ${entry.type} is not posted on X by rules (X takes ${rules.autoTypes.join(', ')})`;
  }
  if (entry.lang !== SOCIAL_LANGUAGE) return 'X is English only';
  if (entry.threadTweets && entry.threadTweets.length > 0) return 'a thread posts as replies; X by rules posts single posts only';
  const j = entry.judge;
  if (!j || j.method !== 'rules') return 'not judged by the rules judge';
  if (j.verdict !== 'PUBLISH') return `judge verdict ${j.verdict}`;
  if (!(j.score >= ctx.autoApproveThreshold)) return `judge score ${j.score} below ${ctx.autoApproveThreshold}`;
  if (MENTION.test(entry.text)) return 'mentions an account (X by rules never mentions or replies)';
  if (ALERT_OPENER.test(entry.text)) return 'opens like a BREAKING alert';
  // A PUBLISH from before the judge checked pipeline wording (#656).
  const speak = pipelineSpeak(entry.text);
  if (speak) return pipelineSpeakReason(speak);
  const unverified = unverifiedEventProblem(entry, ctx.unverifiedEvents, { x: true });
  if (unverified) return unverified;
  if (BODY_HASHTAG.test(entry.text)) return 'the text carries hashtags (X posts carry at most one, added by the poster)';
  if (ctx.today.some((p) => p.tracker === entry.tracker)) return `${entry.tracker} already had an X post today`;
  if (entry.type === 'contested' && ctx.today.filter((p) => p.type === 'contested').length >= CONTESTED_PER_DAY) return CONTESTED_CAP_REASON;
  return exactDuplicate(entry.text, ctx.xHist, ctx.now, rules) ?? nearDuplicate(entry, ctx.xHist, ctx.now, rules);
}

// ── Ranking ──

export interface XSignals {
  /** Activity index 0-100 (src/lib/activity-index.ts), null when unknown. */
  activity: number | null;
  /** Mean best source tier (1-4) of the tracker's events of the last 7 days, null when none. */
  meanTier: number | null;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Weights of the ranking; they sum to 100. */
export const X_RANK_WEIGHTS = { judge: 40, tier: 25, activity: 25, freshness: 10 } as const;
/** Freshness reaches 0 at the catch-up window (26 h after the slot). */
const FRESH_HOURS = 26;

/**
 * Which eligible entry X posts first: judge score, the tracker's recent
 * source tiers (tier 1 best), its activity, and how fresh the slot is. An
 * unknown tier or activity counts as middling, not as zero.
 */
export function rankX(entry: Pick<QueueEntry, 'judge' | 'publishAt'>, s: XSignals, now: Date): number {
  const judge = clamp01(Number(entry.judge?.score) || 0);
  const tier = s.meanTier === null ? 1 / 3 : clamp01((4 - s.meanTier) / 3);
  const activity = s.activity === null ? 0.3 : clamp01(s.activity / 100);
  const ageH = (now.getTime() - Date.parse(entry.publishAt)) / 3_600_000;
  const fresh = Number.isFinite(ageH) ? clamp01(1 - ageH / FRESH_HOURS) : 0;
  const w = X_RANK_WEIGHTS;
  return Math.round((w.judge * judge + w.tier * tier + w.activity * activity + w.freshness * fresh) * 10) / 10;
}

// ── The plan for one run ──

export type XVerdict = 'post' | 'wait' | 'skip';

export interface XDecision<E extends TrackedEntry = TrackedEntry> {
  item: DueItem<E>;
  approval: Approval | null;
  verdict: XVerdict;
  reason: string;
  score: number | null;
  /** The post(s) X would get: one text, or a human-approved thread. */
  texts?: string[];
  cost?: number;
}

export interface PlanContext {
  now: Date;
  files: readonly QueueFile[];
  history: readonly HistoryEntry[];
  budget: Pick<BudgetData, 'remaining'>;
  rules: XRules;
  autoApproveThreshold: number;
  signals: (tracker: string) => XSignals;
  /** The entry's link as X gets it (the event page when there is one, utm_source=x). */
  linkFor: (entry: TrackedEntry) => string;
  /** Event-page paths of events marked unverified. */
  unverifiedEvents?: ReadonlySet<string>;
}

/** A human-approved thread's last post: text, the AI label when it fits, the link last. */
export function threadTail(text: string, link: string, lang?: string): string {
  const label = hasDisclosure(text) ? null : xLabelLine(lang);
  const labelled = `${text}${label ? `\n${label}` : ''}\n\n${link}`;
  return xWeight(labelled) <= X_MAX_CHARS ? labelled : `${text}\n\n${link}`;
}

const hhmm = (t: number) => new Date(t).toISOString().slice(11, 16);

/**
 * Decide this run: every due entry gets `post`, `wait` or `skip` with the
 * reason. At most one `post` — X posts are `minGapHours` apart and a run
 * lasts seconds. Human approvals go first (oldest slot first), then the
 * judge's approvals by rank.
 */
export function planX<E extends TrackedEntry>(due: readonly DueItem<E>[], ctx: PlanContext): XDecision<E>[] {
  const { now, rules } = ctx;
  const xHist = xHistory(ctx.history);
  const today = xPostsOn(utcDay(now), ctx.files, xHist);
  const ruleCtx: RuleContext = { now, xHist, rules, autoApproveThreshold: ctx.autoApproveThreshold, today, unverifiedEvents: ctx.unverifiedEvents };

  const decided: XDecision<E>[] = [];
  const eligible: XDecision<E>[] = [];
  for (const item of due) {
    const e = item.entry;
    const approval = approvalOf(e);
    const human = approval === 'manual';
    const problem = human ? exactDuplicate(e.text, xHist, now, rules) : xRuleProblem(e, ruleCtx);
    if (problem) {
      decided.push({ item, approval, verdict: 'skip', reason: problem, score: null });
      continue;
    }
    const link = ctx.linkFor(e);
    let texts: string[];
    if (e.threadTweets && e.threadTweets.length > 0) {
      // Human-approved thread only (xRuleProblem refuses threads); the label on its last post.
      texts = e.threadTweets.map((t, i, all) => (i === all.length - 1 ? threadTail(t, link, e.lang) : t));
    } else {
      const c = composeX({ body: e.text, link, lang: e.lang, hashtag: rules.hashtag });
      if ('problem' in c) {
        decided.push({ item, approval, verdict: 'skip', reason: c.problem, score: null });
        continue;
      }
      texts = [c.text];
    }
    const score = human ? null : rankX(e, ctx.signals(e.tracker), now);
    eligible.push({ item, approval, verdict: 'wait', reason: '', score, texts, cost: Math.round(texts.length * rules.costPerPost * 100) / 100 });
  }

  eligible.sort((a, b) => {
    const ha = a.approval === 'manual' ? 0 : 1;
    const hb = b.approval === 'manual' ? 0 : 1;
    if (ha !== hb) return ha - hb;
    if (ha === 0) return Date.parse(a.item.entry.publishAt) - Date.parse(b.item.entry.publishAt);
    if ((b.score ?? 0) !== (a.score ?? 0)) return (b.score ?? 0) - (a.score ?? 0);
    return Date.parse(b.item.entry.publishAt) - Date.parse(a.item.entry.publishAt);
  });

  const last = lastPostedAt(ctx.files, xHist.map((h) => ({ ...h, platform: 'x' })), 'x');
  const gapMs = rules.minGapHours * 3_600_000;
  let blocked: string | null = null;
  if (today.length >= rules.maxPerDay) blocked = `daily cap reached (${today.length} of ${rules.maxPerDay} X posts today)`;
  else if (last !== null && now.getTime() - last < gapMs) blocked = `last X post at ${hhmm(last)} UTC; the next one no earlier than ${hhmm(last + gapMs)} UTC (${rules.minGapHours} h apart)`;

  let chosen = false;
  for (const d of eligible) {
    if (blocked) { d.reason = blocked; continue; }
    if (chosen) { d.reason = `one X post per run, ${rules.minGapHours} h apart; a better-ranked entry goes first`; continue; }
    if (!(ctx.budget.remaining + 1e-9 >= (d.cost ?? rules.costPerPost))) {
      d.verdict = 'skip';
      d.reason = `X budget: $${Number(ctx.budget.remaining).toFixed(2)} left, this post costs $${(d.cost ?? rules.costPerPost).toFixed(2)}`;
      continue;
    }
    d.verdict = 'post';
    d.reason = d.approval === 'manual' ? 'approved by a human in /social/' : `best-ranked of ${eligible.length} eligible`;
    chosen = true;
  }
  return [...eligible, ...decided];
}
