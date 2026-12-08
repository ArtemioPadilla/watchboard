/**
 * social-judge.ts — the social queue's judge, without the model grading itself.
 *
 * Until 2026-12 the "judge" was a self-assessment written by the same model,
 * in the same call, as the post it judged (generate-social-queue.ts). In 374
 * entries it never returned KILL or HOLD, its scores sat in a 0.25-wide band,
 * and its verdict followed the post type rather than the content (audit
 * 2026-12, SC-04 / subsistemas S4, prompts-ia R11). What actually kept bad
 * posts out was the hard rule on failed fact checks.
 *
 * This module is the judge now, and it is deterministic:
 *   - every figure in the post must appear in the tracker data the post was
 *     written from (today's digest, KPIs, recent events, claims, casualties,
 *     economy). A figure that does not is "unverifiable" and sends the post
 *     to a human (REVIEW) — that is the data-driven REVIEW the old judge never
 *     produced;
 *   - an unknown tracker or a link off the site goes to REVIEW;
 *   - a language or type the config does not allow, or a post over X's 280,
 *     is KILL.
 * `score` is the share of figures found in the data (1 when there are none).
 * The model's self-assessment is kept in `selfAssessment`, for the record, and
 * can only make the outcome stricter: its KILL, HOLD or a failed fact check
 * still count, its PUBLISH never overrides a rule.
 *
 * Also here: which digests are hollow ("no new events, only meta refreshed"),
 * so they never reach the prompt, and the post-processing that turns the
 * model's raw JSON into queue entries (moved out of an inline `node -e` in
 * update-data.yml, which also let a status written by the model stand).
 */
import { randomUUID } from 'node:crypto';
import type {
  FactCheck, JudgeAssessment, QueueEntry, QueueStatus, SocialConfig, TweetType, Verdict,
} from '../social-types.js';
import { estimateCost, twitterWeightedLength } from '../social-types.js';
import { stripUtm } from './social-links.js';

// ── Hollow digests ──

export interface DigestLike {
  summary?: string;
  sectionsUpdated?: string[];
}

/** Sections whose update means something happened (meta is a timestamp). */
const NEWS_SECTIONS = /^(events|timeline|map-points|map-lines|strike-targets|retaliation|casualties|claims|political|econ|assets)$/;

/** A first sentence that says the run found nothing. */
const NOTHING_FOUND = /^(no new|no verifi|nightly review[^.]*found no|searches?[^.]*(found|turned up|returned) no(thing)?)/i;

/**
 * 72% of nightly digests in November said "no new events" (prompts-ia §2).
 * A digest is hollow when no section but meta changed, or when it opens by
 * saying nothing was found and no news section changed (KPIs alone, such as a
 * days-since counter, are not news).
 */
export function isHollowDigest(d: DigestLike | null | undefined): boolean {
  if (!d || !d.summary || !d.summary.trim()) return true;
  const sections = (d.sectionsUpdated ?? []).filter((s) => s && s !== 'meta');
  if (sections.length === 0) return true;
  const hasNews = sections.some((s) => NEWS_SECTIONS.test(s));
  return !hasNews && NOTHING_FOUND.test(d.summary.trim());
}

// ── Figures ──

const FIGURE = /\d[\d,.]*\d|\d/g;

/** Comparable forms of one numeric token (English and Spanish separators). */
function variants(token: string): string[] {
  const out = new Set<string>();
  const t = token.replace(/[.,]$/, '');
  out.add(t.replace(/,/g, '')); // 12,484 → 12484 ; 6.7 → 6.7
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) out.add(t.replace(/\./g, '')); // es 12.484
  if (/^\d+,\d{1,2}$/.test(t)) out.add(t.replace(',', '.')); // es 6,7
  return [...out].map((v) => (v.includes('.') ? String(Number(v)) : v.replace(/^0+(?=\d)/, '')));
}

/**
 * The figures a post asserts: numbers of 10 or more, any decimal, and any
 * number followed by % — small integers are mostly dates and ordinals
 * ("Dec 3", "3 commanders" spelled "three" in the source). Hashtags and URLs
 * are not claims.
 */
export function extractFigures(text: string): string[] {
  const clean = text.replace(/https?:\/\/\S+/g, ' ').replace(/#\w+/g, ' ');
  const found: string[] = [];
  for (const m of clean.matchAll(FIGURE)) {
    const raw = m[0].replace(/[.,]$/, '');
    const after = clean.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 2);
    const isPercent = after.trimStart().startsWith('%');
    const v = variants(raw);
    const n = Number(v[0]);
    if (!isPercent && Number.isInteger(n) && n < 10 && !raw.includes('.') && !raw.includes(',')) continue;
    if (!found.includes(raw)) found.push(raw);
  }
  return found;
}

