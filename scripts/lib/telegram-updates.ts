/**
 * Rich per-tracker update posts for the PUBLIC Telegram channel.
 *
 * Source of truth: the `source: 'breaking'` digest entry that every hourly
 * tracker update commits to `trackers/<slug>/data/digests.json` (the
 * "Write digest entry" step of hourly-scan.yml's act job, and local-hourly.ts),
 * identified by `provenance.pipeline` and `provenance.generatedAt`.
 *
 * This replaced `public/_hourly/today-updates.json` as the input. That
 * manifest was written only by scripts/hourly-post.ts, whose two callers are
 * the X steps of hourly-scan.yml that have been `if: false` since X posting
 * was retired, so from 2026-08-09 telegram-notify.yml ran green 74 times
 * without sending anything (review 2026-12, item P-12).
 *
 * Every send is classified tri-state (see classifyTelegramResponse) and
 * written to the sent log immediately, so a crash halfway never re-posts what
 * already went public. A rejected or unknown send is reported to the PRIVATE
 * ops chat by the caller-supplied `alert` (scripts/ci/ops-alert.sh).
 *
 * What a post says (2026-12 communications review, finding 11-12): the
 * tracker's short name, the event as it was filed (its title and the first
 * lines of its text, see eventText; the digest's summary only when no event is
 * known), the event's sources with their tier from
 * the fixed table, at most two KPIs the update is about (with their as-of
 * date; none rather than unrelated ones), and a
 * link to the event page when the event is known and its page is live. Over
 * the per-run limit, updates go in order of relevance, then source tier, tracker
 * activity and recency (see updatePriority).
 *
 * What gets its own post (2026-12-22, owner decision): the updates that reach
 * RELEVANCE_MIN (scripts/lib/telegram-relevance.ts: independent outlets,
 * reported deaths, a completed event, against statements and repeats). There
 * is no daily maximum: a heavy day posts more, a quiet one little. An update
 * under the bar is scored again on every run while it is younger than
 * UPDATE_WINDOW_HOURS and goes out when other outlets pick the story up; the
 * ones still waiting at ROUNDUP_HOUR_UTC go in one labelled evening roundup
 * per channel, most relevant first (formatRoundupMessage). A run posts at most
 * MAX_PER_RUN, which only spaces them: the rest go out in the next run.
 * Before this, every update with a tier 1–2 source had its own post, 68 on
 * 21 December; before 2026-12-20, a cap of ten a day dropped good ones.
 *
 * Spanish (2026-12-15): the same updates go to a SEPARATE Spanish channel
 * (TELEGRAM_CHANNEL_ID_ES) when the digest carries `summaryEs`, the act
 * agent's one-sentence Spanish summary written in the same call and checked
 * by scripts/lib/spanish-channels.ts checkSpanishSummary. Same layout, Spanish
 * labels, KPIs only from a served Spanish translation (never English lines in
 * a Spanish post), the /es/ tracker page or the English event page marked
 * "(en inglés)". Own sent log and the same bar. The English channel never
 * gets Spanish, and the Spanish one never gets English.
 *
 * One message per story (2026-12-25, telegram-stories.ts): what a story brings
 * after its message is written into that message, which alerts nobody; a new
 * one, answering the first, goes out only when the story turned.
 *
 * Alert and confirmation together (2026-12-15): when the light scan alerted
 * the same story in the same channel within ALERT_REPLY_WINDOW_HOURS, the
 * update is written into that alert, or sent as a reply to it when Telegram
 * refuses the edit (alertForUpdate: the alerted URL
 * among the event's sources, else a strict topic match; no match rather than
 * a wrong one). The alert ids are READ from public/_hourly/state.json, whose
 * only writer is the light scan.
 *
 * Event link after the deploy (2026-12-15): the update goes out at once, with
 * the tracker link when the event page is not deployed yet, and remembers the
 * event link (`linkEdit`). A later run — telegram-notify.yml also runs when
 * the deploy finishes — edits that message to the event link once the page
 * answers, within LINK_EDIT_WINDOW_MINUTES. An edit never posts anything new.
 */
import { classifyTelegramResponse, type TelegramOutcome } from './telegram-video.js';
import { clipAtWord } from './breaking-digest.js';
import { RELEVANCE_MIN, relevanceOf, deathsOfTheStory, type Relevance } from './telegram-relevance.js';
import { sourceOrigin } from '../../src/lib/event-verification.js';
import { disclosureLine } from '../../src/lib/ai-disclosure.js';
import { classifySource } from '../../src/lib/source-tiers.js';
import { computeActivity, countKpiDeltas } from '../../src/lib/activity-index.js';
import { resolveEventDate } from '../../src/lib/timeline-utils.js';
import { eventPermalink } from '../../src/lib/event-slug.js';
import {
  TIER_WORD_ES, esShortDate, spanishChannels, spanishTelegramProblem, missingSpanishWarning, spanishTrackerUrl,
} from './spanish-channels.js';
import { topicKeyOf } from './topic-key.js';
import { normalizeUrl, isStandingPage } from './event-lint.js';
import { buildPool, type Pool } from '../../src/lib/coverage/cluster.js';
import {
  composeStory, isOpen, newsIsSummary, storyKinds, storyOf, storyStep, withUpdate, UPDATE_LINE_LIMIT, type OpenStory, type StoryFacts, type StoryPost,
} from './telegram-stories.js';
import { trackerNameEs } from '../../src/lib/tracker-names-es.js';

export const BASE_URL = 'https://watchboard.dev';
/** Pipelines whose breaking digests are hourly tracker updates. */
export const HOURLY_PIPELINES = ['hourly-scan', 'local-hourly'] as const;
/** An update older than this gets no post of its own; the evening roundup may still list it. */
export const UPDATE_WINDOW_HOURS = 12;
/** Messages one run may edit; the rest wait for the next one. */
export const MAX_EDITS_PER_RUN = 15;
/** One hourly scan can update six trackers; three posts per run, the rest go out in the next one. */
export const MAX_PER_RUN = 3;
/**
 * The first run at or after this UTC hour sends one roundup message per
 * channel with the updates of the last ROUNDUP_WINDOW_HOURS still waiting:
 * under the relevance bar, or too old to post on their own. The window is
 * wider than a day because the run that sends it starts at no fixed minute.
 */
export const ROUNDUP_HOUR_UTC = 20;
export const ROUNDUP_WINDOW_HOURS = 27;
/** Items in one roundup message, most relevant first; the rest are named as a count. */
export const ROUNDUP_MAX_ITEMS = 15;
/** Telegram's limit for a text message (sendMessage). */
export const MESSAGE_LIMIT = 4096;
/** Telegram's limit for a photo caption (visible characters); every message fits it. */
export const CAPTION_LIMIT = 1024;
/** Sent-log entries older than this are pruned on save. */
export const SENT_LOG_RETENTION_DAYS = 7;

/** Before 2026-12 the digest writer cut summaries with substring(0, 200). */
export const LEGACY_SUMMARY_CUT = 200;
/** Longest summary a post shows; cut after a sentence or a word, never inside one. */
export const SUMMARY_LIMIT = 400;
/** At most this many KPIs per post. */
export const MAX_KPIS = 2;
/** A KPI last verified longer ago than this is not shown under today's news (2026-12 audit). */
export const KPI_MAX_AGE_DAYS = 30;
/** An event belongs to an update when filed within this many days before the digest date. */
export const EVENT_MATCH_DAYS = 2;

export interface DigestLike {
  date?: string;
  title?: string;
  summary?: string;
  /** One-sentence Spanish summary by the same act agent call (2026-12-15). */
  summaryEs?: string;
  source?: string;
  /** Events the update wrote (written by scripts/lib/breaking-digest.ts since 2026-12). */
  eventIds?: string[];
  provenance?: { pipeline?: string; generatedAt?: string };
}

export interface KpiLike {
  id?: string;
  label?: string;
  value?: string;
  delta?: string;
  lastUpdated?: string;
  deltaDetail?: { value?: number; direction?: string; period?: string } | null;
  dayCounter?: unknown;
}

export interface EventSourceLike { name?: string; url?: string; tier?: number }

export interface EventLike {
  id?: string;
  year?: string;
  title?: string;
  detail?: string;
  status?: string;
  sources?: EventSourceLike[];
  media?: { url?: string; thumbnail?: string; suspect?: boolean; bytes?: number }[];
  /** Date of the daily partition the event is filed in (YYYY-MM-DD). */
  partitionDate: string;
}

export interface TrackerLike {
  slug: string;
  name?: string;
  shortName?: string;
  domain?: string;
  status?: string;
  temporal?: string;
  updateIntervalDays?: number;
  digests: DigestLike[];
  kpis: KpiLike[];
  /** data-es/kpis.json when the site serves it (same ids as `kpis`), else absent. */
  kpisEs?: KpiLike[] | null;
  /** Recent daily-partition events (the loader reads the last few weeks only). */
  events?: EventLike[];
  meta?: { breaking?: boolean; lastUpdated?: string | null };
}

export interface HourlyUpdate {
  key: string;
  tracker: string;
  generatedAt: string;
  summary: string;
  /** Spanish summary, when the digest has one. */
  summaryEs?: string;
  /** The digest's date (YYYY-MM-DD). */
  date?: string;
  eventIds?: string[];
}

export interface SentEntry {
  key: string;
  /**
   * sent: confirmed public. unknown: may be public (timeout, 5xx) — never
   * retried. rejected: Telegram refused it (4xx), nothing went public, not
   * retried because the same message would be refused again. capped: the
   * pre-2026-12-20 mark for an update over the cap; it is no longer written
   * and no longer final (such an update is considered again while it is in
   * its window). roundup: posted as an item of the evening roundup message
   * (`telegramMessageId` is that message). duplicate: the same story as an
   * update posted this run or within DUPLICATE_WINDOW_HOURS (often from a
   * sibling tracker) — never posted. merged: written into the message of a
   * story already in the channel (`telegramMessageId` is that message), which
   * alerts nobody.
   */
  status: 'sent' | 'unknown' | 'rejected' | 'capped' | 'duplicate' | 'roundup' | 'merged';
  telegramMessageId?: number | null;
  sentAt: string;
  reason?: string;
  /** The light-scan alert this update was sent as a reply to (its message id). */
  replyTo?: number;
  /** Set while the post links the tracker and its event page is not live yet. */
  linkEdit?: LinkEdit;
  /** When the post was edited to the event link. */
  linkEditedAt?: string;
  /** Why the event link was not edited in (expired, rejected). */
  linkEditSkipped?: string;
  /** What the post was about, to recognise the same story later (see storyPrint). */
  story?: StoryPrint;
  /** On the entry whose message tells a story: its parts, so a later run can write news into it (telegram-stories.ts). */
  post?: StoryPost;
  /** Last time news was written into the message. */
  editedAt?: string;
}

export interface SentLog { entries: SentEntry[] }

/** A pending edit of a sent post from the tracker link to the event page. */
export interface LinkEdit {
  /** The event page to link once it answers 200. */
  eventUrl: string;
  /** The whole message as it should read then (same formatter, eventLive). */
  text: string;
  /** Its last part alone, for a message that has news written into it meanwhile. */
  foot?: string;
  /** Sent as a photo caption (editMessageCaption) or as text (editMessageText). */
  viaPhoto: boolean;
  /** Give up after this time (ISO): the tracker link then stays. */
  until: string;
}

