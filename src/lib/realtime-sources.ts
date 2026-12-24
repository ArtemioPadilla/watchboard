import type { Candidate, SkipCounts } from '../../scripts/hourly-types';
import {
  normalizeCandidate,
  checkFreshness,
  parsePublishedAt,
  withTimeout,
  bump,
  formatSkips,
  SOURCE_FETCH_TIMEOUT_MS,
} from '../../scripts/hourly-types';
import { AtpAgent } from '@atproto/api';
import { observeDates, failedObservation, type SourceObservation } from '../../scripts/lib/source-health';

/** `lang` when it does not write in English: no short title says it by itself. */
export interface BlueskyAccount { handle: string; tier: 1 | 2 | 3; lang?: 'es' | 'fr' | 'pt' }
export interface TelegramChannel { slug: string; tier: 1 | 2 | 3 }

/** Bluesky accounts polled by both scans (public API, no login).
 *
 *  Outlets' own accounts, all domain-verified handles, so publisherOf()
 *  (scripts/lib/alert-format.ts) gives each post its outlet's tier from the
 *  fixed table. They post 1–10 minutes after publication (Reuters p50 6 min,
 *  AP 10, Al Jazeera 1 in the 2026-12 latency ledger) against 3–5 hours for
 *  Google News. Every account below had posted within 12 hours, most with a
 *  link card, when it was added (2026-12-20).
 *
 *  Removed 2026-12-20: bnonews.com (last post 230 days earlier) and
 *  osinttechnical.bsky.social (298 days). The source-health monitor reports
 *  an account that goes quiet for 3 days. */
export const BLUESKY_ACCOUNTS: BlueskyAccount[] = [
  { handle: 'reuters.com',          tier: 2 },
  { handle: 'apnews.com',           tier: 2 },
  { handle: 'aljazeera.com',        tier: 2 },
  { handle: 'theintercept.com',     tier: 2 },
  { handle: 'afp.com',              tier: 2, lang: 'fr' },
  { handle: 'nytimes.com',          tier: 2 },
  { handle: 'washingtonpost.com',   tier: 2 },
  { handle: 'theguardian.com',      tier: 2 },
  { handle: 'npr.org',              tier: 2 },
  { handle: 'cnn.com',              tier: 2 },
  { handle: 'bloomberg.com',        tier: 2 },
  { handle: 'france24.com',         tier: 2, lang: 'fr' },
  { handle: 'euronews.com',         tier: 2 },
  { handle: 'lemonde.fr',           tier: 2, lang: 'fr' },
  { handle: 'elpais.com',           tier: 2, lang: 'es' },
  { handle: 'folha.com',            tier: 2, lang: 'pt' },
  { handle: 'kyivindependent.com',  tier: 2 },
  { handle: 'thehindu.com',         tier: 2 },
  { handle: 'japantimes.co.jp',     tier: 2 },
];

/** Public Telegram channels (read via the t.me/s preview; no bot token).
 *  Removed 2026-12-20: BNONews (no message for 290+ days), reuters and
 *  sentdefender (no dated message on the preview page in any run). */
export const TELEGRAM_CHANNELS: TelegramChannel[] = [
  { slug: 'insiderpaper',     tier: 3 },
  { slug: 'disclosetv',       tier: 3 },
];

/** The parts of an `app.bsky.feed.defs#feedViewPost` this module reads. */
export interface BskyFeedItem {
  post: {
    uri: string;
    author?: { handle?: string };
    record: unknown;
    indexedAt?: string;
  };
  reason?: unknown;
}

export interface PollOptions {
  now?: Date;
  timeoutMs?: number;
  /** Test seam: replaces the global fetch (Telegram). */
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  /** Test seam: replaces the Bluesky getAuthorFeed call. */
  getAuthorFeed?: (actor: string, limit: number, signal: AbortSignal) => Promise<BskyFeedItem[]>;
  blueskyAccounts?: BlueskyAccount[];
  telegramChannels?: TelegramChannel[];
  /** Receives one health observation per account/channel polled (source-health.ts). */
  onObservation?: (o: SourceObservation) => void;
}

