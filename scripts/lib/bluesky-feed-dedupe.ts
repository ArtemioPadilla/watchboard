/**
 * Bluesky has a readable author feed, so the platform itself is the record of
 * truth for "did we already post this?" — it survives a failed git push of
 * queue-*.json, which the file-based state does not (spec §6 F3c).
 */
import { contentWords } from './telegram-updates.js';
export interface FeedAgentLike {
  getAuthorFeed(p: { actor: string; limit: number }): Promise<{ data: { feed: Array<{ post: { uri: string; record: unknown } }> } }>;
}

/** Normalised comparison key for a post's text. */
export function postKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 120);
}

/**
 * Index of the account's own posts created within `windowMs` of `nowMs`,
 * keyed by `postKey(text)` → AT URI. A failing feed call yields an empty
 * index: the dedupe is a safety net and must never block posting.
 */
export async function recentOwnPostIndex(
  agent: FeedAgentLike,
  actor: string,
  nowMs: number,
  windowMs: number,
): Promise<Map<string, string>> {
  const index = new Map<string, string>();
  try {
    const res = await agent.getAuthorFeed({ actor, limit: 50 });
    for (const { post } of res.data.feed) {
      const rec = post.record as { text?: unknown; createdAt?: unknown } | null;
      if (typeof rec?.text !== 'string' || typeof rec.createdAt !== 'string') continue;
      const created = Date.parse(rec.createdAt);
      if (Number.isNaN(created) || nowMs - created > windowMs) continue;
      index.set(postKey(rec.text), post.uri);
    }
  } catch (err) {
    console.warn(`::warning::[bluesky] own-feed dedupe unavailable (${(err as Error).message}) — posting without it`);
  }
  return index;
}

// ── The same story twice (2026-12 audit) ──────────────────────────────────

/**
 * Within this window an event page is posted once per account. The
 * Venezuela pardon (event of Dec 14) went out on Dec 15 22:22 and again on
 * Dec 16 08:23 from two queue files.
 */
export const EVENT_DEDUPE_WINDOW_MS = 7 * 86_400_000;
/** A sibling tracker's post on the same day's event this recent… */
export const SIBLING_DEDUPE_WINDOW_MS = 3 * 86_400_000;
/** …sharing at least this many content words… */
export const SIBLING_MIN_SHARED = 4;
/** …and this share of them (Jaccard) is the same story. */
export const SIBLING_MIN_OVERLAP = 0.25;

/** A post already on an account, as its queue entry records it. */
export interface PostedRef {
  tracker: string;
  link: string;
  text: string;
  /** When it was posted (ISO). */
  at: string;
}

interface QueueEntryLike {
  tracker?: string;
  link?: string;
  text?: string;
  threadTweets?: string[] | null;
  publishAt?: string;
  postedTo?: Record<string, { at?: string } | null | undefined> | null;
}

/** The posts an account made, from queue files (any number of days). */
export function postedRefs(entries: readonly QueueEntryLike[], platform: string): PostedRef[] {
  const out: PostedRef[] = [];
  for (const e of entries) {
    const post = e?.postedTo?.[platform];
    if (!post || typeof e.tracker !== 'string' || typeof e.link !== 'string') continue;
    out.push({
      tracker: e.tracker, link: e.link,
      text: e.threadTweets && e.threadTweets.length ? e.threadTweets.join('\n') : e.text ?? '',
      at: post.at ?? e.publishAt ?? '',
    });
  }
  return out;
}

/** An event page link without query, trailing slash or the /es/ prefix: one key for both accounts' links. */
export function eventKey(link: string): string | null {
  let url: URL;
  try { url = new URL(link); } catch { return null; }
  const path = url.pathname.replace(/^\/(es|fr|pt)\//, '/').replace(/\/$/, '');
  return /^\/[^/]+\/events\/\d{4}-\d{2}-\d{2}-[^/]+$/.test(path) ? `${url.host}${path}` : null;
}

const eventDay = (link: string) => /\/events\/(\d{4}-\d{2}-\d{2})-/.exec(link)?.[1] ?? null;

/** Spanish function words of four letters or more (contentWords knows the English ones). */
const ES_STOP = new Set(['para', 'como', 'entre', 'sobre', 'desde', 'hasta', 'tras', 'segun', 'cada', 'esta', 'este', 'estos', 'estas', 'donde', 'cuando', 'porque', 'pero', 'tambien', 'dijo', 'informo', 'diciembre']);

function storyWords(text: string): Set<string> {
  return new Set([...contentWords(text)].filter((w) => !ES_STOP.has(w)));
}

/**
 * Why `entry` repeats a post the account already made, or null:
 *  - the same event page within EVENT_DEDUPE_WINDOW_MS (any tracker, any queue file);
 *  - a sibling tracker's post about an event of the same day, within
 *    SIBLING_DEDUPE_WINDOW_MS, whose text shares SIBLING_MIN_SHARED content
 *    words and SIBLING_MIN_OVERLAP of them (the prisoner exchange of Dec 15
 *    went out on ukraine-war on Dec 15 and on ukraine on Dec 17).
 * Posts of the same tracker are compared by their figures in social-judge's
 * findInconsistency instead.
 */
export function duplicateOfPosted(
  entry: { tracker: string; link: string; text: string; threadTweets?: string[] | null },
  posted: readonly PostedRef[], now: Date,
): string | null {
  const key = eventKey(entry.link);
  if (!key) return null;
  const text = entry.threadTweets && entry.threadTweets.length ? entry.threadTweets.join('\n') : entry.text;
  const day = eventDay(entry.link);
  const mine = storyWords(text);
  for (const p of posted) {
    const at = Date.parse(p.at);
    if (!Number.isFinite(at)) continue;
    // A post of this very run carries the wall clock, a little after `now`.
    const age = Math.max(0, now.getTime() - at);
    if (age <= EVENT_DEDUPE_WINDOW_MS && eventKey(p.link) === key) {
      return `event page already posted on ${p.at.slice(0, 16)}Z (${p.tracker})`;
    }
    if (age > SIBLING_DEDUPE_WINDOW_MS || p.tracker === entry.tracker || eventDay(p.link) !== day) continue;
    const theirs = storyWords(p.text);
    const shared = [...mine].filter((w) => theirs.has(w)).length;
    const overlap = shared / Math.max(1, mine.size + theirs.size - shared);
    if (shared >= SIBLING_MIN_SHARED && overlap >= SIBLING_MIN_OVERLAP) {
      return `same story as the ${p.tracker} post of ${p.at.slice(0, 16)}Z (event of ${day}, ${shared} words in common)`;
    }
  }
  return null;
}