export const updateKey = (tracker: string, generatedAt: string) => `hourly::${tracker}::${generatedAt}`;

/** Hourly updates of one tracker inside the window, newest first. */
export function hourlyUpdatesFor(tracker: TrackerLike, now: Date, windowHours = UPDATE_WINDOW_HOURS): HourlyUpdate[] {
  if (tracker.status === 'draft') return [];
  const oldest = now.getTime() - windowHours * 3_600_000;
  const out: HourlyUpdate[] = [];
  for (const d of tracker.digests) {
    if (d?.source !== 'breaking') continue;
    const pipeline = d.provenance?.pipeline;
    const generatedAt = d.provenance?.generatedAt;
    if (!pipeline || !(HOURLY_PIPELINES as readonly string[]).includes(pipeline) || !generatedAt) continue;
    const t = Date.parse(generatedAt);
    if (!Number.isFinite(t) || t < oldest || t > now.getTime() + 5 * 60_000) continue;
    const summary = tidySummary(d.summary || d.title || '');
    if (!summary) continue;
    const eventIds = Array.isArray(d.eventIds) ? d.eventIds.filter((id): id is string => typeof id === 'string' && !!id) : [];
    const summaryEs = typeof d.summaryEs === 'string' ? tidySummary(d.summaryEs) : '';
    out.push({
      key: updateKey(tracker.slug, generatedAt), tracker: tracker.slug, generatedAt, summary,
      ...(summaryEs ? { summaryEs } : {}),
      date: typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : generatedAt.slice(0, 10),
      ...(eventIds.length ? { eventIds } : {}),
    });
  }
  return out.sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
}

/**
 * The summary as a post shows it: without the "Breaking:" prefix, and never
 * ending inside a word. A legacy digest cut at exactly LEGACY_SUMMARY_CUT
 * characters without closing punctuation is trimmed back to its last whole
 * sentence (or word, with "…"); anything longer than SUMMARY_LIMIT likewise.
 */
export function tidySummary(raw: string): string {
  const s = raw.replace(/^\s*Breaking:\s*/i, '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const cutByLegacyWriter = raw.length === LEGACY_SUMMARY_CUT && !/[.!?…"'”’)\]]$/.test(s);
  if (!cutByLegacyWriter) return clipAtWord(s, SUMMARY_LIMIT);
  const sentenceEnd = Math.max(s.lastIndexOf('. '), s.lastIndexOf('! '), s.lastIndexOf('? '));
  if (sentenceEnd >= s.length / 2) return s.slice(0, sentenceEnd + 1);
  const space = s.lastIndexOf(' ');
  return (space >= s.length / 2 ? s.slice(0, space) : s).replace(/[\s,;:–—-]+$/, '') + '…';
}

/**
 * Sent-log statuses that settle an update for good. `capped` is not one of
 * them: until 2026-12-20 it was, and 36 updates of 19 Dec were never posted
 * even after the next day's cap reset (round-3 social audit #3).
 */
export const FINAL_STATUSES: ReadonlySet<SentEntry['status']> = new Set(['sent', 'unknown', 'rejected', 'duplicate', 'roundup', 'merged']);

/** Keys the sent log has settled (see FINAL_STATUSES). */
export function settledKeys(log: SentLog): Set<string> {
  return new Set(log.entries.filter((e) => FINAL_STATUSES.has(e.status)).map((e) => e.key));
}

const ageHours = (u: Pick<HourlyUpdate, 'generatedAt'>, now: Date) => (now.getTime() - Date.parse(u.generatedAt)) / 3_600_000;

export interface RunPlan {
  /** Post now, best first. */
  toSend: HourlyUpdate[];
  /** The same story as a post (earlier, or taken this run), or a toll a newer one replaced: recorded, never posted. */
  duplicates: Array<{ update: HourlyUpdate; of: string }>;
  /** Not posted this run and not settled: a later run (or the roundup) takes them. */
  waiting: HourlyUpdate[];
  /** Waiting updates for tonight's roundup, most relevant first (empty unless it is due). */
  roundup: HourlyUpdate[];
}

/**
 * What one run does with the updates it has not settled. Pure.
 *
 * `ranked` is best first. An update is a duplicate when it tells the same
 * story as a post of the last DUPLICATE_WINDOW_HOURS (`posted`) or as an
 * update this run takes; one waiting for room is not an original, so its
 * copy waits too instead of being marked a duplicate of a post nobody saw.
 * A run takes the updates at or over the bar (`isRelevant`) that are younger
 * than UPDATE_WINDOW_HOURS, at most `perRun` of them. There is no daily
 * maximum. Nothing is dropped: what is not taken waits, and is scored again
 * next run. When `roundupDue`, the waiting updates of the last
 * ROUNDUP_WINDOW_HOURS (the best of each tracker, one per story) go to the
 * roundup, except a relevant one that only waits for room.
 */
export function planRun(input: {
  ranked: HourlyUpdate[];
  prints: Map<string, StoryPrint>;
  posted: ReadonlyArray<{ key: string; story: StoryPrint }>;
  now: Date;
  isRelevant: (u: HourlyUpdate) => boolean;
  roundupDue?: boolean;
  perRun?: number;
  /** Key of the newer update that made this one out of date, if any (supersededToll). */
  supersededBy?: (u: HourlyUpdate) => string | null;
  /** Whether it tells the story of one this run already takes: it then waits, and the next run writes it into that message. */
  joins?: (u: HourlyUpdate, taken: readonly HourlyUpdate[]) => boolean;
}): RunPlan {
  const { ranked, prints, now, isRelevant, perRun = MAX_PER_RUN } = input;
  const ownPost = (u: HourlyUpdate) => isRelevant(u) && ageHours(u, now) <= UPDATE_WINDOW_HOURS;
  const kept: Array<{ key: string; story: StoryPrint }> = [...input.posted];
  const toSend: HourlyUpdate[] = [];
  const duplicates: RunPlan['duplicates'] = [];
  const waiting: HourlyUpdate[] = [];
  for (const u of ranked) {
    const print = prints.get(u.key);
    const hit = print ? kept.find((k) => sameStory(print, k.story)) : undefined;
    if (hit) {
      duplicates.push({ update: u, of: hit.key });
      continue;
    }
    const newer = input.supersededBy?.(u);
    if (newer) {
      duplicates.push({ update: u, of: newer });
      continue;
    }
    if (ownPost(u) && toSend.length < perRun && !input.joins?.(u, toSend)) {
      toSend.push(u);
      if (print) kept.push({ key: u.key, story: print });
    } else {
      waiting.push(u);
    }
  }
  const roundup: HourlyUpdate[] = [];
  if (input.roundupDue) {
    const inRoundup: StoryPrint[] = [];
    const trackersIn = new Set<string>();
    for (const u of waiting) {
      if (ownPost(u)) continue;
      if (ageHours(u, now) > ROUNDUP_WINDOW_HOURS) continue;
      const print = prints.get(u.key);
      if (print && inRoundup.some((p) => sameStory(print, p))) continue;
      if (trackersIn.has(u.tracker)) continue;
      trackersIn.add(u.tracker);
      roundup.push(u);
      if (print) inRoundup.push(print);
    }
  }
  return { toSend, duplicates, waiting, roundup };
}

/** Key of the roundup message of a UTC day in a channel's sent log. */
export const roundupKey = (date: string) => `roundup::${date}`;

/** Whether this run should send tonight's roundup: at or after ROUNDUP_HOUR_UTC and none recorded for today. */
export function roundupDue(log: SentLog, now: Date): boolean {
  if (now.getUTCHours() < ROUNDUP_HOUR_UTC) return false;
  const key = roundupKey(now.toISOString().slice(0, 10));
  return !log.entries.some((e) => e.key === key);
}

// ── Which event an update is about ──────────────────────────────────────────

const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS);

/** Words that say nothing about what a text is about. */
const STOPWORDS = new Set(`
a an the and or but nor so yet of in on at to for from by with without into onto over under about above below after before
since until during between among against through via per as than then that this these those there here it its it's is are was
were be been being has have had having do does did done will would could should may might must can not no yes also just only
very more most less least much many some any all each every both other another such same own he she they them their his her
him we our you your who whom whose which what when where why how said says say saying told tells according report reports
reported reporting new news latest update updates breaking today yesterday week weeks month months year years day days hour
hours time first second third last next one two three four five per cent percent est estimate estimated total overall
annual average current official officials people number numbers million millions billion billions thousand thousands rate
rates level levels data figure figures country countries government national world global international state states nation
nations region regional city area public january february march april may june july august september october november december
jan feb mar apr jun jul aug sep sept oct nov dec mon tue wed thu fri sat sun
`.split(/\s+/).filter(Boolean));