/**
 * Turn one account's author feed into candidates, keeping only the account's
 * own recent posts.
 *
 * Pinned posts and reposts are skipped: both carry a `reason`, both can be
 * arbitrarily old, and a repost's URI belongs to another author, so the URL
 * built from `acct.handle` pointed at a post that does not exist. Every
 * remaining post is dated by its own `createdAt` (falling back to the
 * server's `indexedAt`) and dropped when older than MAX_ITEM_AGE_HOURS.
 */
export function blueskyFeedToCandidates(
  acct: BlueskyAccount,
  feed: BskyFeedItem[],
  now: Date = new Date(),
  skipped: SkipCounts = {},
  /** Collects the publication date of every own post, stale ones included (source health). */
  dates: (string | null)[] = [],
): Candidate[] {
  const out: Candidate[] = [];
  for (const item of feed) {
    const reasonType = (item.reason as { $type?: string } | undefined)?.$type ?? '';
    if (reasonType.endsWith('#reasonPin')) { bump(skipped, 'pinned'); continue; }
    if (item.reason) { bump(skipped, 'repost'); continue; }
    const post = item.post;
    const author = post.author?.handle;
    if (author && author.toLowerCase() !== acct.handle.toLowerCase()) { bump(skipped, 'repost'); continue; }
    const record = (post.record ?? {}) as { text?: string; createdAt?: string; embed?: { external?: { title?: string } } };
    const text = record.text;
    if (!text) continue;
    const ts = parsePublishedAt(record.createdAt) ?? parsePublishedAt(post.indexedAt);
    dates.push(ts);
    const stale = checkFreshness(ts, now);
    if (stale || !ts) { bump(skipped, stale ?? 'undated'); continue; }
    const url = `https://bsky.app/profile/${acct.handle}/post/${post.uri.split('/').pop()}`;
    const articleTitle = record.embed?.external?.title?.trim();
    out.push(normalizeCandidate(
      { title: text.slice(0, 280), url, source: `bsky:${acct.handle}`, timestamp: ts },
      null,
      'bluesky',
      { sourceTier: acct.tier, ...(acct.lang ? { language: acct.lang } : {}), ...(articleTitle ? { articleTitle } : {}) },
    ));
  }
  return out;
}

/**
 * Parse a t.me/s/{slug} preview page into candidates, newest first.
 *
 * The preview lists messages oldest first, so the newest `perChannelLimit`
 * messages are the *last* blocks; taking the first ones (as this did until
 * 2026-12) fed the scan the oldest messages on the page. Each message is dated
 * by its own `<time datetime>`; undated or older than MAX_ITEM_AGE_HOURS is
 * dropped. Lightweight regex, not a full HTML parser.
 */
