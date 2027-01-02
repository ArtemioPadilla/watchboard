/**
 * hourly-light-scan.ts
 *
 * Fast 15-min scan: polls a curated subset of high-signal feeds + Bluesky +
 * Telegram, scores each candidate against active trackers via deterministic
 * keyword matching. HIGH-score (>= 0.85, with substance gate) → posts to
 * Telegram for instant alerting AND queues to public/_hourly/pending-candidates.json
 * so the next heavy scan promotes it to AI triage + tracker data update. MODERATE
 * (>= MODERATE_THRESHOLD) → pending only. LOW → discarded to audit log.
 *
 * Telegram is an alert channel; only the heavy scan writes tracker data. Both
 * paths queue to pending so high-confidence breaking news actually reaches
 * the tracker's events file.
 *
 * The public alert (scripts/lib/alert-format.ts) leads with the cleaned
 * headline, adds one line of context from the matched tracker's own data
 * (loadAlertContext), links the tracker and ends with "Automated alert, not
 * yet verified · publisher (tier N)". It goes out only from a tier 1–2
 * publisher or with two independent publishers on the story (C-05); the rest
 * is queued without alerting. Each recorded alert is copied to Bluesky after
 * Telegram (P-10), under a pre-chosen rkey, with the tracker as a link card.
 *
 * This scan is the only writer of the queue. The heavy scan records a
 * decision per triaged URL in public/_hourly/heavy-triage.json, and the next
 * light run drops those entries from the queue (`splitPending`).
 *
 * No LLM call — by design, this path is keyword-only.
 */
import { pathToFileURL } from 'node:url';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { XMLParser } from 'fast-xml-parser';
import {
  type Candidate,
  type PendingCandidate,
  type PendingCandidates,
  type TriageLogEntry,
  type HourlyState,
  type AlertedEntry,
  type SkipCounts,
  PATHS,
  loadState,
  saveState,
  loadPending,
  savePending,
  splitPending,
  loadHeavyDecidedUrls,
  heavyDecisionsPath,
  PENDING_MAX_AGE_HOURS,
  STRONG_PENDING_SCORE,
  STRONG_PENDING_ALERT_HOURS,
  normalizeCandidate,
  feedSummary, outletUrl,
  parsePublishedAt,
  checkFreshness,
  withTimeout,
  bump,
  formatSkips,
  SOURCE_FETCH_TIMEOUT_MS,
} from './hourly-types.js';
import { buildKeywordIndices, routeCandidate, hasSubstance as hasSubstanceFor, HIGH_THRESHOLD, MODERATE_THRESHOLD, type RouteResult } from '../src/lib/keyword-match.js';
import { pollRealtimeSources } from '../src/lib/realtime-sources.js';
import { LIGHT_FEEDS, type LightFeed } from '../src/lib/tracker-feeds.js';
import {
  applyObservations,
  failedObservation,
  observeDates,
  planHealthAlert,
  summarizeHealth,
  type SourceObservation,
} from './lib/source-health.js';
import { loadHealthFile, saveHealthFile } from './lib/source-health-node.js';
import { appendTriageEntries, readTriageLog } from '../src/lib/triage-log.js';
import { buildAlertsFile } from '../src/lib/alerts-file.js';
import { eventPermalink } from '../src/lib/event-slug.js';
import { parseGdacsRss, buildGdacsFile, gdacsToCandidates, GDACS_RSS_URL } from './lib/gdacs.js';
import { loadAllTrackers } from './lib/load-trackers-node.js';
import { refreshGazetteerFile } from './lib/gazetteer-node.js';
import { loadCatalog } from './ontology/extract-entities.js';
import { talkOfTheDay, wideStories, WIDE_REASON, WIDE_SCORE } from './lib/wide-stories.js';
import { loadEntityAnchors } from './lib/entity-anchors-node.js';
import { collectRecentEventUrls } from './lib/event-urls-node.js';
import { geoparse } from '../src/lib/gazetteer.js';
import { buildCountryMatcher, countryTrackers } from './self-heal/country-trackers.js';
import { loadStates } from './self-heal/states.js';
import {
  formatTelegramAlert,
  formatBlueskyAlert,
  publisherOf,
  guessAlertLang,
  headlineLang,
  isPublicAlert,
  countIndependentSources,
  cleanHeadline,
  pickAlertContext,
  CONTEXT_MAX_AGE_DAYS,
  type AlertContext,
  type AlertInput,
  type AlertLang,
  type BlueskyAlertRecord,
  type BlueskyCard,
  type ContextEvent,
  type ContextKpi,
} from './lib/alert-format.js';
import { alertWorthiness, refersBack } from './lib/alert-worthiness.js';
import { RELEVANCE_MIN, relevanceOf, reportedDeaths } from './lib/telegram-relevance.js';
import { bigStories } from './lib/big-stories.js';
import { tellsNews } from './ci/heavy-dispatch.js';
import { breakingFeed } from './lib/breaking-feed.js';
import { BREAKING_HOURS } from '../src/lib/breaking-live.js';
import { topicName } from '../src/lib/local-text.js';
import { SUPPORTED_LOCALES } from '../src/i18n/locales.js';
import { toldInChannel, type ChannelTold } from './lib/channel-told.js';
import type { SentLog } from './lib/telegram-updates.js';
import { buildPool } from '../src/lib/coverage/cluster.js';
import { buildToldIndex, loadFiledEvents, TOLD_DAYS, type ToldMatch } from './lib/told-stories.js';
import { createPostOnce, type BskyRecordClient } from './lib/bsky-retry.js';
import {
  missingSpanishWarning, servedSpanishFile, spanishBlueskyProblem, spanishChannels, spanishTelegramProblem,
  SPANISH_SECRETS,
} from './lib/spanish-channels.js';

import { topicKeyOf, sameTopic, sameTopicElsewhere } from './lib/topic-key.js';
// Moved to scripts/lib/topic-key.ts so telegram-updates.ts can match an
// update to its alert without importing this script; re-exported for callers.
export { topicKeyOf, sameTopic };

// HIGH_THRESHOLD / MODERATE_THRESHOLD live in src/lib/keyword-match.ts (shared with alert-severity).

// ── Telegram noise control ───────────────────────────────────────────────────
// This scan runs every 15 minutes and, until now, posted every candidate that
// cleared the substance gate. Deduplication was by URL only, so one story
// covered by Reuters, AP and the BBC was three URLs and three near-identical
// posts to a public channel with outside subscribers.
//
// Two limits, deliberately blunt: a topic fingerprint so the same story is not
// repeated, and a daily cap so an unusually busy news day cannot flood the
// channel regardless. telegram-channel.ts already caps itself at 10/day; this
// path had no cap at all.
/** Hours a topic stays suppressed after being alerted. */
const TOPIC_COOLDOWN_HOURS = 12;
/**
 * A toll this large, told again with the same figure within these hours, is the
 * same story: "Kinshasa floods kill at least 115" went out on 25 Dec 2026 and
 * again 24 hours later, past the cooldown.
 */
export const REPEATED_TOLL_MIN = 10;
export const REPEATED_TOLL_HOURS = 72;
/** Max light-scan alerts per day and language channel, across all trackers.
 *  A flood guard only: what decides whether an alert is worth sending is
 *  alertWorthiness (scripts/lib/alert-worthiness.ts), not this number. */
const ALERT_DAILY_CAP = 6;
export type { LightFeed };
/** The light scan's feeds live in src/lib/tracker-feeds.ts with every other
 *  feed the scans poll; re-exported for callers and tests. */
export const LIGHT_RSS_FEEDS: LightFeed[] = LIGHT_FEEDS;

const ITEMS_PER_FEED = 25;

/**
 * Parse one RSS 2.0 / Atom document into candidates dated by the item's own
 * publication date (`pubDate`, Atom `published`/`updated`, or `dc:date`).
 *
 * Items used to be stamped with the scan time, so nothing downstream could
 * tell a story from this morning from one that had sat on the feed for a week,
 * and once `seen` forgot the URL it came back as new. Undated items and items
 * older than MAX_ITEM_AGE_HOURS are now dropped and counted in `skipped`.
 */