const fold = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function stem(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/**
 * Content words of `text`: folded, stemmed, without stopwords, without the
 * words in `exclude` (a tracker's own name says nothing about which of its
 * KPIs or events a story is about), and figures of three or more digits
 * ("13,000" → "13000"). Years (1900-2099) are left out: "14 December 2026"
 * says nothing about a KPI labelled "(Sep 2026)".
 */
export function contentWords(text: string, exclude: ReadonlySet<string> = new Set()): Set<string> {
  const out = new Set<string>();
  const flat = fold(text).replace(/(\d),(?=\d{3}\b)/g, '$1');
  for (const raw of flat.split(/[^a-z0-9.]+/)) {
    const w = raw.replace(/^\.+|\.+$/g, '');
    if (!w) continue;
    if (/^\d+(\.\d+)?$/.test(w)) {
      if (w.replace('.', '').length >= 3 && !/^(19|20)\d\d$/.test(w)) out.add(w);
      continue;
    }
    for (const part of w.split('.')) {
      if (part.length < 4 || /\d/.test(part) || STOPWORDS.has(part)) continue;
      const st = stem(part);
      if (!exclude.has(st)) out.add(st);
    }
  }
  return out;
}

/** The tracker's own name, as words to leave out of every match. */
function nameWords(t: Pick<TrackerLike, 'slug' | 'name' | 'shortName'>): Set<string> {
  return contentWords([t.slug.replace(/-/g, ' '), t.name ?? '', t.shortName ?? ''].join(' '));
}

/** A word in at least this share of the tracker's recent event titles is its topic, not a detail. */
export const TOPIC_WORD_SHARE = 0.2;

/**
 * Words that name the tracker's topic rather than a detail of one story: its
 * own name, and any word in TOPIC_WORD_SHARE or more of its recent event
 * titles (with at least five events) — "Houthi" on the Yemen tracker,
 * "Ukrainian" and "Russian" on the Ukraine one. Sharing them with a KPI says
 * nothing about whether the KPI belongs under the story.
 */
export function topicWords(t: Pick<TrackerLike, 'slug' | 'name' | 'shortName' | 'events'>): Set<string> {
  const out = nameWords(t);
  const titles = (t.events ?? []).map((e) => contentWords(e.title ?? '', out)).filter((w) => w.size);
  if (titles.length < 5) return out;
  const df = new Map<string, number>();
  for (const words of titles) for (const w of words) df.set(w, (df.get(w) ?? 0) + 1);
  for (const [w, n] of df) if (!/^\d/.test(w) && n / titles.length >= TOPIC_WORD_SHARE) out.add(w);
  return out;
}

export interface UpdateEvent {
  event: EventLike;
  /** `recorded`: the digest named it; `matched`: found by title similarity. */
  how: 'recorded' | 'matched';
}

/**
 * The event an update is about. The digest's own `eventIds` first (only an
 * event filed near the digest date, so a dedupe rename or an old event the
 * agent touched never wins; with several, the one the summary is about, see
 * bestRecordedEvent); for older digests, the event of that date (or
 * the day before) whose title shares the most words with the summary — at
 * least three words and half the title, and clearly ahead of the runner-up.
 * Anything less certain is no event: the post then links the tracker.
 */
export function eventForUpdate(u: HourlyUpdate, t: Pick<TrackerLike, 'slug' | 'name' | 'shortName' | 'events'>): UpdateEvent | null {
  const date = u.date ?? u.generatedAt.slice(0, 10);
  const near = (t.events ?? []).filter((e) => {
    const d = dayDiff(date, e.partitionDate);
    return typeof e.id === 'string' && e.id && d >= 0 && d <= EVENT_MATCH_DAYS;
  });
  const recorded = (u.eventIds ?? []).map((id) => near.find((e) => e.id === id)).filter((e): e is EventLike => !!e)
    .filter((e, i, all) => all.indexOf(e) === i);
  if (recorded.length === 1) return { event: recorded[0], how: 'recorded' };
  if (recorded.length > 1) {
    // One update can write several events (the Yemen note on the Bedouin
    // tents also filed a Saudi interception, listed first): the post links
    // the one its text is about, or none — never simply the first.
    const best = bestRecordedEvent(u.summary, recorded, topicWords(t));
    return best ? { event: best, how: 'recorded' } : null;
  }
  const exclude = nameWords(t);
  const summary = contentWords(u.summary, exclude);
  const scored = near.map((e) => {
    const title = contentWords(e.title ?? '', exclude);
    let shared = 0;
    for (const w of title) if (summary.has(w)) shared++;
    return { e, shared, share: title.size ? shared / title.size : 0 };
  }).sort((a, b) => b.share - a.share || b.shared - a.shared);
  const [best, second] = scored;
  if (!best || best.shared < 3 || best.share < 0.5) return null;
  if (second && second.shared >= 3 && best.share - second.share < 0.15) return null;
  return { event: best.e, how: 'matched' };
}

/**
 * Among the events a digest recorded, the one whose title shares the most
 * content words with the summary (the tracker's topic words left out, so
 * "Houthi" on the Yemen tracker decides nothing): at least two shared words
 * and clearly ahead of the runner-up. Otherwise null — the tracker link is
 * better than another story's page.
 */
export function bestRecordedEvent(summary: string, events: EventLike[], exclude: ReadonlySet<string>): EventLike | null {
  const words = contentWords(summary, exclude);
  const scored = events.map((e) => {
    const title = contentWords(e.title ?? '', exclude);
    let shared = 0;
    for (const w of title) if (words.has(w)) shared++;
    return { e, shared, share: title.size ? shared / title.size : 0 };
  }).sort((a, b) => b.shared - a.shared || b.share - a.share);
  const [best, second] = scored;
  if (!best || best.shared < 2) return null;
  if (second && (second.shared >= best.shared || best.share - second.share < 0.15)) return null;
  return best.e;
}

/** Whether a summary is about the event: two words of it in the title or the text (topic words aside). */
export function summaryIsAbout(summary: string, e: EventLike, exclude: ReadonlySet<string>): boolean {
  const own = contentWords(`${e.title ?? ''} ${e.detail ?? ''}`, exclude);
  return [...contentWords(summary, exclude)].filter((w) => own.has(w)).length >= 2;
}

/**
 * What the English post says of a known event: the event as it was filed, not
 * the note the scan left on the way. The note spoke of an Iranian chemist over
 * a link about tankers (24 Dec 2026), and called unverified what the page
 * attributes to the Finnish air force: the page is written after reading the
 * sources, the note from the first post seen. The text alone when it opens
 * with what the title says, else the title and then the text.
 */
export function eventText(e: Pick<EventLike, 'title' | 'detail'>): string {
  const title = (e.title ?? '').replace(/\s+/g, ' ').trim();
  const detail = (e.detail ?? '').replace(/\s+/g, ' ').trim();
  if (!detail) return title;
  const head = contentWords(title);
  const lead = contentWords(clipAtWord(detail, 300));
  const told = head.size > 0 && [...head].filter((w) => lead.has(w)).length / head.size >= 0.6;
  return clipAtWord(told ? detail : `${title.replace(/[.\s]+$/, '')}. ${detail}`, SUMMARY_LIMIT);
}

/**
 * The text of an update: the event's (eventText) when the note tells the same
 * fact or another one altogether; the note's when it adds something to an
 * event we already had ("the US urged the release of" somebody whose event is
 * his going to hospital), since the page opens with what was known before.
 */
export function updateText(summary: string, event: EventLike | null, about: boolean): string {
  if (!event?.title) return summary;
  const own = contentWords(`${event.title} ${clipAtWord(event.detail ?? '', 300)}`);
  const said = [...contentWords(summary)];
  const shared = said.filter((w) => own.has(w)).length;
  return about && shared / Math.max(1, said.length) < 0.5 ? summary : eventText(event);
}

/** The date the event page is built under (src/lib/data.ts completes partial years from the partition). */
export function eventPageDate(e: EventLike): string | null {
  const year = (e.year ?? '').trim();
  const [y, m, d] = e.partitionDate.split('-');
  let full = year;
  if (/^\d{4}$/.test(year)) full = `${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}`;
  else if (/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}$/i.test(year)) full = `${year}, ${y}`;
  return full ? resolveEventDate(full) : null;
}

const UTM = 'utm_source=telegram&utm_medium=channel&utm_campaign=tracker_update';
/** The Spanish channel's clicks are told apart by their source. */
const UTM_ES = 'utm_source=telegram_es&utm_medium=channel&utm_campaign=tracker_update';

export type ChannelLang = 'en' | 'es';

/** `/<tracker>/events/<date>-<kebab-id>/` as src/pages/[tracker]/events/[...slug].astro builds it, or null. */
export function eventUrl(slug: string, e: EventLike, lang: ChannelLang = 'en'): string | null {
  const date = eventPageDate(e);
  if (!date || !e.id) return null;
  return `${BASE_URL}${eventPermalink(slug, date, e.id)}?${lang === 'es' ? UTM_ES : UTM}`;
}

/** A source's tier: what the data declares, never better than the fixed table allows. */
export function sourceTier(s: EventSourceLike): number | null {
  const declared = typeof s.tier === 'number' && s.tier >= 1 && s.tier <= 4 ? s.tier : null;
  const c = classifySource(s);
  if (c.by === 'none') return declared;
  return Math.max(declared ?? c.bestTier, c.bestTier);
}

/** The event's strongest source tier (1 best), or null with no rated source. */
export function bestTier(e: EventLike): number | null {
  const tiers = (e.sources ?? []).map(sourceTier).filter((x): x is number => x !== null);
  return tiers.length ? Math.min(...tiers) : null;
}

// ── Which light-scan alert an update confirms ──────────────────────────────

/** An entry of public/_hourly/state.json `alerted` (scripts/hourly-types.ts AlertedEntry). */
export interface AlertLike {
  tracker?: string;
  topicKey?: string;
  ts?: string;
  lang?: 'es';
  url?: string;
  telegramMessageId?: number;
  uncertain?: boolean;
}

/** An alert this much older or newer than the update is another story's. */
export const ALERT_REPLY_WINDOW_HOURS = 48;
/** Topic match: at least this many of the alert's words in the update… */
export const ALERT_TOPIC_MIN_SHARED = 3;
/** …and at least this share of the alert's words (tracker name words left out). */
export const ALERT_TOPIC_MIN_SHARE = 0.5;

export interface AlertReply {
  messageId: number;
  /** `url`: the alerted article is one of the event's sources; `topic`: headline words. */
  how: 'url' | 'topic';
}

const keyWords = (key: string | undefined) => new Set((key ?? '').split(' ').filter(Boolean));

/**
 * The light-scan alert of the same story in the same channel, to answer.
 *
 * Candidates: alerts of the same tracker and channel language, with a
 * Telegram message id, sent no later than now and within
 * ALERT_REPLY_WINDOW_HOURS of the update. First by URL: the alerted article
 * is among the sources of the event the update is about (live blogs and
 * standing pages excluded; they back many stories). Else by topic: the
 * alert's topic key (scripts/lib/topic-key.ts), minus the tracker's own name,
 * shares at least ALERT_TOPIC_MIN_SHARED words and ALERT_TOPIC_MIN_SHARE of
 * its words with the update's summary and event title — and only one alert
 * qualifies. Anything less certain is no reply: a confirmation under the
 * wrong alert is worse than a confirmation on its own.
 */
export function alertForUpdate(
  u: HourlyUpdate,
  t: Pick<TrackerLike, 'slug' | 'name' | 'shortName' | 'events'>,
  alerts: readonly AlertLike[],
  lang: ChannelLang,
  now: Date,
): AlertReply | null {
  const updatedAt = Date.parse(u.generatedAt);
  if (!Number.isFinite(updatedAt)) return null;
  const windowMs = ALERT_REPLY_WINDOW_HOURS * 3_600_000;
  const eligible = alerts.filter((a) => {
    if (!a || a.tracker !== u.tracker || (a.lang ?? 'en') !== lang) return false;
    if (typeof a.telegramMessageId !== 'number' || !Number.isInteger(a.telegramMessageId) || a.telegramMessageId <= 0) return false;
    const ts = Date.parse(a.ts ?? '');
    return Number.isFinite(ts) && ts <= now.getTime() && Math.abs(updatedAt - ts) <= windowMs;
  }).sort((a, b) => (b.ts ?? '').localeCompare(a.ts ?? ''));
  if (!eligible.length) return null;

  const event = eventForUpdate(u, t)?.event ?? null;
  const sourceUrls = new Set((event?.sources ?? [])
    .map((s) => normalizeUrl(s?.url))
    .filter((n): n is string => !!n && !isStandingPage(n)));
  const byUrl = eligible.find((a) => {
    const n = normalizeUrl(a.url);
    return !!n && sourceUrls.has(n);
  });
  if (byUrl) return { messageId: byUrl.telegramMessageId!, how: 'url' };

  const own = keyWords(topicKeyOf([t.slug.replace(/-/g, ' '), t.name ?? '', t.shortName ?? ''].join(' ')));
  const story = keyWords(topicKeyOf([u.summary, lang === 'es' ? u.summaryEs ?? '' : '', event?.title ?? ''].join(' ')));
  const hits = eligible.filter((a) => {
    const key = [...keyWords(a.topicKey)].filter((w) => !own.has(w));
    if (!key.length) return false;
    const shared = key.filter((w) => story.has(w)).length;
    return shared >= ALERT_TOPIC_MIN_SHARED && shared / key.length >= ALERT_TOPIC_MIN_SHARE;
  });
  const ids = new Set(hits.map((a) => a.telegramMessageId));
  if (ids.size !== 1) return null;
  return { messageId: hits[0].telegramMessageId!, how: 'topic' };
}