/** Every comparable figure in a body of text. */
export function figureSet(text: string): Set<string> {
  const set = new Set<string>();
  for (const m of text.matchAll(FIGURE)) for (const v of variants(m[0])) set.add(v);
  return set;
}

export function isGrounded(figure: string, data: Set<string>): boolean {
  return variants(figure).some((v) => data.has(v));
}

// ── Judge ──

export interface JudgeContext {
  /** Tracker slug → the text its posts may draw figures from. */
  grounding: ReadonlyMap<string, string>;
  config: Pick<SocialConfig, 'baseUrl' | 'languages' | 'tweetTypes'>;
}

export type DraftForJudge = Pick<QueueEntry, 'type' | 'tracker' | 'lang' | 'text' | 'link' | 'hashtags' | 'threadTweets'> & {
  judge?: Partial<JudgeAssessment> | null;
};

const RANK: Record<Verdict, number> = { PUBLISH: 0, REVIEW: 1, HOLD: 2, KILL: 3 };
const stricter = (a: Verdict, b: Verdict): Verdict => (RANK[a] >= RANK[b] ? a : b);

function postedParts(e: DraftForJudge): string[] {
  if (e.threadTweets && e.threadTweets.length > 0) {
    return e.threadTweets.map((t, i, all) => (i === all.length - 1 ? `${t}\n\n${e.link}` : t));
  }
  return [`${e.text}\n\n${e.link}\n\n${(e.hashtags ?? []).join(' ')}`];
}

export function judgeEntry(e: DraftForJudge, ctx: JudgeContext): JudgeAssessment {
  let verdict: Verdict = 'PUBLISH';
  const reasons: string[] = [];
  const raise = (v: Verdict, why: string) => { verdict = stricter(verdict, v); reasons.push(why); };

  if (!ctx.config.languages.includes(e.lang)) raise('KILL', `language "${e.lang}" is not one of ${ctx.config.languages.join('/')}`);
  if (!(ctx.config.tweetTypes as string[]).includes(e.type)) raise('KILL', `type "${e.type}" is not allowed`);
  postedParts(e).forEach((part, i, all) => {
    const w = twitterWeightedLength(part);
    if (w > 280) raise('KILL', `${all.length > 1 ? `thread part ${i + 1}` : 'post'} is ${w}/280 characters`);
  });

  const data = ctx.grounding.get(e.tracker);
  if (data === undefined) raise('REVIEW', `tracker "${e.tracker}" is not a known tracker`);
  const base = ctx.config.baseUrl.replace(/\/$/, '');
  if (!e.link || !(e.link === base || e.link.startsWith(`${base}/`))) raise('REVIEW', `link is not on ${base}`);

  const body = [e.text, ...(e.threadTweets ?? [])].join('\n');
  const figures = extractFigures(body);
  const set = figureSet(data ?? '');
  const factChecks: FactCheck[] = figures.map((f) => ({
    claim: f,
    status: isGrounded(f, set) ? 'verified' : 'unverifiable',
    source: isGrounded(f, set) ? `${e.tracker} data` : `not found in ${e.tracker} data`,
  }));
  const missing = factChecks.filter((c) => c.status !== 'verified').map((c) => c.claim);
  if (missing.length > 0) raise('REVIEW', `figure${missing.length > 1 ? 's' : ''} not in the tracker data: ${missing.join(', ')}`);

  // The model's self-assessment can only make it stricter.
  const self = e.judge ?? null;
  if (self) {
    if ((self.factChecks ?? []).some((c) => c?.status === 'failed')) raise('KILL', 'the model flagged one of its own claims as failed');
    if (self.verdict === 'KILL') raise('KILL', 'the model rejected its own post');
    else if (self.verdict === 'HOLD') raise('HOLD', 'the model asked to hold it');
    else if (self.verdict === 'REVIEW') raise('REVIEW', 'the model asked for review');
  }

  const score = figures.length === 0 ? 1 : Math.round(((figures.length - missing.length) / figures.length) * 100) / 100;
  const comment = reasons.length > 0
    ? reasons.join('; ')
    : figures.length > 0
      ? `All ${figures.length} figure${figures.length > 1 ? 's' : ''} found in the ${e.tracker} data.`
      : 'No figures to check; rules passed.';

  return {
    method: 'rules',
    score,
    verdict,
    comment,
    factChecks,
    ...(self ? {
      selfAssessment: {
        score: typeof self.score === 'number' ? self.score : undefined,
        verdict: self.verdict,
        comment: self.comment,
        factChecks: self.factChecks,
      },
    } : {}),
  };
}