export function parseLightFeedItems(
  xml: string,
  feed: LightFeed,
  now: Date = new Date(),
  skipped: SkipCounts = {},
  /** Collects every item's publication date, stale ones included (source health). */
  dates: (string | null)[] = [],
): Candidate[] {
  const parser = new XMLParser({ ignoreAttributes: false });
  const doc = parser.parse(xml);
  // RSS 2.0, Atom, or RSS 1.0 (RDF: items sit beside the channel, dated by dc:date).
  const rawItems: unknown = doc?.rss?.channel?.item ?? doc?.feed?.entry ?? doc?.['rdf:RDF']?.item ?? [];
  // A feed with a single item parses to an object, not an array.
  const items: any[] = Array.isArray(rawItems) ? rawItems : rawItems ? [rawItems] : [];
  const out: Candidate[] = [];
  for (const item of items) dates.push(parsePublishedAt(item?.pubDate ?? item?.published ?? item?.updated ?? item?.['dc:date']));
  for (const item of items.slice(0, ITEMS_PER_FEED)) {
    const title = item.title?.['#text'] ?? item.title ?? '';
    const link = item.link?.['#text'] ?? item.link?.['@_href'] ?? item.link ?? item.guid?.['#text'] ?? item.guid ?? '';
    if (!title || !link || typeof link !== 'string') continue;
    const ts = parsePublishedAt(item.pubDate ?? item.published ?? item.updated ?? item['dc:date']);
    const stale = checkFreshness(ts, now);
    if (stale || !ts) { bump(skipped, stale ?? 'undated'); continue; }
    const summary = feedSummary(item.description ?? item.summary ?? item['media:description'], String(title));
    const outlet = outletUrl(item.source);
    out.push(normalizeCandidate(
      { title: String(title), url: link, source: feed.source, timestamp: ts },
      null,
      'rss',
      { sourceTier: feed.tier, ...(summary ? { summary } : {}), ...(outlet ? { outletUrl: outlet } : {}) },
    ));
  }
  return out;
}

/** Poll the light RSS feeds concurrently, each under its own deadline (request
 *  and body). A failing or hung feed costs at most `timeoutMs` and never
 *  affects the others. */