// ── Which KPIs belong in the post ──────────────────────────────────────────

/**
 * How strongly a KPI is about `words`: shared figures count double. A KPI is
 * "about" the update when it shares a figure, two words, or one word that is
 * at least half of its own words ("Inflation rate" and "inflation"; not
 * "Humanitarian plan funded" and a "peace plan").
 */
function kpiMatch(k: KpiLike, words: ReadonlySet<string>, exclude: ReadonlySet<string>): number {
  const own = contentWords(`${kpiLabel(k.label!)} ${stripNote(k.value!)}`, exclude);
  let figures = 0;
  let shared = 0;
  for (const w of own) {
    if (!words.has(w)) continue;
    if (/^\d/.test(w)) figures++;
    else shared++;
  }
  const textual = [...own].filter((w) => !/^\d/.test(w)).length;
  if (figures > 0 || shared >= 2 || (shared === 1 && shared / Math.max(1, textual) >= 0.5)) return figures * 2 + shared;
  return 0;
}

/** "Days since inauguration", "Day of war": counters whose stored value goes stale between builds. */
const COUNTER_LABEL = /^\s*days?\s+(since|of|in)\b/i;

/** A KPI label without its own "(as of …)" note: the post adds the as-of date from `lastUpdated`. */
const kpiLabel = (label: string) => label.replace(/\s*\(as of [^)]*\)/gi, '').trim() || label.trim();

/**
 * At most MAX_KPIS KPIs the update is about (kpiMatch, the strongest first).
 * Nothing else: until 24 Dec 2026 a KPI that had moved in the week filled the
 * place, and Brazil's population stood under a story about its cabinet. A KPI not
 * re-verified within KPI_MAX_AGE_DAYS (or never dated) is left out: a figure
 * from August under today's news reads as today's. KPIs with a
 * `dayCounter`, or labelled as a day counter, are skipped (their stored value
 * is recomputed at build time).
 */
export function relevantKpis(
  text: string, t: Pick<TrackerLike, 'slug' | 'name' | 'shortName' | 'kpis'>, now: Date,
): KpiLike[] {
  const exclude = topicWords(t);
  const words = contentWords(text, exclude);
  const staleCutoff = now.getTime() - KPI_MAX_AGE_DAYS * DAY_MS;
  const rows = (t.kpis || []).filter((k) => k?.label && k?.value && !k.dayCounter && !COUNTER_LABEL.test(k.label)).map((k, i) => {
    const shared = kpiMatch(k, words, exclude);
    const updated = k.lastUpdated ? Date.parse(k.lastUpdated.length === 10 ? `${k.lastUpdated}T00:00:00Z` : k.lastUpdated) : NaN;
    return { k, i, shared, updated: Number.isFinite(updated) ? updated : 0 };
  }).filter((r) => r.updated >= staleCutoff);
  const matched = rows.filter((r) => r.shared > 0).sort((a, b) => b.shared - a.shared || b.updated - a.updated || a.i - b.i);
  return matched.slice(0, MAX_KPIS).map((r) => r.k);
}

/** "Dec 14", or "Dec 14, 2025" outside the current year. */
export function asOfLabel(iso: string | undefined, now: Date): string | null {
  const m = (iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  const label = `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}`;
  return Number(m[1]) === now.getUTCFullYear() ? label : `${label}, ${m[1]}`;
}

// ── Order among updates of the same relevance ───────────────────────────────────────────────────

export const PRIORITY = {
  /** Points by the event's best source tier; an unknown event sits with tier 3. */
  tier: { 1: 30, 2: 20, 3: 10, 4: 0, unknown: 10 } as Record<string, number>,
  /** An event marked `status: "unverified"` loses this much. */
  unverified: 10,
  /** Activity index 0-100 scaled to 0-20. */
  activityMax: 20,
  /** Newest update gets 10, one UPDATE_WINDOW_HOURS old gets 0. */
  recencyMax: 10,
  /** The tracker already had a public post within UPDATE_WINDOW_HOURS. */
  repeatPenalty: 15,
} as const;

/** The tracker's activity index (src/lib/activity-index.ts) from what the loader read. */
export function trackerActivity(t: TrackerLike, now: Date): number {
  return computeActivity({
    events: (t.events ?? []).map((e) => ({
      date: e.partitionDate,
      sources: (e.sources ?? []).map((s) => ({ tier: sourceTier(s) ?? 4 })),
    })),
    breaking: !!t.meta?.breaking,
    lastUpdated: t.meta?.lastUpdated ?? null,
    sectionsUpdatedCount: (t.digests[0] as { sectionsUpdated?: unknown[] } | undefined)?.sectionsUpdated?.length ?? 0,
    kpiDeltaCount: countKpiDeltas(t.kpis as Array<{ deltaDetail?: { value: number } | null }>),
    latestDigestDate: t.digests[0]?.date ?? null,
    temporal: t.temporal,
    updateIntervalDays: t.updateIntervalDays,
  }, now).score;
}

/**
 * Order of updates with the same relevance (relevanceOf decides first): the event's
 * source tier first (official > major outlet > institutional; unverified
 * events lower), then the tracker's activity, then recency, and a penalty
 * for a tracker that already had a post in the window, so one busy story
 * does not fill the channel.
 */
export function updatePriority(
  u: HourlyUpdate, t: TrackerLike | undefined, now: Date,
  opts: { postedRecently?: ReadonlySet<string>; activity?: number } = {},
): number {
  if (!t) return 0;
  const found = eventForUpdate(u, t);
  const tier = found ? bestTier(found.event) : null;
  let p = PRIORITY.tier[tier === null ? 'unknown' : String(tier)] ?? 0;
  if (found?.event.status === 'unverified') p -= PRIORITY.unverified;
  p += ((opts.activity ?? trackerActivity(t, now)) / 100) * PRIORITY.activityMax;
  const ageH = (now.getTime() - Date.parse(u.generatedAt)) / 3_600_000;
  p += Math.max(0, Math.min(1, 1 - ageH / UPDATE_WINDOW_HOURS)) * PRIORITY.recencyMax;
  if (opts.postedRecently?.has(u.tracker)) p -= PRIORITY.repeatPenalty;
  return Math.round(p * 100) / 100;
}

/** Trackers with a public (sent or maybe-sent) post within UPDATE_WINDOW_HOURS. */
export function recentlyPosted(log: SentLog, now: Date): Set<string> {
  const cutoff = new Date(now.getTime() - UPDATE_WINDOW_HOURS * 3_600_000).toISOString();
  return new Set(log.entries
    .filter((e) => (e.status === 'sent' || e.status === 'unknown') && e.sentAt >= cutoff)
    .map((e) => e.key.split('::')[1])
    .filter(Boolean));
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const stripNote = (s: string) => s.replace(/\s*\(.*$/, '').trim() || s.trim();

export function trackerUrl(slug: string): string {
  return `${BASE_URL}/${slug}/?${UTM}`;
}

/**
 * The tracker's OG card, the same image link previews use, with the UTC hour
 * as a version. Telegram keeps a photo sent by URL under that URL and serves
 * its copy again however the file changed: every post of December 2026 showed
 * a card months old (day 1512 instead of 1761, a casualty figure 0.4 M low,
 * the Google News logos the card drew before it stopped downloading
 * thumbnails, "DAY NaN"). A new URL each hour makes Telegram fetch the card
 * the site serves now; within the hour the card hardly changes.
 */
export function trackerImageUrl(slug: string, at: Date = new Date()): string {
  const v = at.toISOString().slice(0, 13).replace(/[-T]/g, '');
  return `${BASE_URL}/og/${slug}.png?v=${v}`;
}

/** What Telegram counts against its limits: the text after HTML parsing. */
export function visibleLength(html: string): number {
  const text = html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, '_');
  return [...text].length;
}

/** One topic emoji per domain (src/lib/tracker-config.ts DomainSchema). */
export const DOMAIN_EMOJI: Readonly<Record<string, string>> = {
  conflict: '⚔️',
  security: '🛡️',
  governance: '🏛️',
  disaster: '⛑️',
  science: '🔬',
  space: '🚀',
  'human-rights': '⚖️',
  culture: '🎭',
  history: '📜',
  economy: '📈',
};
const DEFAULT_EMOJI = '🗂';

/** "Nigeria", not "Nigeria History Tracker": the short name, else the name without a trailing "Tracker". */
export function displayName(t: Pick<TrackerLike, 'slug' | 'name' | 'shortName'>): string {
  const short = t.shortName?.trim();
  if (short) return short;
  const name = (t.name ?? '').replace(/\s+(History\s+)?Tracker$/i, '').trim();
  return name || t.slug;
}

/** The Spanish short name (src/lib/tracker-names-es.ts), else the English one. */
export function displayNameEs(t: Pick<TrackerLike, 'slug' | 'name' | 'shortName'>): string {
  return trackerNameEs(t.slug) ?? displayName(t);
}

/** The tier scale in two words (src/lib/source-tiers.ts TIER_SCALE). */
const TIER_WORD: Record<number, string> = { 1: 'official', 2: 'major outlet', 3: 'another outlet or institution', 4: 'unvetted' };

function sourceLine(e: EventLike, lang: ChannelLang = 'en'): string | null {
  const rows = (e.sources ?? []).filter((x) => x?.name?.trim())
    .map((x) => ({ name: clipAtWord(x.name!.trim(), 48), tier: sourceTier(x) }))
    .sort((a, b) => (a.tier ?? 5) - (b.tier ?? 5));
  if (!rows.length) return null;
  const words = lang === 'es' ? TIER_WORD_ES : TIER_WORD;
  const fmt = (r: { name: string; tier: number | null }) => (r.tier ? `${r.name} · tier ${r.tier}, ${words[r.tier]}` : r.name);
  const [one, many, more] = lang === 'es' ? ['Fuente', 'Fuentes', 'más'] : ['Source', 'Sources', 'more'];
  if (rows.length === 1) return `${one}: ${fmt(rows[0])}`;
  const extra = rows.length - 2;
  return `${many}: ${rows.slice(0, 2).map(fmt).join('; ')}${extra > 0 ? `; ${extra} ${more}` : ''}`;
}

/**
 * `text` cut to at most `max` characters at a space, with "…": never inside
 * a word, and never at the period of an abbreviation such as "EE. UU."
 * (clipAtWord reads ". " as a sentence end). A first word longer than `max`
 * is kept whole.
 */
export function clipAtSpace(text: string, max: number): string {
  const s = text.replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const words = s.split(' ');
  const kept = [words[0]];
  let len = words[0].length;
  for (const w of words.slice(1)) {
    if (len + 1 + w.length > max - 1) break;
    kept.push(w);
    len += 1 + w.length;
  }
  // "…territorio de…" reads as a cut: end on a content word.
  while (kept.length > 1 && DANGLING.has(kept[kept.length - 1].toLowerCase())) kept.pop();
  return kept.join(' ').replace(/[\s,;:–—-]+$/, '') + '…';
}

/** Function words a cut label should not end on (English and Spanish). */
const DANGLING = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'en', 'y', 'e', 'o', 'u', 'a', 'al', 'por', 'para', 'con', 'sin', 'su', 'sus',
  'the', 'of', 'and', 'or', 'in', 'on', 'to', 'for', 'an', 'at', 'by', 'with', 'from']);