export function parseTelegramPreview(
  html: string,
  ch: TelegramChannel,
  perChannelLimit = 10,
  now: Date = new Date(),
  skipped: SkipCounts = {},
  /** Collects every dated message's publication date, text or not (source health). */
  dates: (string | null)[] = [],
): Candidate[] {
  const out: Candidate[] = [];
  // Parse each message container holistically: split the page on the
  // message wrapper, then extract id + text + date from the SAME block. (Two
  // parallel matchAll passes desync when a message has no text — e.g.
  // photo-only posts — and produce wrong post URLs.)
  const blocks = html.split(/<div class="tgme_widget_message_wrap/).slice(1).reverse();
  for (const block of blocks) {
    dates.push(parsePublishedAt(block.match(/<time[^>]*\bdatetime="([^"]+)"/)?.[1]));
  }
  for (const block of blocks) {
    if (out.length >= perChannelLimit) break;
    const id = block.match(/data-post="([^"]+)"/)?.[1];
    const textMatch = block.match(/<div class="tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/);
    if (!id || !textMatch) continue; // photo-only / service messages
    const raw = textMatch[1].replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').trim();
    if (raw.length < 10) continue;
    // Video durations are <time> elements too, but without a datetime attribute.
    const ts = parsePublishedAt(block.match(/<time[^>]*\bdatetime="([^"]+)"/)?.[1]);
    const stale = checkFreshness(ts, now);
    if (stale || !ts) { bump(skipped, stale ?? 'undated'); continue; }
    const url = `https://t.me/${ch.slug}/${id.split('/').pop()}`;
    out.push(normalizeCandidate(
      { title: raw.slice(0, 280), url, source: `tg:${ch.slug}`, timestamp: ts },
      null,
      'telegram',
      { sourceTier: ch.tier },
    ));
  }
  return out;
}

/** Fetch the latest N posts from each Bluesky account and convert to Candidates.
 *  Accounts are polled concurrently, each under its own deadline; a failure or
 *  a hang in one does not affect the rest. */
export async function pollBluesky(perAccountLimit = 10, opts: PollOptions = {}): Promise<Candidate[]> {
  const now = opts.now ?? new Date();
  const ms = opts.timeoutMs ?? SOURCE_FETCH_TIMEOUT_MS;
  let getFeed = opts.getAuthorFeed;
  if (!getFeed) {
    const agent = new AtpAgent({ service: 'https://public.api.bsky.app' });
    getFeed = async (actor, limit, signal) =>
      (await agent.app.bsky.feed.getAuthorFeed({ actor, limit, includePins: false }, { signal })).data.feed as BskyFeedItem[];
  }
  const fetchFeed = getFeed;
  const results = await Promise.all((opts.blueskyAccounts ?? BLUESKY_ACCOUNTS).map(async (acct) => {
    try {
      const feed = await withTimeout(`bluesky ${acct.handle}`, ms, (signal) => fetchFeed(acct.handle, perAccountLimit, signal));
      const skipped: SkipCounts = {};
      const dates: (string | null)[] = [];
      const cands = blueskyFeedToCandidates(acct, feed, now, skipped, dates);
      opts.onObservation?.({ id: `bsky:${acct.handle}`, kind: 'bluesky', ok: true, ...observeDates(dates, now) });
      console.log(`[realtime] bluesky ${acct.handle}: ${cands.length} fresh, skipped ${formatSkips(skipped)}`);
      return cands;
    } catch (err) {
      opts.onObservation?.(failedObservation(`bsky:${acct.handle}`, 'bluesky', (err as Error).message));
      console.warn(`[realtime] bluesky fetch failed for ${acct.handle}:`, (err as Error).message);
      return [];
    }
  }));
  return results.flat();
}

/** Fetch latest messages from each public Telegram channel via the
 *  t.me/s/{slug} preview page (no bot token, public channels only).
 *  Channels are polled concurrently, each under its own deadline. */
export async function pollTelegram(perChannelLimit = 10, opts: PollOptions = {}): Promise<Candidate[]> {
  const now = opts.now ?? new Date();
  const ms = opts.timeoutMs ?? SOURCE_FETCH_TIMEOUT_MS;
  const doFetch = opts.fetchImpl ?? ((url: string, init: RequestInit) => fetch(url, init));
  const results = await Promise.all((opts.telegramChannels ?? TELEGRAM_CHANNELS).map(async (ch) => {
    try {
      const html = await withTimeout(`telegram ${ch.slug}`, ms, async (signal) => {
        const res = await doFetch(`https://t.me/s/${encodeURIComponent(ch.slug)}`, {
          headers: { 'User-Agent': 'WatchboardHourlyScan/1.0' },
          signal,
        });
        if (!res.ok) throw new Error(`status ${res.status}`);
        return res.text();
      });
      const skipped: SkipCounts = {};
      const dates: (string | null)[] = [];
      const cands = parseTelegramPreview(html, ch, perChannelLimit, now, skipped, dates);
      opts.onObservation?.({ id: `tg:${ch.slug}`, kind: 'telegram', ok: true, ...observeDates(dates, now) });
      console.log(`[realtime] telegram ${ch.slug}: ${cands.length} fresh, skipped ${formatSkips(skipped)}`);
      return cands;
    } catch (err) {
      opts.onObservation?.(failedObservation(`tg:${ch.slug}`, 'telegram', (err as Error).message));
      console.warn(`[realtime] telegram fetch failed for ${ch.slug}:`, (err as Error).message);
      return [];
    }
  }));
  return results.flat();
}

/** Convenience: poll both, return unified Candidate[]. */
export async function pollRealtimeSources(opts: PollOptions = {}): Promise<Candidate[]> {
  const [bsky, tg] = await Promise.all([pollBluesky(10, opts), pollTelegram(10, opts)]);
  return [...bsky, ...tg];
}