export async function pollLightFeeds(opts: {
  feeds?: LightFeed[];
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  now?: Date;
  /** Receives one health observation per feed (source-health.ts). */
  onObservation?: (o: SourceObservation) => void;
} = {}): Promise<Candidate[]> {
  const doFetch = opts.fetchImpl ?? ((url: string, init: RequestInit) => fetch(url, init));
  const ms = opts.timeoutMs ?? SOURCE_FETCH_TIMEOUT_MS;
  const now = opts.now ?? new Date();
  const results = await Promise.all((opts.feeds ?? LIGHT_RSS_FEEDS).map(async (f) => {
    try {
      const xml = await withTimeout(`rss ${f.source}`, ms, async (signal) => {
        const res = await doFetch(f.url, { headers: { 'User-Agent': 'WatchboardLightScan/1.0' }, signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      });
      const skipped: SkipCounts = {};
      const dates: (string | null)[] = [];
      const cands = parseLightFeedItems(xml, f, now, skipped, dates);
      if (dates.length === 0 && !/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) throw new Error('not an RSS, Atom or RDF document');
      opts.onObservation?.({ id: f.url, kind: f.url.includes('news.google.com') ? 'gnews' : 'rss', ok: true, ...observeDates(dates, now) });
      console.log(`[light-scan] rss ${f.source}: ${cands.length} fresh, skipped ${formatSkips(skipped)}`);
      return cands;
    } catch (err) {
      opts.onObservation?.(failedObservation(f.url, f.url.includes('news.google.com') ? 'gnews' : 'rss', (err as Error).message));
      console.warn(`[light-scan] rss fetch failed for ${f.url}:`, (err as Error).message);
      return [];
    }
  }));
  return results.flat();
}

function dedup(cands: Candidate[], seenUrls: Set<string>): Candidate[] {
  const fresh: Candidate[] = [];
  for (const c of cands) {
    if (seenUrls.has(c.url)) continue;
    seenUrls.add(c.url);
    fresh.push(c);
  }
  return fresh;
}

/** Outcome of one public Telegram send.
 *  - `sent`: HTTP 2xx with a numeric `result.message_id`.
 *  - `rejected`: Telegram did not publish (HTTP 4xx, missing credentials, or a
 *    DNS / connection-refused error that never reached Telegram). Safe to retry.
 *  - `unknown`: it may have published (timeout, reset, HTTP 5xx, 2xx with no
 *    id). Never retried: a lost alert is better than a duplicate public post
 *    (owner question 7 default). */
export type SendOutcome = 'sent' | 'rejected' | 'unknown';

/** Written in the triage log when an alert went to Bluesky and not to Telegram; the metrics read it. */
export const HELD_FROM_TELEGRAM = 'held from Telegram';

/**
 * Whether an alert, already fit to be public, is big enough for a phone to
 * ring: the bar of the Telegram updates (telegram-relevance.ts), on the
 * outlets the scan has seen. Below it the story is not lost: the heavy scan
 * files it with its sources, and its update has a message when it reaches the
 * bar. Replayed on the 99 alerts of 7-25 December 2026, most came hours after
 * the channel had the story, or were a statement. `told`: the channel's own
 * message about it (scripts/lib/channel-told.ts).
 */
export function telegramAlertHold(
  title: string, tracker: { slug: string; name?: string; shortName?: string }, sources: number, now: Date = new Date(), told: ChannelTold | null = null,
): string | null {
  if (told) return `${HELD_FROM_TELEGRAM} (the channel has it in message ${told.messageId ?? '?'}, ${told.key})`;
  const r = relevanceOf({ title: cleanHeadline(title), tracker, outlets: sources, now });
  return r.score >= RELEVANCE_MIN ? null : `${HELD_FROM_TELEGRAM} (relevance ${r.score} of ${RELEVANCE_MIN}: ${r.why})`;
}

const NEVER_REACHED = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED']);
const TELEGRAM_TIMEOUT_MS = 15_000;

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
type Env = Record<string, string | undefined>;

/** Outcome of the Bluesky copy of an alert.
 *  - `sent`: the post exists (possibly found after a lost response).
 *  - `failed`: it does not; ops are told privately. Never retried by a later
 *    scan, so a Bluesky outage can cost the Bluesky copy but never doubles it.
 *  - `skipped`: no BLUESKY_HANDLE / BLUESKY_PASSWORD, nothing attempted. */
export interface BlueskyResult { outcome: 'sent' | 'failed' | 'skipped'; uri?: string; error?: string }

/** One public alert, its texts already formatted (see scripts/lib/alert-format.ts). */
export interface PublicAlert {
  title: string;
  url: string;
  score: number;
  tracker: string;
  topicKey: string;
  /** HTML for Telegram's parse_mode "HTML" (alert-format escapes it). */
  telegramText: string;
  /** Link preview target: the tracker page, so the preview is its card. */
  telegramPreviewUrl?: string;
  bluesky: BlueskyAlertRecord;
  /** The message's language: 'es' goes only to the Spanish channels. */
  lang: AlertLang;
  /** Why Telegram does not get it (telegramAlertHold); Bluesky still does. */
  holdTelegram?: string | null;
}

export interface AlertResult {
  /** The Telegram outcome; it alone decides whether the alert is recorded. */
  outcome: SendOutcome;
  /** Nothing went to Telegram, on purpose: nothing to retry. */
  held?: boolean;
  /** When the alert was recorded as sent (outcome `sent` or `unknown`). */
  alertedAt?: string;
  bluesky?: BlueskyResult;
}

/** Post one public alert and record it in `state.alerted`, writing state.json
 *  at once. A `sent` post is recorded so a crash later in the scan (or a
 *  re-run) never re-sends it. An `unknown` post is recorded too, flagged
 *  `uncertain`, so it counts toward the cooldown and daily cap and is never
 *  re-sent; `onUncertain` raises the private ops notice. Only `rejected`
 *  leaves state untouched for the caller to queue a retry.
 *
 *  Bluesky (P-10) gets the same alert only once it is recorded, after the
 *  state is on disk: Telegram is never delayed or blocked by it, and the
 *  daily cap and topic cooldown — both read from `state.alerted` — govern
 *  both channels. A Telegram `rejected` alert reaches Bluesky when the next
 *  scan's retry succeeds, so each recorded alert is posted there at most once.
 *  A Bluesky failure is reported through `onBlueskyFailed`, never thrown. */
export async function alertAndRecord(
  state: HourlyState,
  alert: PublicAlert,
  deps: {
    /** The Telegram send; return the message id with the outcome when known
     *  (postTelegramDetailed), so the tracker update can reply to the alert. */
    post: (text: string, alert: PublicAlert) => Promise<SendOutcome | TelegramSend>;
    save: (s: HourlyState) => void;
    onUncertain?: (cand: { title: string; url: string; tracker: string }) => unknown;
    postBluesky?: (record: BlueskyAlertRecord) => Promise<BlueskyResult>;
    onBlueskyFailed?: (cand: { title: string; url: string; tracker: string }, error: string) => unknown;
    now?: () => Date;
  },
): Promise<AlertResult> {
  if (alert.holdTelegram && !deps.postBluesky) return { outcome: 'rejected', held: true };
  const sent = alert.holdTelegram ? 'sent' : await deps.post(alert.telegramText, alert);
  const outcome = typeof sent === 'string' ? sent : sent.outcome;
  const messageId = typeof sent === 'string' ? undefined : sent.messageId;
  if (outcome === 'rejected') return { outcome };
  const alertedAt = (deps.now ?? (() => new Date()))().toISOString();
  (state.alerted ??= []).push({
    tracker: alert.tracker,
    topicKey: alert.topicKey,
    ts: alertedAt,
    ...(reportedDeaths(alert.title) >= REPEATED_TOLL_MIN ? { deaths: reportedDeaths(alert.title) } : {}),
    ...(outcome === 'unknown' ? { uncertain: true } : {}),
    ...(alert.lang === 'es' ? { lang: 'es' as const } : {}),
    ...(alert.url ? { url: alert.url } : {}),
    ...(outcome === 'sent' && typeof messageId === 'number' ? { telegramMessageId: messageId } : {}),
    ...(alert.holdTelegram ? { telegram: 'held' as const } : {}),
  });
  deps.save(state);
  if (outcome === 'unknown') await deps.onUncertain?.(alert);
  let bluesky: BlueskyResult | undefined;
  if (deps.postBluesky) {
    try {
      bluesky = await deps.postBluesky(alert.bluesky);
    } catch (err) {
      bluesky = { outcome: 'failed', error: err instanceof Error ? err.message : String(err) };
    }
    if (bluesky.outcome === 'failed') await deps.onBlueskyFailed?.(alert, bluesky.error ?? 'unknown error');
  }
  return { outcome, alertedAt, ...(alert.holdTelegram ? { held: true } : {}), ...(bluesky ? { bluesky } : {}) };
}

/** A Telegram send with the message id Telegram returned (`sent` only). */
export interface TelegramSend { outcome: SendOutcome; messageId?: number }

type PostTelegramOpts = { fetchImpl?: FetchLike; env?: Env; timeoutMs?: number; previewUrl?: string; chatId?: string };

/** Post a formatted alert to the public Telegram channel and classify the
 *  outcome (see SendOutcome). Only `rejected` may be retried by a later scan. */
export async function postTelegram(text: string, opts: PostTelegramOpts = {}): Promise<SendOutcome> {
  return (await postTelegramDetailed(text, opts)).outcome;
}

/** postTelegram, keeping the `message_id` of a `sent` post: it is recorded in
 *  `state.alerted` so the tracker update for the story can answer the alert. */
export async function postTelegramDetailed(text: string, opts: PostTelegramOpts = {}): Promise<TelegramSend> {
  const env = opts.env ?? process.env;
  const doFetch = opts.fetchImpl ?? (fetch as FetchLike);
  const token = env.TELEGRAM_BOT_TOKEN;
  // The English channel unless the caller names another (the Spanish one).
  const chatId = opts.chatId ?? env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.warn('[light-scan] TELEGRAM_BOT_TOKEN/CHAT_ID missing; skipping post');
    return { outcome: 'rejected' };
  }
  // HTML, not Markdown: headlines routinely contain `_`, `*`, `[`, `]`, `(`,
  // `)` which Markdown treats as formatting, while formatTelegramAlert escapes
  // `&`, `<`, `>` in everything it did not write itself. The link preview is
  // pinned to the tracker page so the card shows Watchboard, not the outlet.
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? TELEGRAM_TIMEOUT_MS);
  try {
    const res = await doFetch(`${env.TELEGRAM_API_BASE || 'https://api.telegram.org'}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        link_preview_options: opts.previewUrl ? { url: opts.previewUrl, prefer_large_media: true } : { is_disabled: false },
      }),
      signal: ac.signal,
    });
    if (res.ok) {
      let id: unknown;
      try { id = ((await res.json()) as { result?: { message_id?: unknown } })?.result?.message_id; } catch { /* unreadable body */ }
      if (typeof id === 'number') return { outcome: 'sent', messageId: id };
      console.warn(`[light-scan] telegram HTTP ${res.status} without message_id — outcome unknown, not retrying`);
      return { outcome: 'unknown' };
    }
    const body = await res.text().catch(() => '');
    if (res.status >= 400 && res.status < 500) {
      console.warn(`[light-scan] telegram rejected the post (HTTP ${res.status}):`, body);
      return { outcome: 'rejected' };
    }
    console.warn(`[light-scan] telegram HTTP ${res.status} — outcome unknown, not retrying:`, body);
    return { outcome: 'unknown' };
  } catch (err) {
    const code = (err as { cause?: { code?: string } }).cause?.code;
    if (code && NEVER_REACHED.has(code)) {
      console.warn(`[light-scan] telegram unreachable (${code}); will retry next scan`);
      return { outcome: 'rejected' };
    }
    console.warn('[light-scan] telegram post outcome unknown, not retrying:', (err as Error).message);
    return { outcome: 'unknown' };
  } finally {
    clearTimeout(timer);
  }
}

/** The record calls plus blob upload, for the link card's image. */
export interface BskyAlertClient extends BskyRecordClient {
  /** Upload bytes; resolves to the blob ref an embed's `thumb` takes. */
  uploadBlob?(data: Uint8Array, encoding: string): Promise<unknown>;
}

/** Bluesky's limit for an uploaded image blob, in bytes. */
export const BSKY_BLOB_MAX_BYTES = 1_000_000;
const THUMB_TIMEOUT_MS = 10_000;

/**
 * The tracker's OG image as a card thumbnail. The OG PNGs run to ~1 MB
 * (ukraine.png was 1,000,282 bytes on 2026-12-15, over Bluesky's blob
 * limit), so it is re-encoded as a 1200-px JPEG with sharp, already a
 * dependency. Null on any failure: the card then goes out without an image.
 */
export async function fetchCardThumb(url: string, fetchImpl: FetchLike = fetch as FetchLike): Promise<{ data: Uint8Array; mime: string } | null> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), THUMB_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: ac.signal } as RequestInit);
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !type.startsWith('image/')) {
      console.warn(`[light-scan] card image ${url}: HTTP ${res.status} ${type}`);
      return null;
    }
    const raw = new Uint8Array(await res.arrayBuffer());
    try {
      const { default: sharp } = await import('sharp');
      const jpeg = await sharp(raw).resize({ width: 1200, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
      if (jpeg.length <= BSKY_BLOB_MAX_BYTES) return { data: new Uint8Array(jpeg), mime: 'image/jpeg' };
    } catch (err) {
      console.warn('[light-scan] card image re-encode failed:', (err as Error).message);
    }
    return raw.length <= BSKY_BLOB_MAX_BYTES ? { data: raw, mime: type } : null;
  } catch (err) {
    console.warn(`[light-scan] card image ${url} failed:`, (err as Error).message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The `app.bsky.embed.external` card for an alert's tracker. The image is
 * uploaded before the post is created, so createPostOnce's retries reuse
 * one blob and the no-double-post guarantee is unchanged. An image that
 * cannot be fetched or uploaded leaves a card without one, never a failed post.
 */
export async function buildCardEmbed(
  client: BskyAlertClient,
  card: BlueskyCard,
  fetchThumb: (url: string) => Promise<{ data: Uint8Array; mime: string } | null>,
): Promise<Record<string, unknown>> {
  let thumb: unknown;
  if (client.uploadBlob) {
    try {
      const img = await fetchThumb(card.thumbUrl);
      if (img) thumb = await client.uploadBlob(img.data, img.mime);
    } catch (err) {
      console.warn('[light-scan] card image upload failed, posting the card without it:', (err as Error).message);
    }
  }
  return {
    $type: 'app.bsky.embed.external',
    external: { uri: card.uri, title: card.title, description: card.description, ...(thumb ? { thumb } : {}) },
  };
}

/** The env names of a Bluesky account's credentials: the English account
 *  (BLUESKY_HANDLE / BLUESKY_PASSWORD) or the Spanish one (…_ES). */
function blueskyVars(account: AlertLang): { handle: string; password: string } {
  return account === 'es'
    ? { handle: SPANISH_SECRETS.blueskyHandle, password: SPANISH_SECRETS.blueskyPassword }
    : { handle: 'BLUESKY_HANDLE', password: 'BLUESKY_PASSWORD' };
}

/** Log in with BLUESKY_HANDLE / BLUESKY_PASSWORD (the secrets the video and
 *  social posters already use), or the Spanish account's. Null when either is missing. */
async function loginBluesky(env: Env, account: AlertLang = 'en'): Promise<BskyAlertClient | null> {
  const vars = blueskyVars(account);
  const handle = env[vars.handle];
  const password = env[vars.password];
  if (!handle || !password) return null;
  const { BskyAgent } = await import('@atproto/api');
  const agent = new BskyAgent({ service: 'https://bsky.social' });
  await agent.login({ identifier: handle, password });
  const did = agent.session?.did;
  if (!did) throw new Error('Bluesky login returned no session');
  return {
    did,
    createRecord: async (input) => (await agent.com.atproto.repo.createRecord(input)).data,
    getRecord: async (input) => (await agent.com.atproto.repo.getRecord(input)).data,
    uploadBlob: async (data, encoding) => (await agent.uploadBlob(data, { encoding })).data.blob,
  };
}

/**
 * Post the Bluesky copy of an alert. The rkey is chosen before the first
 * attempt (createPostOnce), so a lost response is looked up instead of being
 * posted again. One login per scan, shared by every alert of the run. A
 * record's `card` becomes the tracker link card (buildCardEmbed).
 */
export function makeBlueskyPoster(opts: {
  env?: Env;
  /** Which account posts: the English one (default) or the Spanish one. */
  account?: AlertLang;
  login?: (env: Env, account: AlertLang) => Promise<BskyAlertClient | null>;
  fetchThumb?: (url: string) => Promise<{ data: Uint8Array; mime: string } | null>;
  sleep?: (ms: number) => Promise<void>;
  delaysMs?: readonly number[];
  now?: () => Date;
} = {}): (record: BlueskyAlertRecord) => Promise<BlueskyResult> {
  const env = opts.env ?? process.env;
  const account = opts.account ?? 'en';
  const vars = blueskyVars(account);
  const login = opts.login ?? loginBluesky;
  let client: Promise<BskyAlertClient | null> | null = null;
  let warned = false;
  return async (record) => {
    // A record in the other language never reaches this account.
    const recordLang: AlertLang = record.langs.includes('es') ? 'es' : 'en';
    if (recordLang !== account) {
      console.warn(`[light-scan] ::error::refused a ${recordLang} alert on the ${account} Bluesky account`);
      return { outcome: 'skipped' };
    }
    if (!env[vars.handle] || !env[vars.password]) {
      if (!warned) {
        console.warn(account === 'es'
          ? `[light-scan] ${missingSpanishWarning('bluesky', 'Spanish alerts')}`
          : '[light-scan] ::warning::BLUESKY_HANDLE/BLUESKY_PASSWORD missing — alerts go to Telegram only');
      }
      warned = true;
      return { outcome: 'skipped' };
    }
    if (account === 'es') {
      const problem = spanishBlueskyProblem(env);
      if (problem) {
        if (!warned) console.warn(`[light-scan] ::error::${problem}`);
        warned = true;
        return { outcome: 'skipped' };
      }
    }
    try {
      client ??= login(env, account);
      const c = await client;
      if (!c) return { outcome: 'skipped' };
      const { card, ...fields } = record;
      const embed = card ? await buildCardEmbed(c, card, opts.fetchThumb ?? ((u) => fetchCardThumb(u))) : undefined;
      const post = await createPostOnce(
        c,
        { ...fields, ...(embed ? { embed } : {}), createdAt: (opts.now ?? (() => new Date()))().toISOString() },
        {
          sleep: opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
          delaysMs: opts.delaysMs,
          log: (line) => console.warn(`[light-scan] bluesky: ${line}`),
        },
      );
      console.log(`[light-scan] bluesky alert posted: ${post.uri}`);
      return { outcome: 'sent', uri: post.uri };
    } catch (err) {
      // A failed login is not cached: the next alert of this scan tries again.
      client = null;
      const error = err instanceof Error ? err.message : String(err);
      console.warn('[light-scan] bluesky alert failed:', error);
      return { outcome: 'failed', error };
    }
  };
}

/** One line to the PRIVATE ops chat (TELEGRAM_ALERT_CHAT_ID). Refuses when
 *  that chat is the public channel, as scripts/ci/ops-alert.sh does. Never
 *  throws: a missing notice is a warning, not a failed scan. */
export async function sendOpsAlert(
  text: string,
  opts: { fetchImpl?: FetchLike; env?: Env } = {},
): Promise<boolean> {
  const env = opts.env ?? process.env;
  const doFetch = opts.fetchImpl ?? (fetch as FetchLike);
  const token = env.TELEGRAM_BOT_TOKEN;
  const chat = env.TELEGRAM_ALERT_CHAT_ID;
  if (!token || !chat) {
    console.warn(`[light-scan] TELEGRAM_ALERT_CHAT_ID not set — ops alert not sent: ${text}`);
    return false;
  }
  // TELEGRAM_CHAT_ID is the public channel in this script (light-scan.yml).
  if (chat === env.TELEGRAM_CHANNEL_ID || chat === env.TELEGRAM_CHAT_ID || chat === env.TELEGRAM_CHANNEL_ID_ES) {
    console.error('[light-scan] TELEGRAM_ALERT_CHAT_ID equals the public channel — refusing to send ops alert');
    return false;
  }
  const runUrl = env.GITHUB_RUN_ID
    ? `\n${env.GITHUB_SERVER_URL ?? ''}/${env.GITHUB_REPOSITORY ?? ''}/actions/runs/${env.GITHUB_RUN_ID}`
    : '';
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const res = await doFetch(`${env.TELEGRAM_API_BASE || 'https://api.telegram.org'}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: text + runUrl, disable_web_page_preview: true }),
      signal: ac.signal,
    });
    if (!res.ok) console.warn(`[light-scan] ops alert HTTP ${res.status}`);
    return res.ok;
  } catch (err) {
    console.warn('[light-scan] ops alert could not be sent:', (err as Error).message);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function notifyUncertain(c: { title: string; url: string; tracker: string }): Promise<boolean> {
  return sendOpsAlert(
    `light-scan: public alert outcome unknown (timeout/5xx), recorded as sent and NOT retried — check the channel.\n${c.tracker}: ${c.title}\n${c.url}`,
  );
}

function notifyBlueskyFailed(c: { title: string; url: string; tracker: string }, error: string): Promise<boolean> {
  return sendOpsAlert(
    `light-scan: Bluesky copy of a public alert FAILED (${error}). Telegram was sent; Bluesky is not retried.\n${c.tracker}: ${c.title}\n${c.url}`,
  );
}

/** What an alert shows of its tracker (tracker.json). */
export interface AlertTrackerInfo { name?: string; shortName?: string; icon?: string; description?: string }

export function alertTrackerInfo(t: { name?: unknown; shortName?: unknown; icon?: unknown; description?: unknown }): AlertTrackerInfo {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  return { name: str(t.name), shortName: str(t.shortName), icon: str(t.icon), description: str(t.description) };
}

/** Formatted texts for one alert. `sources` is the corroboration count. */
export function buildPublicAlert(
  cand: { title: string; url: string; source?: string; sourceTier?: 1 | 2 | 3; language?: string },
  meta: {
    score: number; tracker: string; topicKey: string; sources?: number;
    info?: AlertTrackerInfo; context?: AlertContext; now?: Date;
  },
): PublicAlert {
  const input: AlertInput = {
    title: cand.title,
    url: cand.url,
    tracker: meta.tracker,
    trackerName: meta.info?.name,
    trackerShortName: meta.info?.shortName,
    icon: meta.info?.icon,
    trackerDescription: meta.info?.description,
    publisher: publisherOf(cand),
    sources: meta.sources,
    lang: guessAlertLang(cand),
    context: meta.context,
    now: meta.now,
  };
  const telegram = formatTelegramAlert(input);
  return {
    title: cand.title, url: cand.url, score: meta.score, tracker: meta.tracker, topicKey: meta.topicKey,
    telegramText: telegram.html,
    telegramPreviewUrl: telegram.previewUrl,
    bluesky: formatBlueskyAlert(input),
    lang: input.lang,
  };
}

/**
 * Where an alert in `lang` may go. English: the English channel
 * (TELEGRAM_CHAT_ID). Spanish: only the Spanish channel
 * (TELEGRAM_CHANNEL_ID_ES), never the English one; without it, nowhere.
 */
export function alertRoute(lang: AlertLang, env: Env): { ok: true; chatId?: string } | { ok: false; reason: string } {
  if (lang === 'en') return { ok: true };
  const problem = spanishTelegramProblem(env);
  if (problem) return { ok: false, reason: problem };
  const chatId = spanishChannels(env).telegramChatId;
  if (!chatId) return { ok: false, reason: `Spanish headline and no Spanish channel (${SPANISH_SECRETS.telegram} not set)` };
  return { ok: true, chatId };
}

/**
 * The cooldown and daily cap, counted per language channel: a story already
 * alerted in the same language within TOPIC_COOLDOWN_HOURS, and the alerts
 * that channel sent today. Entries without `lang` are the English channel's.
 * With the headline's `deaths`, also the same toll within REPEATED_TOLL_HOURS.
 */
export function alertLimits(
  alerted: readonly AlertedEntry[], lang: AlertLang, tracker: string, key: string, now: Date = new Date(), deaths = 0,
): { dupe: boolean; sentToday: number } {
  const mine = alerted.filter((a) => (a.lang ?? 'en') === lang);
  const cooldownFrom = new Date(now.getTime() - TOPIC_COOLDOWN_HOURS * 3600_000).toISOString();
  const tollFrom = new Date(now.getTime() - REPEATED_TOLL_HOURS * 3600_000).toISOString();
  // Entries from before `deaths` was kept still hold a toll of three digits in their key.
  const sameToll = (a: AlertedEntry) => deaths >= REPEATED_TOLL_MIN && a.ts > tollFrom
    && (a.deaths === deaths || (a.deaths === undefined && deaths >= 100 && a.topicKey.split(' ').includes(String(deaths))));
  const today = now.toISOString().slice(0, 10);
  return {
    dupe: mine.some((a) => (a.ts > cooldownFrom || sameToll(a)) && (a.tracker === tracker ? sameTopic(a.topicKey, key) : sameTopicElsewhere(a.topicKey, key))),
    sentToday: mine.filter((a) => a.ts.slice(0, 10) === today).length,
  };
}

const readJson = (path: string): unknown => {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
};

/**
 * The context line's data for one alert, read from the tracker's own files:
 * kpis.json and the event partitions of the last CONTEXT_MAX_AGE_DAYS. The
 * alert's own story (an event the heavy scan already filed) is skipped.
 * Undefined when nothing qualifies; a read error is never fatal to an alert.
 */
export function loadAlertContext(
  slug: string,
  title: string,
  info: AlertTrackerInfo | undefined,
  opts: { trackersDir?: string; now?: Date; lang?: AlertLang } = {},
): AlertContext | undefined {
  try {
    const now = opts.now ?? new Date();
    const trackerDir = join(opts.trackersDir ?? PATHS.trackersDir, slug);
    const dataDir = join(trackerDir, 'data');
    // A Spanish alert takes context only from a Spanish translation the site
    // serves (KPIs); events are English, so none.
    const spanish = opts.lang === 'es';
    const kpisRaw = spanish ? servedSpanishFile(trackerDir, 'kpis.json') : readJson(join(dataDir, 'kpis.json'));
    const kpis = (Array.isArray(kpisRaw) ? kpisRaw : []) as ContextKpi[];
    const events: ContextEvent[] = [];
    const evDir = join(dataDir, 'events');
    if (!spanish && existsSync(evDir)) {
      const from = new Date(now.getTime() - CONTEXT_MAX_AGE_DAYS * 86_400_000).toISOString().slice(0, 10);
      for (const f of readdirSync(evDir)) {
        const m = f.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
        if (!m || m[1] < from) continue;
        const day = readJson(join(evDir, f));
        if (!Array.isArray(day)) continue;
        for (const e of day as { title?: unknown; status?: unknown }[]) {
          if (typeof e?.title === 'string') events.push({ date: m[1], title: e.title, status: typeof e.status === 'string' ? e.status : undefined });
        }
      }
    }
    const headline = cleanHeadline(title);
    const key = topicKeyOf(headline);
    return pickAlertContext({
      headline,
      trackerWords: [slug, info?.name ?? '', info?.shortName ?? ''],
      kpis,
      events,
      now,
      isSameStory: (eventTitle) => sameTopic(key, topicKeyOf(eventTitle)),
    });
  } catch (err) {
    console.warn(`[light-scan] alert context for ${slug} unavailable:`, (err as Error).message);
    return undefined;
  }
}

/** Max age of a queued candidate that may still corroborate a new one. */
const CORROBORATION_WINDOW_HOURS = 24;

type StoryItem = { title: string; url: string; timestamp?: string; source?: string; sourceTier?: 1 | 2 | 3; articleTitle?: string };

/**
 * The words the alert is made of: the post's own, unless it points back at
 * something it never names (refersBack), and then the headline of the
 * article it links. Null when that one is no better: no alert.
 */
export function alertTitle(cand: Pick<StoryItem, 'title' | 'articleTitle'>): string | null {
  if (!refersBack(cleanHeadline(cand.title))) return cand.title;
  const own = cand.articleTitle;
  return own && !refersBack(cleanHeadline(own)) ? own : null;
}

/**
 * The topic that has the story, when it is not the one the keywords chose
 * (told-stories.ts): the alert links it, and the heavy scan gets both.
 */
export function rehome(route: RouteResult, home: ToldMatch | null): RouteResult {
  if (!home || !route.tracker || home.event.tracker === route.tracker) return route;
  const tracker = home.event.tracker;
  return {
    ...route, tracker,
    alsoTrackers: [route.tracker, ...route.alsoTrackers.filter((s) => s !== tracker)],
    countryTrackers: route.countryTrackers.filter((s) => s !== tracker),
  };
}

/**
 * Same-story items from this scan and the pending queue, for the
 * corroboration count. Dates are publication dates (P-06), so an old queued
 * item cannot vouch for a fresh claim.
 */
export function sameStoryPool(cand: StoryItem, pool: StoryItem[], now: Date = new Date()): StoryItem[] {
  const key = topicKeyOf(cand.title);
  const from = new Date(now.getTime() - CORROBORATION_WINDOW_HOURS * 3600_000).toISOString();
  const urls = new Set<string>([cand.url]);
  const out: StoryItem[] = [cand];
  for (const c of pool) {
    if (urls.has(c.url)) continue;
    if (c.timestamp && c.timestamp < from) continue;
    if (!sameTopic(key, topicKeyOf(c.title))) continue;
    urls.add(c.url);
    out.push(c);
  }
  return out;
}

/**
 * The two content rules a high-scoring candidate must pass before it may be
 * posted, in order: C-05 (a tier 1–2 publisher, or a second independent
 * publisher on the story) and worthiness (a hard event, a figure or wide
 * coverage — scripts/lib/alert-worthiness.ts). And none about a fact a topic
 * already has from today or yesterday (`told`): "not yet verified" would come
 * hours after the verified one. `withheld` is the audit-log
 * note when either fails; the candidate is queued for the heavy scan either
 * way. Cooldown, daily cap and channel routing come after this.
 */
export function publicAlertGate(
  cand: StoryItem,
  tracker: { slug: string; name?: string; shortName?: string },
  pool: StoryItem[],
  now: Date = new Date(),
  told: ToldMatch | null = null,
): { sources: number; publisher: ReturnType<typeof publisherOf>; withheld?: string } {
  const publisher = publisherOf(cand);
  const sources = countIndependentSources(sameStoryPool(cand, pool, now));
  if (!isPublicAlert(publisher, sources)) {
    return { sources, publisher, withheld: `alert withheld: ${publisher.name} is tier ${publisher.tier} with ${sources} independent source(s)` };
  }
  if (told) return { sources, publisher, withheld: `alert withheld: already told (${told.event.tracker}/${told.event.id}, ${told.event.date})` };
  if (!alertTitle(cand)) return { sources, publisher, withheld: 'alert withheld: the post does not name what it is about' };
  const worth = alertWorthiness({ title: cand.title, tracker, sources });
  if (!worth.worthy) return { sources, publisher, withheld: `alert withheld: ${worth.reason}` };
  return { sources, publisher };
}

/**
 * GDACS phase (plan E5.H2): one fetch, 10 s budget, writes the layer file
 * for the globe/map and returns Orange/Red alerts as geo-tagged
 * candidates. On failure the previous gdacs.json is left untouched and
 * the failure is logged, never swallowed.
 */
async function pollGdacs(onObservation?: (o: SourceObservation) => void): Promise<Candidate[]> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 10_000);
  try {
    const res = await fetch(GDACS_RSS_URL, { headers: { 'User-Agent': 'WatchboardLightScan/1.0' }, signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const alerts = parseGdacsRss(await res.text());
    onObservation?.({ id: 'gdacs', kind: 'gdacs', ok: true, ...observeDates(alerts.map((a) => a.published)) });
    const file = buildGdacsFile(alerts);
    writeFileSync(PATHS.gdacs, JSON.stringify(file, null, 2), 'utf8');
    console.log(`[light-scan] gdacs: ${alerts.length} items, ${file.alerts.length} orange/red in window`);
    return gdacsToCandidates(alerts);
  } catch (err) {
    onObservation?.(failedObservation('gdacs', 'gdacs', (err as Error).message));
    console.warn('[light-scan] gdacs fetch failed, keeping previous gdacs.json:', (err as Error).message);
    return [];
  } finally {
    clearTimeout(t);
  }
}

/**
 * Queue a routed candidate for the heavy scan (ontology ON-11): one entry
 * per story, its URL once, under the best tracker (`matchedTracker`) and
 * naming in `alsoTrackers` the other trackers that follow an entity the
 * headline names. The public alert, its cooldown and dedupe stay with the
 * best tracker alone, so one story is still one alert. Returns whether the
 * entry was added (false when the URL was already queued).
 */
export function queueRouted(
  pending: PendingCandidates,
  pendingUrls: Set<string>,
  cand: Candidate,
  route: Pick<RouteResult, 'tracker' | 'alsoTrackers' | 'detail'>,
  now: Date = new Date(),
): boolean {
  cand.matchedTracker = route.tracker;
  if (route.alsoTrackers.length) cand.alsoTrackers = [...route.alsoTrackers];
  else delete cand.alsoTrackers;
  if (pendingUrls.has(cand.url)) return false;
  pending.entries.push({ candidate: cand, score: route.detail.score, recordedAt: now.toISOString() });
  pendingUrls.add(cand.url);
  return true;
}

/**
 * The audit log's note on the extra trackers: "; also queued for saudi-arabia,
 * mecca-defense-pact (Houthis)", and for the country fan-out "; also queued
 * for israel (country tracker)".
 */
export function alsoQueuedNote(
  route: Pick<RouteResult, 'alsoTrackers' | 'detail'> & { countryTrackers?: string[] },
  labels: ReadonlyMap<string, string> = new Map(),
): string {
  if (!route.alsoTrackers.length) return '';
  const countries = new Set(route.countryTrackers ?? []);
  const entityTrackers = route.alsoTrackers.filter((s) => !countries.has(s));
  const names = (route.detail.entities ?? []).map((id) => labels.get(id) ?? id);
  const parts: string[] = [];
  if (entityTrackers.length) parts.push(`${entityTrackers.join(', ')}${names.length ? ` (${names.join(', ')})` : ''}`);
  if (countries.size) parts.push(`${[...countries].join(', ')} (country tracker${countries.size > 1 ? 's' : ''})`);
  return `; also queued for ${parts.join('; ')}`;
}

/**
 * Fold this scan's source observations into source-health.json and announce,
 * once, to the PRIVATE ops chat any source of either scan (the heavy scan's
 * heavy-source-health.json is pulled read-only from state/hourly-scan) that
 * has delivered nothing new for SILENT_DAYS. What was announced is stored in
 * this scan's own file only after the message went out, so a failed send is
 * retried by the next scan. Never throws: health is reported, not enforced.
 */
export async function recordSourceHealth(
  observations: SourceObservation[],
  opts: { now?: Date; lightPath?: string; heavyPath?: string; send?: (text: string) => Promise<boolean> } = {},
): Promise<void> {
  try {
    const now = opts.now ?? new Date();
    const light = applyObservations(loadHealthFile('light', opts.lightPath, now), observations, now);
    const heavy = loadHealthFile('heavy', opts.heavyPath, now);
    for (const line of [...summarizeHealth(light, now), ...summarizeHealth(heavy, now)]) console.log(`[light-scan] source health: ${line}`);
    const plan = planHealthAlert([light, heavy], light.alerted ?? {}, now);
    let alerted = plan.alerted;
    if (plan.text) {
      const sent = await (opts.send ?? sendOpsAlert)(plan.text);
      if (!sent) {
        // Keep the previous record: the next scan tries again.
        alerted = Object.fromEntries(Object.entries(plan.alerted).filter(([k]) => !plan.newlySilent.some((s) => s.key === k)));
        console.warn(`[light-scan] source health: ${plan.newlySilent.length} silent source(s) not announced (ops alert not sent)`);
      } else {
        console.log(`[light-scan] source health: announced ${plan.newlySilent.length} silent source(s) to the ops chat`);
      }
    }
    saveHealthFile({ ...light, alerted }, opts.lightPath);
  } catch (err) {
    console.warn('[light-scan] source health not recorded:', (err as Error).message);
  }
}

/**
 * A candidate that leaves the queue with no decision says so in the log
 * (plan T1: five urgent ones left it on 19 Dec 2026 and nothing said why).
 */
export function expiredLogEntries(expired: readonly PendingCandidate[], now = new Date()): TriageLogEntry[] {
  return expired.filter((e) => e?.candidate?.url).map((e) => ({
    timestamp: now.toISOString(), candidate: e.candidate,
    decision: 'discard',
    reason: `left the queue after ${PENDING_MAX_AGE_HOURS} h with no heavy triage (queued ${e.recordedAt ?? 'at an unknown time'})`,
    confidence: e.score ?? 0, model: null, scanType: 'light',
  }));
}

async function main() {
  const state = loadState();
  const seenUrls = new Set(state.seen.map((s) => s.url));
  // One Bluesky session per scan and account, opened on the first alert that
  // needs it. Each account takes only alerts in its own language.
  const postBluesky: Record<AlertLang, ReturnType<typeof makeBlueskyPoster>> = {
    en: makeBlueskyPoster(),
    es: makeBlueskyPoster({ account: 'es' }),
  };
  const allTrackers = loadAllTrackers();
  const trackerInfo = new Map(allTrackers.map((t) => [t.slug, alertTrackerInfo(t)]));
  const alertMeta = (slug: string, title: string, lang: AlertLang) => ({
    info: trackerInfo.get(slug),
    context: loadAlertContext(slug, title, trackerInfo.get(slug), { lang }),
  });
  // English alerts to the English channel, Spanish ones to the Spanish
  // channel only (alertRoute); never across.
  // The message id comes back with the outcome and is kept in state.alerted,
  // so telegram-notify can send the tracker update as a reply to the alert.
  const postAlert = (text: string, a: PublicAlert): Promise<TelegramSend> => {
    const route = alertRoute(a.lang, process.env);
    if (!route.ok) return Promise.resolve({ outcome: 'rejected' });
    return postTelegramDetailed(text, { previewUrl: a.telegramPreviewUrl, chatId: route.chatId });
  };
  let warnedSpanish = false;

  // Retry Telegram alerts that Telegram rejected on a previous scan (the
  // candidate was already queued to pending — only the alert was lost). Only
  // `rejected` sends are ever queued here; an `unknown` one may have
  // published, so it is recorded and never re-sent.
  if (state.telegramFailed?.length) {
    const pending = [...state.telegramFailed];
    const stillFailed: typeof state.telegramFailed = [];
    for (let i = 0; i < pending.length; i++) {
      const f = pending[i];
      // The retry entry kept only URL, title and language; publisherOf()
      // works from the URL, so the label still names the source and its tier.
      const lang: AlertLang = f.lang ?? 'en';
      if (!alertRoute(lang, process.env).ok) {
        console.log(`[light-scan] dropped a queued ${lang} alert retry: its channel is no longer configured (${f.url})`);
        continue;
      }
      const alert = buildPublicAlert({ ...f, language: lang }, {
        score: f.score, tracker: f.tracker, topicKey: topicKeyOf(f.title), ...alertMeta(f.tracker, f.title, lang),
      });
      const { outcome } = await alertAndRecord(
        state,
        alert,
        {
          post: postAlert,
          // Drop the entry before saving, so a crash later in this scan never
          // re-sends a retried alert that went (or may have gone) public.
          save: (s) => { s.telegramFailed = [...stillFailed, ...pending.slice(i + 1)]; saveState(s); },
          onUncertain: notifyUncertain,
          postBluesky: postBluesky[alert.lang],
          onBlueskyFailed: notifyBlueskyFailed,
        },
      );
      if (outcome === 'sent') console.log(`[light-scan] retried telegram alert OK: ${f.url}`);
      else if (outcome === 'rejected') stillFailed.push(f);
    }
    state.telegramFailed = stillFailed;
  }

  // Not the drawer for news without a topic: its words would be everybody's.
  const trackers = allTrackers.filter((t) => t.status === 'active' && !t.catchAll);
  if (trackers.length === 0) { console.log('[light-scan] no active trackers'); return; }

  // Entity anchors (ontology ON-11): each tracker's focus entities from
  // ontology/, rebuilt every scan like the gazetteer. Missing ontology files
  // give none, with a warning, and routing falls back to keywords alone.
  const anchors = loadEntityAnchors(allTrackers.filter((t) => !t.catchAll));
  console.log(`[light-scan] entity anchors: ${[...anchors.bySlug.values()].reduce((n, ids) => n + ids.length, 0)} on ${anchors.bySlug.size} trackers (${anchors.ms} ms)`);
  // Build keyword indices corpus-aware so common tokens (e.g. "history",
  // "war", "2025", "tracker") that appear across many trackers are stripped
  // — they generate false positives on unrelated headlines.
  // Country fan-out (self-heal): an alert-level headline that names a
  // country is also queued for that country's tracker (`israel` beside
  // israel-palestine), at most MAX_COUNTRY_TRACKERS; routeCandidate applies
  // the rule, this only lists the country trackers a headline names.
  const states = loadStates();
  const countryTrackerOf = countryTrackers(allTrackers, states);
  const countryTrackerSlugs = new Set(countryTrackerOf.values());
  const inputs = trackers.map((t) => ({
    tracker: t,
    config: {
      slug: t.slug,
      keywords: [
        ...(Array.isArray(t.tags) ? t.tags : []),
        ...(t.name ? [t.name] : []),
      ],
      searchContext: t.ai?.searchContext,
      focusEntities: anchors.bySlug.get(t.slug),
      // A historical tracker never beats a live one that names what it lacks.
      historical: t.temporal === 'historical',
      // A frozen tracker loses exact ties (the heavy scan drops its updates).
      frozen: !!t.frozen,
      // Country tracker vs conflict tracker of the same country: war
      // headlines go to the conflict one, domestic politics to the country's.
      countryTracker: countryTrackerSlugs.has(t.slug),
      conflictTracker: t.domain === 'conflict' || t.domain === 'security',
    },
  }));
  const indexMap = buildKeywordIndices(inputs.map((i) => i.config));
  // A country named only as the source of a claim ("U.S. says Russia behind
  // blasts at a Serbian factory") is not news for its own tracker (2026-12-19).
  const countriesIn = buildCountryMatcher(states, new Set(countryTrackerOf.keys()), { skipAttributors: true });
  const countryTrackersIn = (title: string): string[] =>
    countriesIn(title).map((iso) => countryTrackerOf.get(iso)!).filter(Boolean);
  console.log(`[light-scan] country fan-out: ${countryTrackerOf.size} country trackers`);
  // Gazetteer from our own map points (plan E6.H1): rebuilt every scan, it
  // is cheap and tracks whatever the nightly update added.
  const gazetteer = refreshGazetteerFile();
  console.log(`[light-scan] gazetteer: ${gazetteer.entries.length} place names`);

  // Every source reports what it returned (source-health.ts), so a dead one
  // is noticed after SILENT_DAYS instead of reading as a quiet one.
  const observations: SourceObservation[] = [];
  const onObservation = (o: SourceObservation) => { observations.push(o); };
  const [rss, realtime, gdacs] = await Promise.all([
    pollLightFeeds({ onObservation }),
    pollRealtimeSources({ onObservation }),
    pollGdacs(onObservation),
  ]);
  await recordSourceHealth(observations);
  // GDACS: the first run after deployment only seeds `seen` (principle 7 of
  // the plan: a new source's first pass is not an event), so a week of
  // existing alerts does not fire as breaking news at once.
  let gdacsFresh: Candidate[] = gdacs;
  if (!state.gdacsSeeded && gdacs.length > 0) {
    for (const c of gdacs) state.seen.push({ url: c.url, tracker: '', eventId: '', ts: new Date().toISOString() });
    state.gdacsSeeded = true;
    console.log(`[light-scan] gdacs: seeded ${gdacs.length} existing alerts without alerting (first run)`);
    gdacsFresh = [];
  }
  const fresh = dedup([...rss, ...realtime, ...gdacsFresh], seenUrls);
  console.log(`[light-scan] ${fresh.length} fresh candidates after dedup`);

  const pending = loadPending(PATHS.pendingCandidates);

  // Drop what a heavy triage decided (heavy-triage.json) and what scored under
  // STRONG_PENDING_SCORE and waited too long. A strong entry stays until a
  // heavy triage decides it; one waiting more than STRONG_PENDING_ALERT_HOURS
  // is named here and alerted by the self-heal watchdog (heavy-queue).
  const split = splitPending(pending.entries, loadHeavyDecidedUrls(heavyDecisionsPath(PATHS.triageLog)));
  pending.entries = split.waiting;
  console.log(
    `[light-scan] pending queue: ${split.waiting.length} waiting, removed ${split.consumed.length} ` +
      `triaged by the heavy scan and ${split.expired.length} scored under ${STRONG_PENDING_SCORE} ` +
      `older than ${PENDING_MAX_AGE_HOURS} h`,
  );
  if (split.overdue.length > 0) {
    console.log(
      `::warning::light-scan: ${split.overdue.length} candidate(s) scored >= ${STRONG_PENDING_SCORE} waiting more than ` +
        `${STRONG_PENDING_ALERT_HOURS} h for a heavy triage: ` +
        split.overdue.slice(0, 5).map((e) => `${e.candidate.matchedTracker ?? '?'} (${e.recordedAt})`).join(', '),
    );
  }

  // Build a Set of URLs already in the queue to prevent duplicate entries.
  const pendingUrls = new Set(pending.entries.map((e) => e.candidate.url));

  // What the topics already have, to link the right one and not to alert twice.
  const filed = loadFiledEvents(PATHS.trackersDir, trackers.filter((t) => !t.frozen).map((t) => t.slug));
  const told = buildToldIndex(filed, [...readTriageLog(PATHS.triageLog).entries.map((e) => e.candidate), ...fresh]);
  console.log(`[light-scan] ${filed.length} filed events of the last days to compare with`);
  // And what each Telegram channel was told (state/telegram, read only; missing = nothing told).
  const channelPool = buildPool([...readTriageLog(PATHS.triageLog).entries.map((e) => e.candidate), ...fresh]
    .map((c) => ({ title: c.title, url: c.url, seenAt: '2000-01-01T00:00:00Z', trackers: [] })));
  const sentLogOf = (lang: AlertLang): SentLog => {
    const log = readJson(join(PATHS.hourlyDir, lang === 'es' ? 'telegram-sent-es.json' : 'telegram-sent.json')) as SentLog | null;
    return Array.isArray(log?.entries) ? log : { entries: [] };
  };
  const channelTold = { en: sentLogOf('en'), es: sentLogOf('es') };

  const logEntries: TriageLogEntry[] = expiredLogEntries(split.expired);
  let posted = 0, deferred = 0, discarded = 0, queued = 0, withheld = 0;
  // What may corroborate a story: every fresh headline of this scan plus the
  // queue (C-05: tier 3–4 alerts need a second independent publisher).
  const corroborationPool = [...fresh, ...pending.entries.map((e) => e.candidate)];

  for (const cand of fresh) {
    // Best tracker by score (the first wins a tie, in the scan's tracker
    // order), the decision, and the other trackers that follow an entity the
    // headline names (ON-11): the same routeCandidate the labelled fixture
    // in tests/scan-scoring.test.ts measures.
    // (`routed`, not `route`: the alert branch below has its own channel `route`.)
    const byWords = routeCandidate(cand, indexMap, anchors.mentions(cand.title), countryTrackersIn(cand.title));
    const routed = byWords.decision === 'discard' ? byWords : rehome(byWords, told.match(cand, { prefer: byWords.tracker }));
    const bestScore = routed.detail.score;
    const bestSlug = routed.tracker;
    // Geoparse once per candidate against the best tracker; GDACS georss
    // coordinates (already on the candidate) are kept as-is.
    if (!cand.geo) {
      const g = geoparse(cand.title, bestSlug || null, gazetteer);
      if (g) cand.geo = { lat: g.lat, lon: g.lon, place: g.place, method: 'gazetteer' };
    }

    // Substance gate: a single matched token is not evidence, whatever the
    // score says. It governs both the alert path and the defer path below.
    //
    // One specific hit scores 0.3167 at tier 2, which clears MODERATE_THRESHOLD
    // on its own. Measured against a full day of traffic, 143 of 170 deferred
    // candidates (84%) routed on exactly one token, and the token was routinely
    // a domain acronym colliding with an ordinary English word:
    //
    //   "car"    -> cancer-breakthroughs   (CAR-T cell therapy)
    //   "who"    -> covid-pandemic         (the WHO)
    //   "system" -> brics                  ("payment system")
    //
    // Tokenisation lowercases, so "WHO" and "who" are the same token — it
    // cannot carry evidence in either direction. That produced routes like
    // "Angélique Kidjo becomes first African musician with a Hollywood star"
    // -> sheinbaum-presidency, and "Watch: SpaceX rocket spotted off Christmas
    // Island" -> artemis-2.
    //
    // None of those 143 reached HIGH_THRESHOLD, so requiring substance to
    // route costs no alerts; it only stops the heavy scan's AI triage from
    // spending turns on noise.
    const hasSubstance = hasSubstanceFor(routed.detail);
    const also = alsoQueuedNote(routed, anchors.labels);

    if (bestScore >= HIGH_THRESHOLD && bestSlug && hasSubstance) {
      cand.matchedTracker = bestSlug;

      // Suppress a repeat of a story already announced, and stop a busy day
      // from flooding the channel. Queuing for the heavy scan still happens
      // below either way — this only governs what gets *posted*. Both are
      // counted per language channel: a Spanish headline goes only to the
      // Spanish channels, an English one only to the English ones.
      state.alerted = state.alerted ?? [];
      const key = topicKeyOf(cand.title);
      const spoken = headlineLang(cand);
      const lang: AlertLang = spoken ?? 'en';
      const route = spoken ? alertRoute(lang, process.env) : { ok: false as const, reason: 'the headline is in neither English nor Spanish' };
      const { dupe, sentToday } = alertLimits(state.alerted, lang, bestSlug, key, new Date(), reportedDeaths(cand.title));

      // Public only from a tier 1–2 publisher, or with a second independent
      // publisher on the same story (C-05), and only when the headline
      // reports a hard event, carries a figure or the story is widely covered
      // (alert-worthiness). Anything else goes to the queue only.
      const gate = publicAlertGate(cand, { slug: bestSlug, ...trackerInfo.get(bestSlug) }, corroborationPool,
        new Date(), told.match(cand, { days: TOLD_DAYS, prefer: bestSlug }));
      const sources = gate.sources;

      let outcome: SendOutcome | null = null;
      let alertedAt: string | undefined;
      // What happened to the public alert, for the audit log's reason.
      let note: string;
      if (gate.withheld) {
        withheld++;
        note = gate.withheld;
        console.log(`[light-scan] ${gate.withheld} — queued only: ${cand.title.slice(0, 70)}`);
      } else if (!route.ok) {
        note = `alert not posted: ${route.reason}`;
        if (spoken === 'es' && !warnedSpanish) {
          console.log(lang === 'es' && !spanishChannels(process.env).telegramChatId
            ? `[light-scan] ${missingSpanishWarning('telegram', 'Spanish-headline alerts')}`
            : `[light-scan] ::error::${route.reason}`);
          warnedSpanish = true;
        }
        console.log(`[light-scan] ${lang} alert not posted (${route.reason}) — queued only: ${cand.title.slice(0, 70)}`);
      } else if (dupe) {
        note = 'alert skipped (same story already alerted)';
        console.log(`[light-scan] skip alert (same story as earlier post): ${cand.title.slice(0, 70)}`);
      } else if (sentToday >= ALERT_DAILY_CAP) {
        note = `alert skipped (daily cap ${ALERT_DAILY_CAP}${lang === 'es' ? ', Spanish channel' : ''})`;
        console.log(`[light-scan] daily alert cap reached (${ALERT_DAILY_CAP}, ${lang}) — queued only`);
      } else {
        const title = alertTitle(cand) ?? cand.title;
        const alert = buildPublicAlert({ ...cand, title, language: lang }, {
          score: bestScore, tracker: bestSlug, topicKey: key, sources, ...alertMeta(bestSlug, title, lang),
        });
        const hold = telegramAlertHold(title, { slug: bestSlug, ...trackerInfo.get(bestSlug) }, sources, new Date(),
          toldInChannel(title, channelTold[lang], lang, channelPool));
        const result = await alertAndRecord(
          state,
          { ...alert, holdTelegram: hold },
          {
            post: postAlert,
            // state.seen already holds this scan's earlier candidates; write
            // the queue with it so a later crash cannot leave them "seen"
            // on disk but missing from pending-candidates.json.
            save: (s) => { saveState(s); savePending(pending, PATHS.pendingCandidates); },
            onUncertain: notifyUncertain,
            postBluesky: postBluesky[alert.lang],
            onBlueskyFailed: notifyBlueskyFailed,
          },
        );
        // Held with no Bluesky either: nothing was sent and nothing is to be retried.
        outcome = result.held && !result.alertedAt ? null : result.outcome;
        alertedAt = result.alertedAt;
        if (hold) console.log(`[light-scan] ${hold}: ${title.slice(0, 70)}`);
        note = hold ? `alert ${hold}`
          : outcome === 'sent' ? 'posted directly'
          : outcome === 'unknown' ? 'alert outcome unknown (recorded, not retried)'
          : 'Telegram rejected the alert (retry queued)';
        if (result.bluesky) note += `; bluesky ${result.bluesky.outcome}`;
      }

      if (outcome === 'rejected') {
        // Telegram did not publish: record so the next scan retries the alert
        // (URL is already in state.seen, so without this it would be lost).
        // An `unknown` outcome is never queued here: it may be public.
        state.telegramFailed = state.telegramFailed ?? [];
        state.telegramFailed.push({
          url: cand.url, title: alertTitle(cand) ?? cand.title, tracker: bestSlug,
          score: bestScore, ts: new Date().toISOString(),
          ...(lang === 'es' ? { lang: 'es' as const } : {}),
        });
      }
      // Also queue for the next heavy scan: Telegram is just an alert channel,
      // it doesn't write to tracker data. Without this, high-confidence breaking
      // news posts to Telegram but the tracker's events file is never updated
      // (e.g. CJNG El Jardinero detention 2026-04-27 — detected 2× at 0.87,
      // posted to Telegram, but mencho-cjng/data/events/* unchanged).
      if (queueRouted(pending, pendingUrls, cand, routed)) queued++;
      posted++;
      logEntries.push({
        timestamp: new Date().toISOString(), candidate: cand,
        decision: 'update',
        reason: `light-scan ${note} + queued for heavy scan (score ${bestScore.toFixed(2)})${also}`,
        confidence: bestScore, model: null, scanType: 'light',
        // The public send time, for the latency ledger. Absent when nothing
        // was sent (withheld, duplicate, capped, or rejected by Telegram).
        ...(alertedAt ? { alertedAt } : {}),
      });
    } else if (bestScore >= MODERATE_THRESHOLD && hasSubstance) {
      if (queueRouted(pending, pendingUrls, cand, routed)) queued++;
      deferred++;
      logEntries.push({
        timestamp: new Date().toISOString(), candidate: cand,
        decision: 'defer', reason: `deferred to next heavy scan (score ${bestScore.toFixed(2)})${also}`,
        confidence: bestScore, model: null, scanType: 'light',
      });
    } else {
      discarded++;
      // Separate the two discard reasons so the audit page can tell "nothing
      // matched" from "matched, but on a single token" — the latter is what
      // #149 was reporting as misrouting.
      const reason =
        bestScore >= MODERATE_THRESHOLD
          ? `matched ${bestSlug} on a single token — no substance (score ${bestScore.toFixed(2)})`
          : `low score (${bestScore.toFixed(2)})`;
      logEntries.push({
        timestamp: new Date().toISOString(), candidate: cand,
        decision: 'discard', reason,
        confidence: bestScore, model: null, scanType: 'light',
      });
    }

    state.seen.push({ url: cand.url, tracker: bestSlug || '', eventId: '', ts: new Date().toISOString() });
  }

  // Big stories about none of our topics (scripts/lib/wide-stories.ts): one
  // headline of each goes to the triage, which decides if and where it is told.
  const kindOf = new Map(loadCatalog().entities.map((e) => [e.id, e.kind]));
  const wide = wideStories(
    [...readTriageLog(PATHS.triageLog).entries, ...logEntries],
    (title) => anchors.mentions(title).map((e) => ({ id: e.id, kind: kindOf.get(e.id) ?? '' })),
    new Date(),
  );
  for (const { candidate, why } of wide) {
    if (pendingUrls.has(candidate.url)) continue;
    pending.entries.push({ candidate, score: WIDE_SCORE, recordedAt: new Date().toISOString() });
    pendingUrls.add(candidate.url);
    queued++;
    logEntries.push({
      timestamp: new Date().toISOString(), candidate, decision: 'defer',
      reason: `${WIDE_REASON}, no topic matched (${why}): queued for the heavy scan`,
      confidence: WIDE_SCORE, model: null, scanType: 'light',
    });
  }
  console.log(`[light-scan] wide stories: ${wide.length} queued`);

  savePending(pending, PATHS.pendingCandidates);
  // Append + weekly partition + prune happen in one atomic pass; entries
  // older than the current+previous ISO week are archived to
  // triage-log-YYYY-Www.json files (incl. the one-time legacy migration).
  const archivedFromLog = appendTriageEntries(logEntries, PATHS.triageLog);
  if (archivedFromLog > 0) console.log(`[light-scan] archived ${archivedFromLog} log entries to weekly files`);
  // Small feed for the homepage alerts panel (plan E3.H1): the actionable
  // decisions of the last 72 h, capped, from the log we just wrote. Written
  // every run, even when empty, so a stale file cannot pass for a fresh one.
  // Alerts whose URL a tracker event now cites are marked resolved so the
  // globe's dotted pin yields to the real event (plan E6.H2).
  const resolvedUrls = collectRecentEventUrls(PATHS.trackersDir, 7);
  const eventPathOf = (e: TriageLogEntry): string | null => {
    const hit = told.match(e.candidate, { now: new Date(e.timestamp), prefer: e.candidate.matchedTracker })?.event;
    return hit ? eventPermalink(hit.tracker, hit.date, hit.id) : null;
  };
  const logged = readTriageLog(PATHS.triageLog).entries;
  const alertsFile = buildAlertsFile(logged, new Date(), resolvedUrls, eventPathOf);
  const outletsOf = new Map(bigStories(logged, new Date(), undefined, BREAKING_HOURS).flatMap((s) => s.items.map((c) => [c.url, s.outlets] as const)));
  alertsFile.breaking = breakingFeed(alertsFile.entries, outletsOf, (slug) => {
    const tr = trackers.find((x) => x.slug === slug);
    return tr && Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, topicName(slug, tr.shortName, l)]));
  }, new Date(), talkOfTheDay(logged, new Date(), tellsNews),
  (c) => { const hit = told.match(c, { now: new Date() })?.event; return hit ? eventPermalink(hit.tracker, hit.date, hit.id) : null; });
  writeFileSync(PATHS.alerts, JSON.stringify(alertsFile, null, 2), 'utf8');
  console.log(`[light-scan] alerts.json: ${alertsFile.entries.length} entries (${Buffer.byteLength(JSON.stringify(alertsFile))} bytes)`);
  state.lastScan = new Date().toISOString();
  saveState(state);

  console.log(`[light-scan] done: high=${posted} withheld=${withheld} deferred=${deferred} discarded=${discarded} queued=${queued}`);
}

// Only run when invoked directly (`npx tsx scripts/hourly-light-scan.ts`).
// This module is imported by tests/hourly-topic-dedup.test.ts for topicKeyOf
// and sameTopic; without this guard, importing it starts a real scan -- feed
// polling and the Telegram post path -- from inside the test suite.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error('[light-scan] fatal:', err); process.exit(1); });
}