/**
 * A KPI value a Spanish post can show: figures, symbols and short units
 * ("1,200", "$5.1B", "3M", "23.5%"), not English words ("18.3 million",
 * "Ongoing"). Values are never translated (they stay byte-identical to the
 * English), so a value with a word in it would put English in a Spanish post.
 */
export function valueIsLanguageNeutral(value: string): boolean {
  return !/[A-Za-z]{4,}/.test(stripNote(value));
}

function kpiLine(k: KpiLike, now: Date, lang: ChannelLang = 'en'): string {
  // Values and deltas are free text ("23 (Pentagon tally, per Oct 3…)"):
  // keep the figure, drop the parenthetical, and show a delta only if short.
  const value = clipAtSpace(stripNote(k.value!), 40);
  const delta = k.delta ? stripNote(k.delta) : '';
  const asOf = lang === 'es' ? esShortDate(k.lastUpdated, now) : asOfLabel(k.lastUpdated, now);
  const label = lang === 'es' ? k.label!.replace(/\s*\((?:al|a partir del?|as of) [^)]*\)/gi, '').trim() || k.label!.trim() : kpiLabel(k.label!);
  const shownDelta = delta && delta.length <= 14 && (lang === 'en' || valueIsLanguageNeutral(delta)) ? delta : '';
  return `${clipAtSpace(label, 48)}: ${value}${shownDelta ? ` (${shownDelta})` : ''}${asOf ? `, ${lang === 'es' ? 'al' : 'as of'} ${asOf}` : ''}`;
}

/**
 * The Spanish versions of the KPIs the English post would show, by id, from
 * the served Spanish translation only. A KPI with no served Spanish text is
 * left out: a Spanish post never carries an English line. So is one whose
 * value carries English words (values are not translated).
 */
export function spanishKpis(english: KpiLike[], served: KpiLike[] | null | undefined): KpiLike[] {
  if (!served?.length) return [];
  const byId = new Map(served.filter((k) => k?.id).map((k) => [k.id!, k]));
  return english.map((k) => (k.id ? byId.get(k.id) : undefined))
    .filter((k): k is KpiLike => !!k?.label && !!k?.value && valueIsLanguageNeutral(k.value));
}

/**
 * HTML message (parse_mode HTML) that always fits a photo caption
 * (CAPTION_LIMIT visible characters: every variable part is bounded and cut
 * at a word). Says it is an update to a tracker — not "BREAKING", which is
 * the light scan's unverified alert — and that the summary is machine-written.
 *
 * `eventLive: false` (the event page is not deployed yet) links the tracker
 * instead of the event page.
 */
export function formatUpdateMessage(update: HourlyUpdate, tracker: MessageTracker, opts: { now?: Date; eventLive?: boolean } = {}): string {
  return composeStory({ ...updateParts(update, tracker, opts), updates: [] }, 'en');
}

type MessageTracker = Pick<TrackerLike, 'slug' | 'name' | 'shortName' | 'domain' | 'kpis' | 'kpisEs' | 'events'>;
/** A message in the parts telegram-stories.ts keeps: head and foot are HTML, text is plain. */
export type MessageParts = Pick<StoryPost, 'head' | 'text' | 'foot'>;

export function updateParts(update: HourlyUpdate, tracker: MessageTracker, opts: { now?: Date; eventLive?: boolean } = {}): MessageParts {
  const now = opts.now ?? new Date(update.generatedAt);
  const found = eventForUpdate(update, tracker);
  const event = found?.event ?? null;
  const evUrl = event && opts.eventLive !== false ? eventUrl(tracker.slug, event) : null;
  const emoji = DOMAIN_EMOJI[tracker.domain ?? ''] ?? DEFAULT_EMOJI;
  const context: string[] = [];
  const src = event ? sourceLine(event) : null;
  if (src) context.push(src);
  if (event?.status === 'unverified') context.push("Marked unverified: below Watchboard's sourcing bar so far.");
  const about = !event || summaryIsAbout(update.summary, event, topicWords(tracker));
  const text = updateText(update.summary, event, about);
  const kpis = relevantKpis(`${about ? update.summary : ''} ${event?.title ?? ''}`, tracker, now);
  for (const k of kpis) context.push(kpiLine(k, now));
  return {
    head: `${emoji} <b>${escapeHtml(clipAtWord(displayName(tracker), 60))}</b> · tracker update`,
    text: clipAtWord(text, SUMMARY_LIMIT),
    foot: [
      ...(context.length ? [...context.map(escapeHtml), ''] : []),
      // URLs as before (raw "&" between UTM parameters, which Telegram accepts):
      // slugs and event slugs are [a-z0-9-] only, nothing else needs escaping.
      evUrl
        ? `<a href="${evUrl}">Event page on Watchboard: sources, tiers and timeline</a>`
        : `<a href="${trackerUrl(tracker.slug)}">Timeline, sources and context on Watchboard</a>`,
      // E6-01: the one AI label line, linking to the methodology page.
      disclosureLine({ format: 'html' }),
    ].join('\n'),
  };
}

/**
 * The Spanish channel's message: the same layout as formatUpdateMessage, in
 * Spanish. The summary is `update.summaryEs` (callers skip updates without
 * one); the event is found from the English summary, as for the English post.
 * The event page exists only in English, so its link says so; without one the
 * link is the tracker's /es/ page.
 */
export function formatUpdateMessageEs(update: HourlyUpdate, tracker: MessageTracker, opts: { now?: Date; eventLive?: boolean } = {}): string {
  return composeStory({ ...updatePartsEs(update, tracker, opts), updates: [] }, 'es');
}

export function updatePartsEs(update: HourlyUpdate, tracker: MessageTracker, opts: { now?: Date; eventLive?: boolean } = {}): MessageParts {
  const now = opts.now ?? new Date(update.generatedAt);
  const found = eventForUpdate(update, tracker);
  const event = found?.event ?? null;
  const evUrl = event && opts.eventLive !== false ? eventUrl(tracker.slug, event, 'es') : null;
  const emoji = DOMAIN_EMOJI[tracker.domain ?? ''] ?? DEFAULT_EMOJI;
  const context: string[] = [];
  const src = event ? sourceLine(event, 'es') : null;
  if (src) context.push(src);
  if (event?.status === 'unverified') context.push('Marcado sin verificar: por ahora no alcanza el estándar de fuentes de Watchboard.');
  const kpis = spanishKpis(relevantKpis(`${update.summary} ${event?.title ?? ''}`, tracker, now), tracker.kpisEs);
  for (const k of kpis) context.push(kpiLine(k, now, 'es'));
  return {
    head: `${emoji} <b>${escapeHtml(clipAtSpace(displayNameEs(tracker), 60))}</b> · novedad del tema`,
    text: clipAtWord(update.summaryEs ?? '', SUMMARY_LIMIT),
    foot: [
      ...(context.length ? [...context.map(escapeHtml), ''] : []),
      evUrl
        ? `<a href="${evUrl}">Página del evento en Watchboard (en inglés): fuentes, tiers y cronología</a>`
        : `<a href="${spanishTrackerUrl(tracker.slug, UTM_ES)}">Cronología, fuentes y contexto en Watchboard</a>`,
      disclosureLine({ format: 'html', locale: 'es' }),
    ].join('\n'),
  };
}

/** "…, Infobae reported on 23 December", "…, informó Infobae el 23 de diciembre": the line already says who and when. */
const REPORTED_BY = /,\s+(?:(?:according to|citing|per)\s+[^,;]{2,60}|[^,;]{2,60}?\s(?:reported|reports|said|says)(?:\s+on\s+[^,;]{3,30})?|(?:informó|reportó|según)\s+[^,;]{2,70})\.?\s*$/u;

/** One line of news for a message already in the channel: what is new and who says so. */
export function updateLine(u: HourlyUpdate, event: EventLike | null, lang: ChannelLang, useSummary = false): string {
  const told = lang === 'es' ? u.summaryEs ?? '' : (!useSummary && event?.title) || u.summary;
  const text = clipAtWord(told.replace(REPORTED_BY, ''), UPDATE_LINE_LIMIT - 24).replace(/[.\s]+$/, '');
  const best = (event?.sources ?? []).filter((x) => x?.name?.trim())
    .map((x) => ({ name: x.name!.trim(), tier: sourceTier(x) ?? 5 })).sort((a, b) => a.tier - b.tier)[0];
  return best && best.name.length <= 22 ? `${text} (${best.name})` : text;
}

// ── The same story twice ───────────────────────────────────────────────────

/** A story posted this long ago or less is not posted again, from any tracker. */
export const DUPLICATE_WINDOW_HOURS = 24;
/** The same article is not posted again for longer: Macron's visit to Lebanon came back 25 h later (22 Dec 2026). */
export const DUPLICATE_URL_WINDOW_HOURS = 72;
/** Share of content words two summaries must have in common to be the same story. */
export const DUPLICATE_WORD_OVERLAP = 0.6;

/** What identifies a story across trackers: its event's source URLs and the summary's words. */
export interface StoryPrint { urls: string[]; words: string[] }

export function storyPrint(u: HourlyUpdate, t: Pick<TrackerLike, 'slug' | 'name' | 'shortName' | 'events'> | undefined): StoryPrint {
  const event = t ? eventForUpdate(u, t)?.event ?? null : null;
  const urls = [...new Set((event?.sources ?? [])
    .map((s) => normalizeUrl(s?.url))
    .filter((n): n is string => !!n && !isStandingPage(n)))];
  return { urls, words: [...contentWords(u.summary)] };
}

/**
 * Whether two prints are the same story: a shared source URL (live blogs and
 * standing pages excluded), or summaries sharing at least
 * DUPLICATE_WORD_OVERLAP of their words (Jaccard, five words or more). The
 * week of 2026-12-12 posted the prisoner exchange on both ukraine-war and
 * ukraine, and Zelensky's "nonsense" reply twice, with word-for-word the
 * same summary.
 */
export function sameStory(a: StoryPrint, b: StoryPrint): boolean {
  if (a.urls.some((u) => b.urls.includes(u))) return true;
  if (a.words.length < 5 || b.words.length < 5) return false;
  const bw = new Set(b.words);
  const shared = a.words.filter((w) => bw.has(w)).length;
  return shared / (a.words.length + b.words.length - shared) >= DUPLICATE_WORD_OVERLAP;
}

/**
 * Whether `newer` gives a later death toll of the story `older` counted: both
 * headlines say "toll", the count did not go down and they share three words
 * beyond the count's own. "17 dead" in the evening after "20 dead" at noon
 * reads as a correction (Serbian factory blast, 2026-12-22).
 */
