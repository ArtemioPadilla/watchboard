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
 * Since 2026-12-15 nothing waits for a human (owner decision O5): PUBLISH
 * is posted on Bluesky by rules, anything else is closed as `dropped` (or
 * `rejected` for KILL) with the reason, and the types that used to wait for a
 * human (contested, stale_data, escalation, cross_tracker) are approved for
 * Bluesky only (`approval: 'rules'`; X keeps its human gate). Contested posts
 * have their own rules (each side attributed, no adjudication, one a day);
 * social is English-only; and at post time a figure that contradicts or merely
 * repeats a recent post of the same tracker keeps the post off the feed
 * (`blueskyPostGate`).
 *
 * Spanish (2026-12-15): `lang: 'es'` entries are for the SEPARATE Spanish
 * Bluesky account (`bluesky_es`) and exist only while it is configured
 * (`spanish` in JudgeContext / PostprocessOptions). The same rules apply to
 * them — figures in the data, contested rules, one contested post a day and
 * consistency with recent posts — counted per account. The English account
 * and X never take them, and the Spanish account takes nothing else.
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
import type { Approval } from './social-due.js';
import { estimateCost, twitterWeightedLength } from '../social-types.js';
import { stripUtm, toSpanishLink } from './social-links.js';
import { labelLine } from './social-disclosure.js';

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
  /** When the judge runs; with the entry's `publishAt`, dates a `breaking` post (staleBreaking). */
  now?: Date;
  config: Pick<SocialConfig, 'baseUrl' | 'languages' | 'tweetTypes'>;
  /** The Spanish Bluesky account is configured: `lang: 'es'` entries are allowed. */
  spanish?: boolean;
  /** Event-page paths (`/<tracker>/events/<slug>/`) of events marked unverified (unverifiedEventProblem). */
  unverifiedEvents?: ReadonlySet<string>;
}

export type DraftForJudge = Pick<QueueEntry, 'type' | 'tracker' | 'lang' | 'text' | 'link' | 'hashtags' | 'threadTweets'> & {
  judge?: Partial<JudgeAssessment> | null;
  publishAt?: string;
  /** The link the model wrote, before a Spanish post's link became the /es/ dashboard. */
  eventLink?: string;
};

// ── Freshness of breaking posts ──

/**
 * A `breaking` post may go out at most this long after the end of the day
 * of the event it links. In the week to 2026-12-19 the median event linked
 * by a queue entry was 1.9 days old at its slot and the oldest 6.9 days;
 * "breaking" posts went out about events of Dec 12-14 on Dec 16-18.
 */
export const BREAKING_MAX_AGE_HOURS = 36;

/** The event date in an event-page link (`/<tracker>/events/YYYY-MM-DD-<id>`), or null. */
export function eventDateOfLink(link: string | undefined | null): string | null {
  const m = /\/events\/(\d{4}-\d{2}-\d{2})-/.exec(link ?? '');
  return m && !Number.isNaN(Date.parse(`${m[1]}T00:00:00Z`)) ? m[1] : null;
}

/** Why a `breaking` entry that links no event page is not posted. */
export const UNDATED_BREAKING_REASON =
  'breaking post without an event page link: its event cannot be dated, so it cannot go out as breaking (link the event, or write a digest)';

/**
 * Why a `breaking` entry is too old to post at `at`, or null. Measured from
 * the END of the linked event's day (the event may have happened at 23:59),
 * so an event of Dec 17 may still go out as breaking until Dec 19 12:00 UTC.
 * A `breaking` entry that links a dashboard cannot be dated, and escaped this
 * check and the per-event dedupe: the Spanish post about the ECB's decision
 * of Dec 17 went out at 20:18 on Dec 19 linking /es/european-union/ (2026-12-19
 * audit, round 2). It is refused. Entries of other types are not dated here.
 */
export function staleBreaking(entry: { type: string; link?: string | null }, at: Date): string | null {
  if (entry.type !== 'breaking') return null;
  const date = eventDateOfLink(entry.link);
  if (!date) return UNDATED_BREAKING_REASON;
  const hours = (at.getTime() - (Date.parse(`${date}T00:00:00Z`) + 86_400_000)) / 3_600_000;
  if (hours <= BREAKING_MAX_AGE_HOURS) return null;
  const days = Math.round(((at.getTime() - Date.parse(`${date}T00:00:00Z`)) / 86_400_000) * 10) / 10;
  return `breaking post about an event of ${date}, ${days} days old at ${at.toISOString().slice(0, 16)}Z (breaking allows ${BREAKING_MAX_AGE_HOURS} h after the event's day)`;
}

// ── Pipeline speak ──

/**
 * How the pipeline talks to itself, not to readers: "according to an event
 * logged on Dec 15", "Watchboard lists the deportation figure…" (posted on
 * 2026-12-16 and queued again on 2026-12-19/20). Saying that something is
 * unverified, or citing the tracker's day count, is not this: "Watchboard
 * marks it unverified" stays.
 */