/**
 * The four data-derived types assert a disputed or frozen figure, so a wrong
 * one is worse than a dull one: they never auto-approve.
 */
export const NEEDS_REVIEW_TYPES: readonly TweetType[] = ['contested', 'stale_data', 'escalation', 'cross_tracker'];

export function assignStatus(type: TweetType, judge: JudgeAssessment, autoApproveThreshold: number): QueueStatus {
  if (judge.verdict === 'KILL') return 'rejected';
  if (judge.verdict === 'HOLD') return 'held';
  if (judge.verdict === 'REVIEW') return 'pending_review';
  if (NEEDS_REVIEW_TYPES.includes(type)) return 'pending_review';
  return judge.score >= autoApproveThreshold ? 'auto_approved' : 'pending_review';
}

// ── Post-processing of the model's raw output ──

export interface PostprocessOptions extends JudgeContext {
  today: string;
  config: SocialConfig;
  newId?: () => string;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Raw model output → queue entries. Never trusts what the model says about
 * state: `status`, `approval`, `postedTo`, `tweetId`, `postedAt` are reset,
 * and `judge` is recomputed by judgeEntry() with the model's version kept as
 * `selfAssessment`.
 */
export function postprocessEntries(raw: unknown[], opts: PostprocessOptions): QueueEntry[] {
  const { today, config } = opts;
  const slots = config.scheduling.slots;
  const newId = opts.newId ?? randomUUID;
  const out: QueueEntry[] = [];
  let slotIdx = 0;

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (r.platform && r.platform !== 'twitter' && r.platform !== 'x') continue;
    if (!r.tracker && typeof r.trackerSlug === 'string') r.tracker = r.trackerSlug;
    if (typeof r.text !== 'string' || typeof r.tracker !== 'string') continue;

    let publishAt = typeof r.publishAt === 'string' ? r.publishAt : '';
    if (!publishAt || Number.isNaN(new Date(publishAt).getTime())) {
      publishAt = `${today}T${slots[slotIdx % slots.length]}:00Z`;
      slotIdx++;
    }

    const hashtags = (Array.isArray(r.hashtags) ? r.hashtags : [])
      .filter((h): h is string => typeof h === 'string' && h.trim() !== '')
      .map((h) => (h.startsWith('#') ? h : `#${h}`));
    const link = stripUtm(typeof r.link === 'string' ? r.link : '');
    // The poster appends the link: any URL of this site in the text is a duplicate.
    const site = escapeRe(config.baseUrl.replace(/\/$/, ''));
    let text = r.text.replace(new RegExp(`${site}(/\\S*)?`, 'g'), '');
    for (const tag of hashtags) text = text.replace(new RegExp(`\\s*${escapeRe(tag)}\\b\\s*`, 'g'), ' ');
    text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();

    const threadTweets = Array.isArray(r.threadTweets) && r.threadTweets.length > 0
      ? r.threadTweets.filter((t): t is string => typeof t === 'string')
      : null;

    const draft = {
      type: r.type as TweetType,
      tracker: r.tracker,
      lang: typeof r.lang === 'string' ? r.lang : '',
      text,
      link,
      hashtags,
      threadTweets,
      judge: (r.judge && typeof r.judge === 'object' ? r.judge : null) as Partial<JudgeAssessment> | null,
    };
    const judge = judgeEntry(draft, opts);
    const image = typeof r.image === 'string' && r.image ? r.image : null;

    const entry: QueueEntry = {
      id: newId(),
      type: draft.type,
      voice: 'analyst',
      tracker: draft.tracker,
      lang: draft.lang,
      text,
      hashtags,
      link,
      image,
      memegenUrl: null,
      publishAt,
      status: assignStatus(draft.type, judge, config.judge.autoApproveThreshold),
      estimatedCost: 0,
      judge,
      threadTweets,
      tweetId: null,
      postedAt: null,
    };
    entry.estimatedCost = estimateCost(entry, config);
    out.push(entry);
  }
  return out;
}

/**
 * Merge new entries into what a day's file already holds (main's copy and the
 * working tree's, e.g. the weekly thread on Sundays). Entries keep their state;
 * duplicates by id collapse to one, and an incoming entry replaces an existing
 * one with the same id.
 */
export function mergeQueue<T extends { id?: string }>(existing: readonly T[], incoming: readonly T[]): T[] {
  const seen = new Set<string>();
  const kept: T[] = [];
  const incomingIds = new Set(incoming.map((e) => e.id).filter(Boolean) as string[]);
  for (const e of existing) {
    if (!e || !e.id || seen.has(e.id) || incomingIds.has(e.id)) continue;
    seen.add(e.id);
    kept.push(e);
  }
  return [...kept, ...incoming];
}