export function supersededToll(older: { title: string; at: string }, newer: { title: string; at: string }): boolean {
  if (newer.at <= older.at || !/\btoll\b/i.test(older.title) || !/\btoll\b/i.test(newer.title)) return false;
  if (deathsOfTheStory(newer.title) < deathsOfTheStory(older.title)) return false;
  const words = (t: string) => contentWords(t, TOLL_WORDS);
  const b = words(newer.title);
  return [...words(older.title)].filter((w) => b.has(w)).length >= 3;
}
const TOLL_WORDS: ReadonlySet<string> = new Set(['toll', 'death', 'report', 'reache', 'dead', 'killed', 'rises', 'risen', 'rise', 'reaches', 'reports', 'says', 'reported']);

// ── The evening roundup ────────────────────────────────────────────────────

/** One roundup item as it is shown: tracker, summary, link. */
export interface RoundupItem { update: HourlyUpdate; tracker: Pick<TrackerLike, 'slug' | 'name' | 'shortName' | 'domain' | 'events'>; link: string; /** The link is of a page in English, in the Spanish channel. */ english?: boolean }

/**
 * The roundup message (parse_mode HTML, sent as text): a header that says what
 * it is, one line per update, a footer with the rule and the AI label. Items
 * that do not fit MESSAGE_LIMIT, or past ROUNDUP_MAX_ITEMS, are counted, never
 * cut mid-line. Returns the text and how many items it shows.
 */
export function formatRoundupMessage(items: RoundupItem[], lang: ChannelLang = 'en'): { text: string; shown: number } {
  const es = lang === 'es';
  const header = es
    ? '🗞️ <b>Resumen de la tarde</b> · otras novedades de los temas, de mayor a menor relevancia'
    : '🗞️ <b>Evening roundup</b> · other tracker updates, most relevant first';
  const rule = es
    ? 'Lo de mayor alcance se publica por separado: varios medios, víctimas o un hecho consumado.'
    : 'The biggest stories get their own post: several outlets, casualties or a completed event.';
  // Where the rest is: every topic with its last headline. "Today" has five stories, none of these.
  const allUrl = es ? `${BASE_URL}/es/temas/?${UTM_ES}` : `${BASE_URL}/topics/?${UTM}`;
  const footer = (more: number) => [
    ...(more > 0 ? ['', es ? `Y ${more} más en <a href="${allUrl}">Watchboard</a>.` : `And ${more} more on <a href="${allUrl}">Watchboard</a>.`] : []),
    '',
    escapeHtml(rule),
    disclosureLine({ format: 'html', ...(es ? { locale: 'es' as const } : {}) }),
  ].join('\n');
  const lines: string[] = [];
  for (const it of items.slice(0, ROUNDUP_MAX_ITEMS)) {
    const emoji = DOMAIN_EMOJI[it.tracker.domain ?? ''] ?? DEFAULT_EMOJI;
    const name = es ? displayNameEs(it.tracker) : displayName(it.tracker);
    const event = es ? null : eventForUpdate(it.update, it.tracker)?.event ?? null;
    const summary = es ? (it.update.summaryEs ?? '') : event?.title || it.update.summary;
    const line = `• ${emoji} <b>${escapeHtml(clipAtSpace(name, 40))}</b>: ${escapeHtml(clipAtWord(summary, 220))} <a href="${it.link}">→</a>${it.english ? ' (en inglés)' : ''}`;
    const next = [header, '', ...lines, line].join('\n') + '\n' + footer(items.length - lines.length - 1);
    if (visibleLength(next) > MESSAGE_LIMIT || next.length > MESSAGE_LIMIT * 2) break;
    lines.push(line);
  }
  return { text: [header, '', ...lines].join('\n') + '\n' + footer(items.length - lines.length), shown: lines.length };
}

/** Whether a page answers 200 (HEAD, redirects followed); any error is "no". */
export async function pageIsLive(url: string, fetchFn: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchFn(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(10_000) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Posts with the tracker card as a photo; if Telegram rejects the photo (4xx,
 * e.g. it could not fetch the image) the same text goes out without it. An
 * unknown photo outcome is NOT retried as text: it may already be public.
 */
export async function sendUpdate(opts: {
  token: string; chatId: string; text: string; photoUrl?: string; fetchFn?: typeof fetch;
  /** Send as a reply to this message (the alert or the first message of the same story). */
  replyTo?: number;
  /** Delivered without a sound (the evening roundup). */
  silent?: boolean;
}): Promise<TelegramOutcome & { viaPhoto?: boolean }> {
  const { token, chatId, text, photoUrl, fetchFn = fetch, replyTo, silent } = opts;
  // allow_sending_without_reply: a deleted alert must not cost the update.
  const reply = typeof replyTo === 'number' ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {};
  const call = async (method: string, body: Record<string, unknown>): Promise<TelegramOutcome> => {
    try {
      const res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, parse_mode: 'HTML', ...(silent ? { disable_notification: true } : {}), ...reply, ...body }),
        signal: AbortSignal.timeout(30_000),
      });
      return classifyTelegramResponse(res.status, await res.json().catch(() => null));
    } catch (err) {
      return { status: 'unknown', reason: String(err) };
    }
  };
  if (photoUrl) {
    const photo = await call('sendPhoto', { photo: photoUrl, caption: text });
    if (photo.status !== 'rejected') return { ...photo, viaPhoto: true };
  }
  return call('sendMessage', { text });
}

/** How long after a post its tracker link may still be edited to the event page. */
export const LINK_EDIT_WINDOW_MINUTES = 180;

export type EditOutcome = { status: 'edited' } | { status: 'rejected'; httpStatus: number; description: string } | { status: 'unknown'; reason: string };

/**
 * Edits a sent update in place (editMessageCaption for a photo post,
 * editMessageText otherwise). "message is not modified" counts as edited: an
 * earlier attempt went through. Never sends a new message.
 */
export async function editUpdate(opts: {
  token: string; chatId: string; messageId: number; text: string; viaPhoto: boolean; fetchFn?: typeof fetch;
}): Promise<EditOutcome> {
  const { token, chatId, messageId, text, viaPhoto, fetchFn = fetch } = opts;
  const method = viaPhoto ? 'editMessageCaption' : 'editMessageText';
  try {
    const res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, message_id: messageId, parse_mode: 'HTML', ...(viaPhoto ? { caption: text } : { text }) }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.json().catch(() => null) as { ok?: boolean; description?: string } | null;
    const description = typeof body?.description === 'string' ? body.description : '';
    if (res.ok && body?.ok === true) return { status: 'edited' };
    if (res.status === 400 && /message is not modified/i.test(description)) return { status: 'edited' };
    // 429 is "later", not "never": an edit can be tried again without posting anything twice.
    if (res.status >= 400 && res.status < 500 && res.status !== 429) return { status: 'rejected', httpStatus: res.status, description };
    return { status: 'unknown', reason: `HTTP ${res.status}` };
  } catch (err) {
    return { status: 'unknown', reason: String(err) };
  }
}

const linkEditOf = (url: string, live: MessageParts, viaPhoto: boolean, sentAt: string, lang: ChannelLang): LinkEdit => ({
  eventUrl: url,
  text: composeStory({ ...live, updates: [] }, lang),
  foot: live.foot,
  viaPhoto,
  until: new Date(Date.parse(sentAt) + LINK_EDIT_WINDOW_MINUTES * 60_000).toISOString(),
});

/** How rare each word is among the recent event titles the loader read: what two headlines of one story share. */
export function storyPool(trackers: readonly Pick<TrackerLike, 'slug' | 'events'>[]): Pool {
  return buildPool(trackers.flatMap((t) => (t.events ?? []).filter((e) => e.title).map((e, i) => ({
    title: e.title!, url: `https://watchboard.dev/${t.slug}/${e.id ?? i}`, seenAt: e.partitionDate, trackers: [t.slug],
  }))));
}

export function pruneSentLog(log: SentLog, now: Date): SentLog {
  const cutoff = new Date(now.getTime() - SENT_LOG_RETENTION_DAYS * 86_400_000).toISOString();
  return { entries: log.entries.filter((e) => typeof e?.sentAt === 'string' && e.sentAt > cutoff) };
}