const PIPELINE_SPEAK: ReadonlyArray<RegExp> = [
  /\b(?:event|entry)\s+(?:logged|recorded|filed)\b/i,
  /\baccording to (?:the|an|a|its) (?:event|entry|log|tracker)\b/i,
  /\bWatchboard(?:'s|’s)? (?:lists|listed|logs|logged|records|recorded|counts|counted|tracks|tracked|shows|notes|noted|has (?:logged|recorded|listed))\b/i,
  /\b(?:the|this) tracker (?:records|recorded|lists|listed|logs|logged|shows|notes|data)\b/i,
  /\b(?:evento|registro) registrad[oa]\b/i,
  /\bseg[uú]n (?:el|un) (?:evento|registro)\b/i,
  /\bWatchboard (?:registra|registró|lista|cuenta|contabiliza|muestra)\b/i,
];

/** The pipeline phrase in a post, or null. */
export function pipelineSpeak(text: string): string | null {
  for (const re of PIPELINE_SPEAK) {
    const m = re.exec(text);
    if (m) return m[0];
  }
  return null;
}

// ── Unverified events ──

/** The post itself says the event is unverified. */
export const SAYS_UNVERIFIED = /\b(?:unverified|not (?:yet )?(?:independently )?verified|unconfirmed|not (?:yet )?confirmed|sin verificar|no verificad[oa]s?|sin confirmar|no confirmad[oa]s?)\b/i;

/** The path of an event-page link (`/<tracker>/events/<slug>/`, trailing slash), or null. */
export function eventPagePath(link: string | undefined | null): string | null {
  if (!link) return null;
  let url: URL;
  try {
    url = new URL(link, 'https://watchboard.dev');
  } catch {
    return null;
  }
  const m = /^(?:\/[a-z]{2})?(\/[^/]+\/events\/[^/]+)\/?$/.exec(url.pathname);
  return m ? `${m[1]}/` : null;
}

/**
 * Why this post must not go out about the event it links, or null. The event
 * page carries an "Unverified" badge (`status: 'unverified'`,
 * scripts/mark-unverified-events.ts): 24 of 53 posts with an event link from
 * Dec 12 to 20 linked one, some sourced only to an aggregator, and went out
 * as fact (2026-12-19 audit, round 2). X never posts one by rules; Bluesky
 * posts one only when the text says it is unverified.
 */
export function unverifiedEventProblem(
  entry: { text: string; threadTweets?: string[] | null; link?: string | null },
  unverified: ReadonlySet<string> | undefined,
  opts: { x?: boolean } = {},
): string | null {
  const path = unverified && unverified.size > 0 ? eventPagePath(entry.link) : null;
  if (!path || !unverified!.has(path)) return null;
  if (opts.x) return `links an event marked unverified (${path}); X never posts one by rules`;
  const text = [entry.text, ...(entry.threadTweets ?? [])].join('\n');
  if (SAYS_UNVERIFIED.test(text)) return null;
  return `links an event marked unverified (${path}) and the post does not say so`;
}

/** Why a post with pipeline wording is not posted. */
export function pipelineSpeakReason(phrase: string): string {
  return `pipeline wording ("${phrase}"): say who reported it, not what Watchboard logged`;
}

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

  const languages = ctx.spanish ? [...ctx.config.languages, SPANISH_LANGUAGE] : ctx.config.languages;
  if (!languages.includes(e.lang)) raise('KILL', `language "${e.lang}" is not one of ${languages.join('/')}`);
  if (!(ctx.config.tweetTypes as string[]).includes(e.type)) raise('KILL', `type "${e.type}" is not allowed`);
  // English entries may go to X (280, weighted); Spanish ones only to the
  // Spanish Bluesky account, whose limit is 300 graphemes.
  postedParts(e).forEach((part, i, all) => {
    const spanishOnly = e.lang === SPANISH_LANGUAGE;
    const [w, max] = spanishOnly ? [graphemeCount(part), BLUESKY_MAX] : [twitterWeightedLength(part), 280];
    if (w > max) raise('KILL', `${all.length > 1 ? `thread part ${i + 1}` : 'post'} is ${w}/${max} characters`);
  });

  const at = [ctx.now?.getTime(), e.publishAt ? Date.parse(e.publishAt) : NaN].filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
  if (at.length > 0) {
    const stale = staleBreaking({ type: e.type, link: e.eventLink || e.link }, new Date(Math.max(...at)));
    if (stale) raise('KILL', stale);
  }
  const speak = pipelineSpeak([e.text, ...(e.threadTweets ?? [])].join('\n'));
  if (speak) raise('REVIEW', pipelineSpeakReason(speak));
  const unverified = unverifiedEventProblem({ ...e, link: e.eventLink ?? e.link }, ctx.unverifiedEvents);
  if (unverified) raise('KILL', unverified);

  if (!e.threadTweets || e.threadTweets.length === 0) {
    const first = firstSentence(e.text);
    const n = graphemeCount(first);
    const room = blueskyBodyBudget(e.link, e.lang);
    if (n > room) raise('KILL', `first sentence is ${n} characters; Bluesky can show ${room} next to the link and the AI label, and never cuts a sentence`);
  }

  const data = ctx.grounding.get(e.tracker);
  if (data === undefined) raise('REVIEW', `tracker "${e.tracker}" is not a known tracker`);
  if (e.type === 'contested') {
    // Checked on what Bluesky will show: a long post loses its last
    // sentences there, and with them possibly one side of the dispute.
    const shown = e.threadTweets && e.threadTweets.length > 0 ? e.threadTweets.join('\n') : fitWhole(e.text, blueskyBodyBudget(e.link, e.lang));
    for (const problem of contestedProblems(shown, data ?? '')) raise('REVIEW', problem);
  }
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
 * one is worse than a dull one. They used to wait for a human, who never came
 * (32 PUBLISH entries left in `pending_review` in Nov–Dec 2026). They are now
 * approved by the rules for Bluesky (`approval: 'rules'`); X still posts them
 * only after a human approves them in /social/.
 */
export const NEEDS_REVIEW_TYPES: readonly TweetType[] = ['contested', 'stale_data', 'escalation', 'cross_tracker'];

/** The English account and X post English (owner decision 2026-12-14). */
export const SOCIAL_LANGUAGE = 'en';
/** The separate Spanish Bluesky account posts Spanish (2026-12-15). */
export const SPANISH_LANGUAGE = 'es';
export const ENGLISH_ONLY_REASON = 'social is English-only (owner decision 2026-12-14)';
export const NO_SPANISH_ACCOUNT_REASON = 'no Spanish Bluesky account configured (BLUESKY_HANDLE_ES / BLUESKY_PASSWORD_ES)';
export const WRONG_ACCOUNT_REASON = 'entry language does not match this account';
export const CONTESTED_PER_DAY = 1;
export const CONTESTED_CAP_REASON = `at most ${CONTESTED_PER_DAY} contested post per day`;

export interface StatusDecision {
  status: QueueStatus;
  approval?: Approval;
  dropReason?: string;
}

/**
 * Where an entry goes, by rules alone. Nothing is left in `pending_review`:
 *  - Spanish → the Spanish account's, judged the same way, when it is
 *    configured (`opts.spanish`); else dropped (NO_SPANISH_ACCOUNT_REASON);
 *  - any other language but English → dropped (ENGLISH_ONLY_REASON);
 *  - KILL → rejected; REVIEW or HOLD → dropped; both with the judge's reasons;
 *  - PUBLISH → auto_approved; the four data-derived types with
 *    `approval: 'rules'`, so X still waits for a human.
 */
export function decideStatus(
  entry: { type: TweetType; lang: string }, judge: JudgeAssessment, autoApproveThreshold: number,
  opts: { spanish?: boolean } = {},
): StatusDecision {
  if (entry.lang === SPANISH_LANGUAGE && !opts.spanish) return { status: 'dropped', dropReason: NO_SPANISH_ACCOUNT_REASON };
  if (entry.lang !== SOCIAL_LANGUAGE && entry.lang !== SPANISH_LANGUAGE) return { status: 'dropped', dropReason: ENGLISH_ONLY_REASON };
  if (judge.verdict === 'KILL') return { status: 'rejected', dropReason: `judge: ${judge.comment}` };
  if (judge.verdict === 'HOLD' || judge.verdict === 'REVIEW') return { status: 'dropped', dropReason: `judge: ${judge.comment}` };
  if (judge.score < autoApproveThreshold) return { status: 'dropped', dropReason: `judge: score ${judge.score} below ${autoApproveThreshold}` };
  if (NEEDS_REVIEW_TYPES.includes(entry.type)) return { status: 'auto_approved', approval: 'rules' };
  return { status: 'auto_approved' };
}

/** The status alone (kept for callers that only need it). */
export function assignStatus(type: TweetType, judge: JudgeAssessment, autoApproveThreshold: number, lang = SOCIAL_LANGUAGE): QueueStatus {
  return decideStatus({ type, lang }, judge, autoApproveThreshold).status;
}

// ── Copy ──

function graphemeCount(s: string): number {
  return [...new Intl.Segmenter().segment(s)].length;
}

/**
 * Fit `text` in `budget` graphemes without cutting a word or a sentence:
 * whole sentences (or lines) are dropped from the end. Only when not even the
 * first one fits is it cut at a word, with "…"; a single word longer than the
 * budget is the one case cut inside a word.
 */
export function fitWhole(text: string, budget: number): string {
  if (graphemeCount(text) <= budget) return text;
  let best = '';
  // A sentence ends at . ! ? (plus a closing quote or bracket) before a space
  // and a capital, digit or quote — not at "5.1" or inside "U.S. coast" — or
  // at a line break.
  for (const m of text.matchAll(/[.!?]["'”’)\]]?(?=\s+["'“‘(]?[\p{Lu}\d])|\n/gu)) {
    const end = (m.index ?? 0) + (m[0] === '\n' ? 0 : m[0].length);
    const before = text.slice(0, end);
    if (m[0] !== '\n' && endsWithAbbreviation(before)) continue; // U.S. / U.N. / EE. UU. / Gen.
    const cand = before.trimEnd();
    if (!cand) continue;
    if (graphemeCount(cand) > budget) break;
    best = cand;
  }
  if (best) return best;
  let acc = '';
  for (const w of text.split(/\s+/)) {
    const next = acc ? `${acc} ${w}` : w;
    if (graphemeCount(next) + 1 > budget) break;
    acc = next;
  }
  return acc ? `${acc}…` : [...new Intl.Segmenter().segment(text)].slice(0, Math.max(0, budget - 1)).map((g) => g.segment).join('') + '…';
}

/** Longest link a Bluesky post shows; the link facet carries the whole URL. */
export const LINK_DISPLAY_MAX = 48;

/** What a post shows for a link: host and path, shortened; the facet keeps the full URL. */
export function linkDisplay(link: string): string {
  let shown: string;
  try {
    const u = new URL(link);
    shown = `${u.host.replace(/^www\./, '')}${u.pathname}`;
  } catch {
    shown = link.replace(/^https?:\/\//, '').replace(/[?#].*$/, '');
  }
  const g = [...new Intl.Segmenter().segment(shown)].map((x) => x.segment);
  return g.length > LINK_DISPLAY_MAX ? `${g.slice(0, LINK_DISPLAY_MAX - 1).join('')}…` : shown;
}

const BLUESKY_MAX = 300;

/**
 * Graphemes a single post's text gets on Bluesky next to one leading emoji,
 * "🔗 <link shown>" and the AI label (the skeleton of bluesky-post.ts
 * formatBlueskyPost).
 */
export function blueskyBodyBudget(link: string, lang?: string): number {
  return BLUESKY_MAX - graphemeCount(`📊 \n\n🔗 ${linkDisplay(link)}\n${labelLine(lang)}`);
}

/**
 * Whether `before` ends with an abbreviation's period rather than a
 * sentence's: "U.S." and "U.N.", the doubled Spanish plurals ("EE." of
 * "EE. UU.", "FF. AA.", "RR. HH."), titles ("Gen.", "Sr.", "Dr."). The
 * Spanish posts of 2026-12-17/18 were cut after "EE." (2026-12 audit).
 */
export function endsWithAbbreviation(before: string): boolean {
  return /\b(?:[A-Z]\.){2,}$/.test(before)
    || /(?:^|[\s(])([A-Z])\1\.$/.test(before)
    || /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Dra|Sr|Sra|Srta|St|Gen|Lt|Col|Sgt|Capt|Gov|Gob|Pdte|Sen|Rep|Prof|No|vs|approx|aprox)\.$/i.test(before);
}

/** The text up to the first sentence end (". " / "! " / "? ") or line break; abbreviations are not ends. */
export function firstSentence(text: string): string {
  const t = text.trim();
  for (const m of t.matchAll(/[.!?](?=\s)|\n/g)) {
    const end = (m.index ?? 0) + (m[0] === '\n' ? 0 : 1);
    if (m[0] === '.' && endsWithAbbreviation(t.slice(0, end))) continue;
    return t.slice(0, end);
  }
  return t;
}

/** One leading emoji (or flag) and the space after it. */
const LEADING_EMOJI = /^(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\u{FE0F}|\p{Emoji_Modifier}|\u{200D}\p{Extended_Pictographic})*)\s*/u;

/** The poster adds the tracker's emoji; one the model wrote would make two. */
export function stripLeadingEmoji(text: string): string {
  return text.replace(LEADING_EMOJI, '');
}

// ── Contested posts ──

/**
 * Who said it: a reporting verb, "according to", or a "Source: figure" label.
 * Each clause (split at . ; and line breaks) that has one counts once.
 */
const ATTRIBUTION = new RegExp([
  "\\b(?:says?|said|puts?|counts?|counted|claims?|claimed|reports?|reported|estimates?|estimated|confirm(?:s|ed)?|told|documents?|documented|acknowledges?|acknowledged|projects?|projected|cites?|cited|records?|recorded|lists?|listed|tall(?:y|ies|ied)|found|finds|shows?|according to|per)\\b",
  "(?:^|\\s)[A-Z][\\w'’./&-]*(?:\\s+[A-Z][\\w'’./&-]*){0,4}:\\s",
  "\\b[A-Z][\\w./&-]*(?:'s|’s)\\s+(?:[a-z-]+\\s+)?(?:estimate|count|figure|tally|data|toll)\\b",
].join('|'));

/** Words that settle a dispute instead of reporting it. */
const ADJUDICATION: ReadonlyArray<[string, RegExp]> = [
  ['actually', /\bactually\b/i],
  ['false', /\bfalse(?:ly)?\b/i],
  ['debunked', /\bdebunk(?:s|ed|ing)?\b/i],
  ['myth', /\bmyths?\b/i],
  ['misleading', /\bmisleading\b/i],
  ['wrong', /\bwrong(?:ly)?\b/i],
  ['lie', /\b(?:lie|lies|lied|lying)\b/i],
  ['fake', /\bfake\b/i],
  ['fabricated', /\bfabricat(?:e|ed|ion)\b/i],
  ['inflated', /\binflat(?:ed|es|ing)\b/i],
  ['exaggerated', /\bexaggerat(?:e|ed|es|ing|ion)\b/i],
  ['propaganda', /\bpropaganda\b/i],
  ['disinformation', /\b(?:dis|mis)information\b/i],
  ['disproven', /\bdisprov(?:en|ed|es)\b/i],
  ['in reality', /\bin reality\b/i],
  ['the truth', /\bthe truth\b/i],
  ['true/real/correct figure', /\b(?:true|real|correct|actual)\s+(?:figure|number|toll|count)\b/i],
  ['undercount', /\b(?:under|over)count(?:s|ed|ing)?\b/i],
];

/**
 * What keeps a `contested` post (sources that disagree — Watchboard's most
 * distinctive content: 46 drafted in Nov–Dec 2026, about none posted) from
 * going out by itself:
 *  - fewer than two attributed clauses: each side has to be tied to its
 *    source ("Ukraine's General Staff: 42.74%. IEA: more than 20%.");
 *  - an adjudicating word ("actually", "false", "debunked"…) that the
 *    tracker's own data does not use: the post reports the disagreement, it
 *    does not settle it.
 * Figures are checked by judgeEntry like any post's.
 */
export function contestedProblems(text: string, grounding: string): string[] {
  const problems: string[] = [];
  const clauses = text.split(/[.;!?]\s+|\n+/).filter((c) => ATTRIBUTION.test(c));
  if (clauses.length < 2) {
    problems.push(`contested post attributes ${clauses.length === 0 ? 'no side' : 'only one side'} to a source; each side needs its source`);
  }
  const words = ADJUDICATION.filter(([, re]) => re.test(text) && !re.test(grounding)).map(([w]) => `"${w}"`);
  if (words.length > 0) problems.push(`contested post adjudicates (${words.join(', ')}) where the tracker data does not`);
  return problems;
}

type CapEntry = Pick<QueueEntry, 'type' | 'status' | 'publishAt'> & {
  approval?: Approval; postedTo?: Record<string, unknown> | null; dropReason?: string; lang?: string;
};

/**
 * At most CONTESTED_PER_DAY contested posts per queue file (one day) and
 * account (language): already posted ones count first, then the earliest
 * scheduled. Later rule-approved ones are dropped; a human approval is left
 * alone. Mutates; returns how many were dropped.
 */
export function capContestedPerDay(entries: CapEntry[], max = CONTESTED_PER_DAY): number {
  const langs = new Set(entries.filter(Boolean).map((e) => e.lang ?? SOCIAL_LANGUAGE));
  let dropped = 0;
  for (const lang of langs) dropped += capContestedIn(entries.filter((e) => e && (e.lang ?? SOCIAL_LANGUAGE) === lang), max);
  return dropped;
}

function capContestedIn(entries: CapEntry[], max: number): number {
  const contested = entries.filter((e) => e && e.type === 'contested');
  const posted = contested.filter((e) => e.status === 'posted' || (e.postedTo && Object.keys(e.postedTo).length > 0));
  const open = contested
    .filter((e) => !posted.includes(e) && (e.status === 'auto_approved' || e.status === 'approved'))
    .sort((a, b) => Date.parse(a.publishAt) - Date.parse(b.publishAt));
  let used = posted.length;
  let dropped = 0;
  for (const e of open) {
    if (e.status === 'approved' && e.approval === 'manual') { used++; continue; }
    if (used < max) { used++; continue; }
    e.status = 'dropped';
    e.dropReason = CONTESTED_CAP_REASON;
    dropped++;
  }
  return dropped;
}

/**
 * At most `max` open entries in `lang` per queue file (the Spanish account's
 * daily volume, config `spanish.maxPerDay`): posted ones count first, then
 * the earliest scheduled; the rest are dropped with the reason. Mutates;
 * returns how many were dropped.
 */
export function capLanguagePerDay(entries: CapEntry[], lang: string, max: number): number {
  const mine = entries.filter((e) => e && e.lang === lang);
  const posted = mine.filter((e) => e.status === 'posted' || (e.postedTo && Object.keys(e.postedTo).length > 0));
  const open = mine
    .filter((e) => !posted.includes(e) && (e.status === 'auto_approved' || e.status === 'approved'))
    .sort((a, b) => Date.parse(a.publishAt) - Date.parse(b.publishAt));
  let used = posted.length;
  let dropped = 0;
  for (const e of open) {
    if (used < max) { used++; continue; }
    e.status = 'dropped';
    e.dropReason = `at most ${max} ${lang} posts per day`;
    dropped++;
  }
  return dropped;
}

// ── Consistency with recent posts ──

/** A post already published, as history.json records it. */
export interface PriorPost {
  tracker: string;
  text: string;
  publishedAt: string;
  lang?: string;
  type?: string;
  platform?: string;
}

export const CONSISTENCY_WINDOW_MS = 7 * 86_400_000;

interface Measure {
  raw: string;
  /** The words as written ("confirmed cases"), for the reason. */
  label: string;
  value: number;
  head: string;
  quals: string[];
}

const MEASURE_STOP = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'from', 'by', 'with', 'as', 'since', 'across',
  'than', 'that', 'this', 'is', 'are', 'was', 'were', 'has', 'have', 'had', 'will', 'up', 'down', 'over', 'under',
  'per', 'into', 'after', 'before', 'through', 'until', 'while', 'but', 'so', 'not', 'no', 'its', 'their', 'his', 'her',
  'it', 'they', 'we', 'he', 'she', 'out', 'more', 'less', 'about', 'some', 'all', 'each', 'new',
  // Spanish (posts of the Spanish account are compared with each other only)
  'de', 'del', 'el', 'la', 'los', 'las', 'en', 'y', 'o', 'por', 'para', 'con', 'desde', 'tras', 'que', 'su', 'sus',
  'un', 'una', 'al', 'es', 'son', 'fue', 'ha', 'han', 'mas', 'menos', 'segun', 'hasta', 'sobre',
]);

function singular(w: string): string {
  return w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
}

const MULTIPLIER: Record<string, number> = { thousand: 1e3, k: 1e3, million: 1e6, m: 1e6, billion: 1e9, bn: 1e9 };

/**
 * Counts of something ("13,000 confirmed cases", "6,445 deaths"): a number of
 * at least 1,000 (years excluded) followed by up to three words naming what
 * it counts; the last word is the head, the others qualify it. Percentages,
 * money and small numbers are left out: small numbers are usually one
 * incident's toll, not a running total.
 */
export function measuresOf(text: string, lang: string = SOCIAL_LANGUAGE): Measure[] {
  let clean = text.replace(/https?:\/\/\S+/g, ' ').replace(/#\w+/g, ' ');
  // Spanish separators (12.484 / 6,7) read as English ones (12,484 / 6.7).
  if (lang === SPANISH_LANGUAGE) {
    clean = clean.replace(/\b\d{1,3}(?:\.\d{3})+\b/g, (m) => m.replace(/\./g, ','))
      .replace(/\b(\d+),(\d{1,2})\b/g, '$1.$2');
  }
  const out: Measure[] = [];
  for (const m of clean.matchAll(/(?<![\w.,$€£])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(?![\d,.]\d)/g)) {
    const raw = m[1];
    let value = Number(raw.replace(/,/g, ''));
    if (!/,/.test(raw) && Number.isInteger(value) && value >= 1900 && value <= 2100) continue;
    let rest = clean.slice((m.index ?? 0) + raw.length).replace(/^\+/, '');
    if (/^\s*%/.test(rest)) continue;
    const mult = /^\s*(thousand|million|billion|bn|k|m)\b/i.exec(rest);
    if (mult) {
      value *= MULTIPLIER[mult[1].toLowerCase()];
      rest = rest.slice(mult[0].length);
    }
    if (value < 1000) continue;
    const words: string[] = [];
    const said: string[] = [];
    const run = /^((?:[ \t]+[A-Za-z][A-Za-z'’-]*){1,4})/.exec(rest);
    if (!run) continue;
    for (const w of run[1].trim().split(/\s+/)) {
      const lw = w.toLowerCase();
      if (MEASURE_STOP.has(lw)) break;
      words.push(singular(lw.replace(/['’]s$/, '')));
      said.push(w);
      if (words.length === 3) break;
    }
    if (words.length === 0) continue;
    out.push({ raw, label: said.join(' '), value, head: words[words.length - 1], quals: words.slice(0, -1) });
  }
  return out;
}

function sameThing(a: Measure, b: Measure): boolean {
  if (a.head !== b.head) return false;
  const [small, big] = a.quals.length <= b.quals.length ? [a.quals, b.quals] : [b.quals, a.quals];
  return small.every((q) => big.includes(q));
}

/** Words that explain why a figure is lower than one posted before. */
const EXPLAINED = /\b(?:revis\w*|correct(?:ed|ion|s)|lower|below|down from|fell|fallen|drop(?:ped|s)?|decreas\w*|declin\w*|reduc\w*|unverified|not recorded|differs?|discrepanc\w*)\b/i;

/** Contradictions are close figures: a much smaller count is likely a part (one province), not the total. */
const CLOSE_RATIO = 0.8;

function day(iso: string): string {
  return iso.slice(0, 10);
}

/**
 * Why this post must not follow the tracker's recent posts, or null:
 *  - a count lower than the same count in a post of the last 7 days, within
 *    20 %, with no word explaining it ("passed 13,000 confirmed cases" on Dec
 *    12, then "12,956 confirmed cases" on Dec 13 — audit 2026-12-14, item 10);
 *  - two or more figures, all of which one recent post already gave: a repeat
 *    (the same contested Lebanon and refinery figures went out a dozen times);
 *    or a first sentence whose two or more figures one recent post gave.
 * Deliberately blunt: a false positive costs one post, a contradiction costs
 * the account's credibility.
 */
export function findInconsistency(
  post: { tracker: string; text: string }, priors: readonly PriorPost[], now: Date, lang: string = SOCIAL_LANGUAGE,
): string | null {
  const from = now.getTime() - CONSISTENCY_WINDOW_MS;
  const recent = priors
    .filter((p) => p.tracker === post.tracker && (p.lang ?? 'en') === lang)
    .filter((p) => { const t = Date.parse(p.publishedAt); return !Number.isNaN(t) && t >= from && t < now.getTime(); })
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  if (recent.length === 0) return null;

  if (!EXPLAINED.test(post.text)) {
    const mine = measuresOf(post.text, lang);
    for (const p of recent) {
      for (const old of measuresOf(p.text, lang)) {
        const lower = mine.find((n) => sameThing(n, old) && n.value < old.value && n.value >= old.value * CLOSE_RATIO);
        if (lower) {
          return `"${lower.raw} ${lower.label}" is lower than "${old.raw} ${old.label}" in the ${day(p.publishedAt)} post, with nothing saying why`;
        }
      }
    }
  }

  const figures = extractFigures(post.text);
  if (figures.length >= 2) {
    for (const p of recent) {
      const set = figureSet(p.text);
      if (figures.every((f) => isGrounded(f, set))) return `repeats the figures of the ${day(p.publishedAt)} post (${figures.join(', ')})`;
    }
  }
  // The lead is the post: ECDC's 12,956 cases and 6,445 deaths went out on
  // Dec 13 and again on Dec 14 with a new second sentence (2026-12 audit).
  const lead = extractFigures(firstSentence(post.text));
  if (lead.length >= 2 && lead.length < figures.length) {
    for (const p of recent) {
      const set = figureSet(p.text);
      if (lead.every((f) => isGrounded(f, set))) return `leads with the figures of the ${day(p.publishedAt)} post (${lead.join(', ')})`;
    }
  }
  return null;
}

// ── Post-time gate (Bluesky) ──

export interface GateContext {
  /** Posts already published (history.json), any tracker. */
  priors: readonly PriorPost[];
  now: Date;
  /** The account posting: the English one (default) or the Spanish one. */
  platform?: 'bluesky' | 'bluesky_es';
  /** Event-page paths of events marked unverified now (marks change after the queue is judged). */
  unverifiedEvents?: ReadonlySet<string>;
}

type GateEntry = Pick<QueueEntry, 'type' | 'tracker' | 'lang' | 'text' | 'threadTweets'> & { approval?: Approval; link?: string };

/**
 * The last check before an entry goes to Bluesky; returns why not, or null.
 * Language (English on the English account, Spanish on the Spanish one), a
 * `breaking` post past BREAKING_MAX_AGE_HOURS, pipeline wording, a link to
 * an event marked unverified that the text does not flag, the
 * contested cap across files (an entry rescheduled into another day's file
 * still counts against the day it is posted) per account, and consistency
 * with the tracker's recent posts in the same language.
 */
export function blueskyPostGate(entry: GateEntry, ctx: GateContext): string | null {
  const spanish = ctx.platform === 'bluesky_es';
  const lang = spanish ? SPANISH_LANGUAGE : SOCIAL_LANGUAGE;
  if (entry.lang !== lang) return spanish ? WRONG_ACCOUNT_REASON : ENGLISH_ONLY_REASON;
  // Re-dated at post time: a slot GitHub ran late, a catch-up of yesterday's
  // queue or a reslot can push a fresh breaking post past its window.
  // Entries judged before the judge learned pipeline speak (#656) are still
  // queued as approved: the Haiti posts of 2026-12-19/20 said "according to
  // the event logged on Dec 18" / "según un evento registrado".
  const speak = pipelineSpeak([entry.text, ...(entry.threadTweets ?? [])].join('\n'));
  if (speak) return pipelineSpeakReason(speak);
  const stale = staleBreaking(entry, ctx.now);
  if (stale) return stale;
  const unverified = unverifiedEventProblem(entry, ctx.unverifiedEvents);
  if (unverified) return unverified;
  const sameAccount = (p: PriorPost) => (spanish ? p.platform === 'bluesky_es' : p.platform !== 'bluesky_es');
  if (entry.type === 'contested' && entry.approval !== 'manual') {
    const today = day(ctx.now.toISOString());
    const done = ctx.priors.filter((p) => p.type === 'contested' && sameAccount(p) && day(p.publishedAt) === today).length;
    if (done >= CONTESTED_PER_DAY) return CONTESTED_CAP_REASON;
  }
  const text = entry.threadTweets && entry.threadTweets.length > 0 ? entry.threadTweets.join('\n') : entry.text;
  return findInconsistency({ tracker: entry.tracker, text }, ctx.priors.filter(sameAccount), ctx.now, lang);
}

type SettleEntry = Pick<QueueEntry, 'type' | 'status' | 'text' | 'threadTweets'> & { link?: string;
  judge?: Partial<JudgeAssessment> | null; approval?: Approval; dropReason?: string; lang?: string;
};

/**
 * Close an entry that is still waiting for a human (written before
 * 2026-12-15, or edited in /social/ since): the rules judge's PUBLISH is
 * approved by rules (a contested one only if it passes the contested rules,
 * checked without the tracker data, i.e. more strictly); anything else is
 * dropped with the reason. Returns true when it changed the entry.
 */
export function settlePending(e: SettleEntry): boolean {
  if (e.status !== 'pending_review' && e.status !== 'held') return false;
  const j = e.judge ?? null;
  const why = (s: string) => { e.status = 'dropped'; e.dropReason = s; return true; };
  // A pending Spanish entry predates the Spanish account: it was never meant
  // for it, so it is dropped like any other non-English one.
  if (e.lang !== undefined && e.lang !== SOCIAL_LANGUAGE) return why(ENGLISH_ONLY_REASON);
  if (e.status === 'held') return why(`held by the judge${j?.comment ? `: ${j.comment}` : ''}`);
  if (!j || j.method !== 'rules') return why(`waited for a human review that no longer exists; judged before the rules judge${j?.comment ? ` (${j.comment})` : ''}`);
  if (j.verdict !== 'PUBLISH') return why(`judge: ${j.comment ?? j.verdict}`);
  // /social/ "edit" puts an entry back in review: the judge saw the old text.
  const checked = new Set((j.factChecks ?? []).map((c) => c?.claim));
  const unchecked = extractFigures([e.text, ...(e.threadTweets ?? [])].join('\n')).filter((f) => !checked.has(f));
  if (unchecked.length > 0) return why(`figures the judge never checked (text edited after judging?): ${unchecked.join(', ')}; approve it in /social/ to post`);
  if (e.type === 'contested') {
    const shown = e.threadTweets && e.threadTweets.length > 0 ? e.threadTweets.join('\n') : fitWhole(e.text, blueskyBodyBudget(e.link ?? '', e.lang));
    const problems = contestedProblems(shown, '');
    if (problems.length > 0) return why(problems.join('; '));
  }
  e.status = 'auto_approved';
  if (NEEDS_REVIEW_TYPES.includes(e.type)) e.approval = 'rules';
  return true;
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
    const lang = typeof r.lang === 'string' ? r.lang : '';
    // A Spanish post links the tracker's /es/ page (event pages are English only).
    const link = lang === SPANISH_LANGUAGE
      ? toSpanishLink(stripUtm(typeof r.link === 'string' ? r.link : ''), config.baseUrl.replace(/\/$/, ''))
      : stripUtm(typeof r.link === 'string' ? r.link : '');
    // The poster appends the link: any URL of this site in the text is a duplicate.
    const site = escapeRe(config.baseUrl.replace(/\/$/, ''));
    let text = r.text.replace(new RegExp(`${site}(/\\S*)?`, 'g'), '');
    for (const tag of hashtags) text = text.replace(new RegExp(`\\s*${escapeRe(tag)}\\b\\s*`, 'g'), ' ');
    text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
    text = stripLeadingEmoji(text);

    const threadTweets = Array.isArray(r.threadTweets) && r.threadTweets.length > 0
      ? r.threadTweets.filter((t): t is string => typeof t === 'string')
      : null;

    const draft = {
      eventLink: stripUtm(typeof r.link === 'string' ? r.link : ''),
      type: r.type as TweetType,
      tracker: r.tracker,
      lang,
      text,
      link,
      hashtags,
      threadTweets,
      publishAt,
      judge: (r.judge && typeof r.judge === 'object' ? r.judge : null) as Partial<JudgeAssessment> | null,
    };
    const judge = judgeEntry(draft, opts);
    const image = typeof r.image === 'string' && r.image ? r.image : null;
    const decision = decideStatus(draft, judge, config.judge.autoApproveThreshold, { spanish: opts.spanish });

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
      status: decision.status,
      estimatedCost: 0,
      judge,
      threadTweets,
      tweetId: null,
      postedAt: null,
      ...(decision.dropReason ? { dropReason: decision.dropReason } : {}),
    };
    if (decision.approval) (entry as QueueEntry & { approval?: Approval }).approval = decision.approval;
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