export interface RunDeps {
  env: Record<string, string | undefined>;
  loadTrackers: () => TrackerLike[];
  loadSentLog: () => SentLog;
  saveSentLog: (log: SentLog) => void;
  /** One line to the PRIVATE ops chat (scripts/ci/ops-alert.sh). */
  alert: (msg: string) => void;
  fetchFn?: typeof fetch;
  now?: () => Date;
  log?: (msg: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Whether a URL is deployed; default: HEAD through fetchFn (see pageIsLive). */
  isLive?: (url: string) => Promise<boolean>;
  /**
   * Which channel: 'en' (TELEGRAM_CHANNEL_ID, the default) or 'es'
   * (TELEGRAM_CHANNEL_ID_ES, updates with a Spanish summary only). Each has
   * its own sent log, passed in by the caller.
   */
  lang?: ChannelLang;
  /** The light scan's `alerted` entries (state.json, read only); none → no replies. */
  loadAlerts?: () => readonly AlertLike[];
  /**
   * Independent outlets carrying each event right now, keyed `tracker/eventId`
   * (scripts/lib/telegram-coverage-node.ts). None, or a failure → the event's
   * own sources are counted, so a post is held for the roundup, never made up.
   */
  countOutlets?: (events: ReadonlyArray<{ tracker: string; event: EventLike }>) => ReadonlyMap<string, number>;
  /** Relevance an update needs for its own post; default RELEVANCE_MIN (tests of the layout pass 0). */
  relevanceMin?: number;
}

/**
 * Exit codes of scripts/telegram-channel.ts:
 *  0 — nothing to post, everything posted, or secrets missing (warned).
 *  1 — at least one post was rejected or has an unknown outcome. Both are
 *      recorded in the sent log and alerted privately; a re-run never
 *      re-posts them.
 */
export async function runChannelUpdates(deps: RunDeps): Promise<number> {
  const {
    env, loadTrackers, loadSentLog, saveSentLog, alert, fetchFn = fetch,
    now = () => new Date(), log = console.log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = deps;
  const isLive = deps.isLive ?? ((url: string) => pageIsLive(url, fetchFn));
  const lang: ChannelLang = deps.lang ?? 'en';
  const tag = lang === 'es' ? '[telegram-es]' : '[telegram]';
  const token = env.TELEGRAM_BOT_TOKEN ?? '';
  let chatId: string;
  if (lang === 'es') {
    chatId = spanishChannels(env).telegramChatId ?? '';
    if (!chatId) {
      log(missingSpanishWarning('telegram', 'tracker updates'));
      return 0;
    }
    if (!token) {
      log('::warning::TELEGRAM_BOT_TOKEN not set — no tracker update was posted to the Spanish channel');
      return 0;
    }
    const problem = spanishTelegramProblem(env);
    if (problem) {
      log(`::error::${problem}`);
      return 1;
    }
  } else {
    chatId = env.TELEGRAM_CHANNEL_ID ?? '';
    if (!token || !chatId) {
      log('::warning::TELEGRAM_BOT_TOKEN / TELEGRAM_CHANNEL_ID not set — no tracker update was posted to the public channel');
      return 0;
    }
    if (env.TELEGRAM_ALERT_CHAT_ID && env.TELEGRAM_ALERT_CHAT_ID === chatId) {
      // Not an infra problem this script can publish about: the guard exists so
      // nothing meant for ops ever lands in the public channel.
      log('::error::TELEGRAM_ALERT_CHAT_ID equals TELEGRAM_CHANNEL_ID — refusing to run with ops and public chats merged');
      return 1;
    }
  }

  let sentLog = loadSentLog();
  const save = () => saveSentLog(pruneSentLog(sentLog, now()));

  // First, posts of earlier runs that still link the tracker: edit them to
  // the event page once it is deployed (telegram-notify also runs when the
  // deploy finishes). An edit is idempotent, so an unknown outcome is retried.
  for (const e of sentLog.entries) {
    const pending = e.linkEdit;
    if (!pending) continue;
    if (now().toISOString() > pending.until || typeof e.telegramMessageId !== 'number') {
      delete e.linkEdit;
      e.linkEditSkipped = 'event page not live within the edit window';
      save();
      log(`${tag} event page of ${e.key} not live within ${LINK_EDIT_WINDOW_MINUTES} min — the post keeps the tracker link`);
      continue;
    }
    if (!(await isLive(pending.eventUrl))) continue;
    const edit = await editUpdate({ token, chatId, messageId: e.telegramMessageId,
      // News may have been written into it since: only the link changes.
      text: e.post && pending.foot ? composeStory({ ...e.post, foot: pending.foot }, lang) : pending.text, viaPhoto: pending.viaPhoto, fetchFn });
    if (edit.status === 'edited') {
      if (e.post && pending.foot) e.post = { ...e.post, foot: pending.foot, url: pending.eventUrl.split('?')[0] };
      delete e.linkEdit;
      e.linkEditedAt = now().toISOString();
      save();
      log(`${tag} ✓ ${e.key}: message ${e.telegramMessageId} now links the event page`);
    } else if (edit.status === 'rejected') {
      delete e.linkEdit;
      e.linkEditSkipped = `edit rejected (HTTP ${edit.httpStatus}${edit.description ? `: ${edit.description}` : ''})`;
      save();
      log(`::warning::${tag} could not edit ${e.key} to the event link (HTTP ${edit.httpStatus} ${edit.description}) — it keeps the tracker link`);
    } else {
      log(`::warning::${tag} edit of ${e.key} has an unknown outcome (${edit.reason}) — retried on the next run`);
    }
  }

  const trackers = loadTrackers();
  const bySlug = new Map(trackers.map((t) => [t.slug, t]));
  const started = now();
  // The Spanish channel posts only what has a Spanish summary: no
  // translation of ours, no English text.
  const updates = trackers
    .flatMap((t) => hourlyUpdatesFor(t, started, Math.max(UPDATE_WINDOW_HOURS, ROUNDUP_WINDOW_HOURS)))
    // Nor a summary of something else than the event it would link.
    .filter((u) => {
      if (lang === 'en') return true;
      const t = bySlug.get(u.tracker)!;
      const event = eventForUpdate(u, t)?.event;
      return !!u.summaryEs && (!event || summaryIsAbout(u.summary, event, topicWords(t)));
    });
  const postedRecently = recentlyPosted(sentLog, started);
  const activity = new Map<string, number>();
  const priority = (u: HourlyUpdate) => {
    const t = bySlug.get(u.tracker);
    if (t && !activity.has(t.slug)) activity.set(t.slug, trackerActivity(t, started));
    return updatePriority(u, t, started, { postedRecently, activity: activity.get(u.tracker) });
  };
  // The same story from two trackers (ukraine and ukraine-war), or again
  // within DUPLICATE_WINDOW_HOURS, is posted once: the best-ranked copy.
  const known = settledKeys(sentLog);
  const prints = new Map(updates.map((u) => [u.key, storyPrint(u, bySlug.get(u.tracker))]));
  const hoursAgo = (h: number) => new Date(started.getTime() - h * 3_600_000).toISOString();
  const posted = sentLog.entries
    .filter((e) => (e.status === 'sent' || e.status === 'unknown' || e.status === 'roundup') && e.sentAt >= hoursAgo(DUPLICATE_URL_WINDOW_HOURS) && e.story)
    // Past DUPLICATE_WINDOW_HOURS only a shared article counts: a daily toll reads alike every day.
    .map((e) => ({ key: e.key, story: e.sentAt >= hoursAgo(DUPLICATE_WINDOW_HOURS) ? e.story! : { urls: e.story!.urls, words: [] } }));
  const fresh = updates.filter((u) => !known.has(u.key));
  // How much each one matters: outlets on the story now, deaths, a completed event.
  const found = new Map(fresh.map((u) => [u.key, bySlug.has(u.tracker) ? eventForUpdate(u, bySlug.get(u.tracker)!)?.event ?? null : null]));
  let outlets: ReadonlyMap<string, number> = new Map();
  try {
    outlets = deps.countOutlets?.(fresh.flatMap((u) => (found.get(u.key) ? [{ tracker: u.tracker, event: found.get(u.key)! }] : []))) ?? outlets;
  } catch (err) {
    log(`::warning::${tag} could not count the outlets on each story (${String(err)}) — only the sources each event cites are counted`);
  }
  const postsOf = (slug: string) => sentLog.entries
    .filter((e) => (e.status === 'sent' || e.status === 'unknown') && e.sentAt >= hoursAgo(UPDATE_WINDOW_HOURS) && e.key.split('::')[1] === slug).length;
  const relevance = new Map<string, Relevance>(fresh.map((u) => {
    const event = found.get(u.key);
    const cited = new Set((event?.sources ?? []).filter((s) => (sourceTier(s) ?? 4) <= 3).map((s) => sourceOrigin(s)).filter(Boolean)).size;
    return [u.key, relevanceOf({
      title: event?.title || u.summary,
      tracker: bySlug.get(u.tracker) ?? { slug: u.tracker },
      outlets: Math.max(cited, event ? outlets.get(`${u.tracker}/${event.id}`) ?? 0 : 0),
      unverified: event?.status === 'unverified',
      recorded: !!event,
      recentPosts: postsOf(u.tracker),
      now: started,
    })];
  }));
  const bar = deps.relevanceMin ?? RELEVANCE_MIN;
  const scoreOf = (u: HourlyUpdate) => relevance.get(u.key)?.score ?? 0;
  // Most relevant first, then the priority (source tier, activity, recency).
  const ranked = fresh
    .map((u) => ({ u, r: scoreOf(u), p: priority(u) }))
    .sort((a, b) => b.r - a.r || b.p - a.p || b.u.generatedAt.localeCompare(a.u.generatedAt))
    .map((x) => x.u);
  const titleOf = (u: HourlyUpdate) => {
    const t = bySlug.get(u.tracker);
    return { title: (t && eventForUpdate(u, t)?.event?.title) || u.summary, at: u.generatedAt };
  };
  const supersededBy = (u: HourlyUpdate) => updates.find((n) => n.tracker === u.tracker && n.key !== u.key && supersededToll(titleOf(u), titleOf(n)))?.key ?? null;
  const record = (entry: SentEntry) => {
    sentLog = { entries: [...sentLog.entries, entry] };
    save();
  };
  // Alerts are read once per run; an unreadable state.json means no replies.
  let alerts: readonly AlertLike[] = [];
  try {
    alerts = deps.loadAlerts?.() ?? [];
  } catch (err) {
    log(`::warning::${tag} could not read the light scan's alerts (${String(err)}) — updates are posted without replying to them`);
  }

  // One message per story (telegram-stories.ts): what belongs to a story the
  // channel already has is written into its message, oldest first, whatever
  // its relevance — an edit alerts nobody. Only a turn asks for a new message.
  const parts = lang === 'es' ? updatePartsEs : updateParts;
  const pool = storyPool(trackers);
  const factsOf = (u: HourlyUpdate): StoryFacts => {
    const event = found.get(u.key);
    return { tracker: u.tracker, ...(event?.id ? { eventId: event.id } : {}), title: event?.title || u.summary, summary: u.summary, urls: prints.get(u.key)?.urls ?? [] };
  };
  const openPost = (u: HourlyUpdate, m: MessageParts, viaPhoto: boolean, at: string, url = trackerUrl(u.tracker)): StoryPost => {
    const f = factsOf(u);
    return {
      tracker: u.tracker, eventIds: f.eventId ? [f.eventId] : [], titles: [f.title], said: [u.summary.slice(0, 300)],
      deaths: Math.max(deathsOfTheStory(f.title), deathsOfTheStory(u.summary)), kinds: storyKinds(f.title), ...m, viaPhoto, url: url.split('?')[0], updates: [], touchedAt: at,
    };
  };
  const openStories = (): OpenStory[] => sentLog.entries
    .filter((e): e is SentEntry & { post: StoryPost; telegramMessageId: number } => !!e.post && typeof e.telegramMessageId === 'number')
    .map((e) => ({ key: e.key, messageId: e.telegramMessageId, sentAt: e.sentAt, urls: e.story?.urls ?? [], post: e.post }))
    .filter((s) => isOpen(s, started));
  /** Edits one message; false when Telegram will never take it. */
  const write = async (messageId: number, text: string, viaPhoto: boolean, what: string): Promise<EditOutcome['status']> => {
    await sleep(1500);
    const edit = await editUpdate({ token, chatId, messageId, text, viaPhoto, fetchFn });
    if (edit.status === 'rejected') log(`::warning::${tag} Telegram refused to edit message ${messageId} for ${what} (HTTP ${edit.httpStatus} ${edit.description})`);
    if (edit.status === 'unknown') log(`::warning::${tag} edit of message ${messageId} for ${what} has an unknown outcome (${edit.reason}) — tried again next run`);
    return edit.status;
  };
  /** Settled by the story pass, or left for the next run: not for the plan below. */
  const handled = new Set<string>();
  const answers = new Map<string, { messageId: number; why: string }>();
  let edits = 0;
  for (const u of [...fresh].sort((a, b) => a.generatedAt.localeCompare(b.generatedAt))) {
    if (edits >= MAX_EDITS_PER_RUN) break;
    const tracker = bySlug.get(u.tracker);
    if (!tracker) continue;
    const f = factsOf(u);
    const match = storyOf(f, openStories(), pool);
    if (match) {
      const { story } = match;
      const next = storyStep(f, match, scoreOf(u), bar);
      const older = u.generatedAt <= (story.key.split('::')[2] ?? '');
      if (next.step === 'message') {
        answers.set(u.key, { messageId: story.messageId, why: next.why });
        continue;
      }
      if (next.step === 'repeat' || older) {
        handled.add(u.key);
        record({ key: u.key, status: 'duplicate', sentAt: now().toISOString(), reason: `same story as ${story.key}`, story: prints.get(u.key) });
        log(`${tag} nothing new for the story of ${story.key} (${match.how}), not posted: ${u.tracker} (${u.generatedAt})`);
        continue;
      }
      const at = now().toISOString();
      const post = withUpdate(story.post, f, { at, text: updateLine(u, found.get(u.key) ?? null, lang, newsIsSummary(f, story.post)) });
      const status = await write(story.messageId, composeStory(post, lang), post.viaPhoto, u.key);
      const owner = sentLog.entries.find((e) => e.key === story.key && e.post)!;
      if (status === 'edited') {
        edits++;
        handled.add(u.key);
        owner.post = post;
        owner.editedAt = at;
        owner.story = { urls: [...new Set([...story.urls, ...f.urls])].slice(-30), words: owner.story?.words ?? [] };
        record({ key: u.key, status: 'merged', telegramMessageId: story.messageId, sentAt: at, story: prints.get(u.key), reason: match.how });
        log(`${tag} ✎ ${u.tracker} written into message ${story.messageId} (${match.how}), nobody alerted`);
      } else if (status === 'unknown') {
        handled.add(u.key); // an edit is idempotent: the next run writes it again
      } else {
        // The message is gone or closed: the update is judged like any other.
        owner.post = { ...story.post, closed: 'edit refused' };
        save();
      }
      continue;
    }
    // The alert of the same story: its text becomes the confirmed update.
    const alerted = alertForUpdate(u, tracker, alerts, lang, started);
    if (!alerted || sentLog.entries.some((e) => e.telegramMessageId === alerted.messageId)) continue;
    const event = found.get(u.key) ?? null;
    const evUrl = event ? eventUrl(tracker.slug, event, lang) : null;
    const eventLive = evUrl ? await isLive(evUrl) : false;
    const at = now().toISOString();
    const post = openPost(u, parts(u, tracker, { now: started, eventLive }), false, at, eventLive ? evUrl! : undefined);
    const status = await write(alerted.messageId, composeStory(post, lang), false, u.key);
    if (status === 'edited') {
      edits++;
      handled.add(u.key);
      const live = evUrl && !eventLive ? parts(u, tracker, { now: started, eventLive: true }) : null;
      record({
        key: u.key, status: 'merged', telegramMessageId: alerted.messageId, sentAt: at, story: prints.get(u.key), reason: 'alert confirmed', post,
        ...(live ? { linkEdit: linkEditOf(evUrl!, live, false, at, lang) } : {}),
      });
      log(`${tag} ✎ ${u.tracker} confirms alert ${alerted.messageId} (${alerted.how}): written into it, nobody alerted`);
    } else if (status === 'unknown') {
      handled.add(u.key);
    }
  }

  /** Two updates of one new story in the same run: the second waits, and the next run writes it into the first's message. */
  const joins = (u: HourlyUpdate, taken: readonly HourlyUpdate[]) => taken.length > 0 && !!storyOf(factsOf(u), taken.map((t) => ({
    key: t.key, messageId: 0, sentAt: started.toISOString(), urls: prints.get(t.key)?.urls ?? [],
    post: openPost(t, { head: '', text: '', foot: '' }, false, started.toISOString()),
  })), pool);
  const plan = planRun({
    // A turn repeats words and articles of the message it answers: that is why it is one.
    ranked: ranked.filter((u) => !handled.has(u.key)),
    prints: new Map([...prints].filter(([k]) => !answers.has(k))),
    posted, supersededBy, joins, now: started, isRelevant: (u) => scoreOf(u) >= bar, roundupDue: roundupDue(sentLog, started),
  });
  const { toSend, duplicates } = plan;
  const alreadySent = updates.length - ranked.length;
  if (handled.size) log(`${tag} ${edits} written into messages already in the channel, ${handled.size - edits} with nothing new or waiting for their edit`);
  log(`${tag} ${updates.length} hourly update(s)${lang === 'es' ? ' with a Spanish summary' : ''} in the last ${ROUNDUP_WINDOW_HOURS} h across ${trackers.length} trackers: ` +
    `${alreadySent} already handled, ${duplicates.length} duplicate(s), ${toSend.length} to post, ${plan.waiting.length} waiting` +
    `${plan.roundup.length ? ` (${plan.roundup.length} into tonight's roundup)` : ''}`);

  for (const d of duplicates) {
    record({ key: d.update.key, status: 'duplicate', sentAt: now().toISOString(), reason: `same story as ${d.of}`, story: prints.get(d.update.key) });
    log(`${tag} same story as ${d.of}, not posted: ${d.update.tracker} (${d.update.generatedAt})`);
  }

  for (const u of plan.waiting) {
    if (plan.roundup.includes(u)) continue;
    const r = relevance.get(u.key);
    log(`${tag} waiting (${scoreOf(u) >= bar ? 'for room' : 'under the bar'}, not recorded, scored again next run): ${u.tracker} (${u.generatedAt}), relevance ${r?.score}: ${r?.why}`);
  }

  let failures = 0;
  for (const [i, u] of toSend.entries()) {
    if (i > 0) await sleep(1500);
    const tracker = bySlug.get(u.tracker)!;
    // The event page exists only once the deploy after this scan has finished
    // (a few minutes, sometimes more): link it only when it answers, else the
    // tracker page, which is always there.
    const found = eventForUpdate(u, tracker);
    const evUrl = found ? eventUrl(tracker.slug, found.event, lang) : null;
    const eventLive = evUrl ? await isLive(evUrl) : false;
    if (evUrl && !eventLive) log(`${tag} event page not deployed yet for ${u.tracker} (${found!.event.id}) — linking the tracker`);
    const message = parts(u, tracker, { now: started, eventLive });
    const text = composeStory({ ...message, updates: [] }, lang);
    const turn = answers.get(u.key);
    const reply = turn ? { messageId: turn.messageId, how: turn.why } : alertForUpdate(u, tracker, alerts, lang, started);
    const outcome = await sendUpdate({ token, chatId, text, photoUrl: trackerImageUrl(u.tracker, started), fetchFn, ...(reply ? { replyTo: reply.messageId } : {}) });
    const sentAt = now().toISOString();
    if (outcome.status === 'sent') {
      // Linked the tracker because the event page was not deployed yet: keep
      // what the message should say once it is, for a later run to edit in.
      const linkEdit = evUrl && !eventLive
        ? linkEditOf(evUrl, parts(u, tracker, { now: started, eventLive: true }), !!outcome.viaPhoto, sentAt, lang) : null;
      record({
        key: u.key, status: 'sent', telegramMessageId: outcome.messageId, sentAt, story: prints.get(u.key),
        post: openPost(u, message, !!outcome.viaPhoto, sentAt, eventLive ? evUrl! : undefined),
        ...(reply ? { replyTo: reply.messageId } : {}),
        ...(linkEdit ? { linkEdit } : {}),
      });
      log(`${tag} ✓ ${u.tracker} posted (message ${outcome.messageId}${outcome.viaPhoto ? ', with card' : ', text only'}` +
        `${eventLive ? `, event ${found!.how}` : linkEdit ? ', tracker link until the event page is live' : ', tracker link'}` +
        `${reply ? `, reply to ${turn ? 'message' : 'alert'} ${reply.messageId} by ${reply.how}` : ''}, relevance ${scoreOf(u)}: ${relevance.get(u.key)?.why})`);
    } else if (outcome.status === 'unknown') {
      failures++;
      record({ key: u.key, status: 'unknown', telegramMessageId: null, sentAt, reason: outcome.reason, story: prints.get(u.key) });
      log(`::warning::Telegram outcome unknown for ${u.tracker}${lang === 'es' ? ' (Spanish channel)' : ''} (${outcome.reason}) — recorded as posted, never retried`);
      alert(`⚠️ Tracker update post for ${u.tracker}${lang === 'es' ? ' (Spanish channel)' : ''}: outcome unknown (${outcome.reason}). Recorded and NOT retried — check the channel.`);
    } else {
      failures++;
      record({ key: u.key, status: 'rejected', telegramMessageId: null, sentAt, reason: `HTTP ${outcome.httpStatus}` });
      log(`::error::Telegram rejected the update post for ${u.tracker}${lang === 'es' ? ' (Spanish channel)' : ''} (HTTP ${outcome.httpStatus})`);
      alert(`⚠️ Telegram rejected the tracker update post for ${u.tracker}${lang === 'es' ? ' (Spanish channel)' : ''} (HTTP ${outcome.httpStatus}). Nothing was published; it will not be retried.`);
    }
  }
  log(`${tag} done: ${toSend.length - failures}/${toSend.length} posted`);

  // Tonight's roundup: one message with the updates still waiting, so what
  // stays under the bar is not lost. Sent as text (no card).
  if (plan.roundup.length) {
    if (toSend.length) await sleep(1500);
    const items: RoundupItem[] = [];
    for (const u of plan.roundup) {
      const tracker = bySlug.get(u.tracker)!;
      const found = eventForUpdate(u, tracker);
      const evUrl = found ? eventUrl(tracker.slug, found.event, lang) : null;
      // In Spanish, the story in Spanish; else in English, and said so: the topic's page opened with another headline.
      const own = lang === 'es' && evUrl ? evUrl.replace(`${BASE_URL}/`, `${BASE_URL}/es/`) : null;
      if (own && (await isLive(own))) { items.push({ update: u, tracker, link: own }); continue; }
      const live = !!evUrl && (await isLive(evUrl));
      const link = live ? evUrl : lang === 'es' ? spanishTrackerUrl(tracker.slug, UTM_ES) : trackerUrl(tracker.slug);
      items.push({ update: u, tracker, link, ...(live && lang === 'es' ? { english: true } : {}) });
    }
    const { text, shown } = formatRoundupMessage(items, lang);
    const outcome = await sendUpdate({ token, chatId, text, fetchFn, silent: true });
    const sentAt = now().toISOString();
    const key = roundupKey(started.toISOString().slice(0, 10));
    if (outcome.status === 'rejected') {
      failures++;
      // Recorded so tonight's runs do not send it again; the items stay unsettled.
      record({ key, status: 'rejected', telegramMessageId: null, sentAt, reason: `HTTP ${outcome.httpStatus}` });
      log(`::error::Telegram rejected the evening roundup${lang === 'es' ? ' (Spanish channel)' : ''} (HTTP ${outcome.httpStatus})`);
      alert(`⚠️ Telegram rejected the evening roundup${lang === 'es' ? ' (Spanish channel)' : ''} of ${plan.roundup.length} tracker update(s) (HTTP ${outcome.httpStatus}). Nothing was published.`);
    } else {
      const messageId = outcome.status === 'sent' ? outcome.messageId : null;
      record({ key, status: outcome.status, telegramMessageId: messageId, sentAt, ...(outcome.status === 'unknown' ? { reason: outcome.reason } : {}) });
      for (const u of plan.roundup) {
        record({ key: u.key, status: 'roundup', telegramMessageId: messageId, sentAt, story: prints.get(u.key) });
      }
      if (outcome.status === 'sent') {
        log(`${tag} ✓ evening roundup posted (message ${messageId}): ${shown} item(s) shown, ${plan.roundup.length - shown} counted`);
      } else {
        failures++;
        log(`::warning::Telegram outcome unknown for the evening roundup${lang === 'es' ? ' (Spanish channel)' : ''} (${outcome.reason}) — recorded as posted, never retried`);
        alert(`⚠️ Evening roundup${lang === 'es' ? ' (Spanish channel)' : ''}: outcome unknown (${outcome.reason}). Recorded and NOT retried — check the channel.`);
      }
    }
  }
  return failures > 0 ? 1 : 0;
}
