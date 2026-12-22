/**
 * social-weekly.ts — the Sunday thread, built from the week's digests.
 *
 * weekly-digest.yml used to append this thread with a judge it made up
 * (`score: 0.75, verdict: 'REVIEW'`), status `pending_review` and the retired
 * `journalist` voice. Threads never auto-approve, nobody approved anything in
 * /social/, and the posters read only the day's file, so all five threads of
 * November expired unposted at midnight (audit 2026-12, SC-04 / S-e).
 *
 * Its quality rules are this module's: no hollow digest, every part within
 * X's 280 and Bluesky's 300 with the poster's link and label, and whole
 * sentences only (a summary whose first sentence does not fit is left out).
 *
 * The thread is now auto-approved, because nothing in it is written by a
 * model: every part is a tracker's own digest text, hollow digests ("no new
 * events") left out, cut at a sentence to fit. Its judge says exactly that
 * (`method: 'template'`). Bluesky posts it on the next slot; X only if the
 * owner lets auto-approved entries through (X_ALLOW_AUTO_APPROVED).
 */
import { readerDigestText } from '../../src/lib/digest-text';
import type { QueueEntry } from '../social-types.js';
import { twitterWeightedLength } from '../social-types.js';
import { isHollowDigest, type DigestLike } from './social-judge.js';

export interface WeeklyTrackerInput {
  slug: string;
  name: string;
  digests: Array<DigestLike & { date?: string }>;
}

export interface WeeklyOptions {
  now: Date;
  baseUrl: string;
  newId: () => string;
  maxTrackers?: number;
  costPerPost?: number;
}

/** X counts a URL as 23; Bluesky counts graphemes up to 300. Fit both. */
const X_MAX = 280;
const BSKY_MAX = 300;

/**
 * What bluesky-post.ts adds to a thread's last post: "\n\n🔗 " + the link with
 * its utm_* parameters (~90) and, when it fits, "\n" + the short AI label
 * (~55). Kept free so the vote line never costs the post its label.
 */
const POSTER_RESERVE = 160;

/** The weekly thread's invitation to /vote. */
export function voteLine(baseUrl: string): string {
  return `Which tracker should we build next? Vote: ${baseUrl.replace(/\/$/, '')}/vote/`;
}

function graphemes(s: string): number {
  return [...new Intl.Segmenter().segment(s)].length;
}

export function fits(text: string): boolean {
  return twitterWeightedLength(text) <= X_MAX && graphemes(text) <= BSKY_MAX;
}

/**
 * Sentences split at a `.`, `!` or `?` followed by whitespace, so "5.1" or
 * "U.S." inside a sentence does not cut it (the old match() silently dropped
 * "A magnitude 5." from "A magnitude 5.1 aftershock…").
 */
function sentencesOf(flat: string): string[] {
  return flat.split(/(?<=[.!?])\s+/).filter((x) => x.trim() !== '');
}

/**
 * Whole sentences of `summary` that fit in `make(summary)`, else '' (the part
 * then carries only the tracker name and link). Never a sentence cut in the
 * middle: "…" endings read as a broken post (audit 2026-12-14, item 2).
 */
export function fitSummary(summary: string, make: (s: string) => string): string {
  const flat = summary.replace(/\s+/g, ' ').trim();
  if (fits(make(flat))) return flat;
  const sentences = sentencesOf(flat).filter((x) => /[.!?]$/.test(x)).map((x) => `${x} `);
  if (sentences.length === 0) sentences.push(flat);
  let acc = '';
  for (const s of sentences) {
    const next = `${acc}${s}`.trim();
    if (!fits(make(next))) break;
    acc = `${next} `;
  }
  return acc.trim();
}

const NOTHING_SENTENCE = /^(no (new|other|further|verifi)|nightly review[^.]*\bno\b|searches?\b[^.]*\b(no|nothing)\b|only the meta)/i;

/**
 * A digest's summary without its "nothing found" sentences ("No other gap-day
 * events with 2+ sources were found."), which say nothing to a reader.
 */
export function newsText(summary: string): string {
  const flat = readerDigestText(summary.replace(/\s+/g, ' ').trim()).text;
  const sentences = sentencesOf(flat);
  return sentences.map((s) => s.trim()).filter((s) => s && !NOTHING_SENTENCE.test(s)).join(' ');
}

export function buildWeeklyThread(trackers: readonly WeeklyTrackerInput[], opts: WeeklyOptions): QueueEntry | null {
  const to = opts.now.toISOString().slice(0, 10);
  const from = new Date(opts.now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
  const base = opts.baseUrl.replace(/\/$/, '');
  const maxTrackers = opts.maxTrackers ?? 10;

  const rows = trackers
    .map((t) => {
      const week = t.digests
        .filter((d) => d.date && d.date >= from && d.date <= to && !isHollowDigest(d))
        .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
      return { ...t, week };
    })
    .filter((t) => t.week.length > 0)
    .sort((a, b) => b.week.length - a.week.length || a.slug.localeCompare(b.slug));

  if (rows.length === 0) return null;

  const header = `Watchboard Weekly — ${from} to ${to}\n\n${rows.length} tracker${rows.length === 1 ? '' : 's'} recorded verified news this week. Thread:`;
  const parts = [header];
  for (const r of rows.slice(0, maxTrackers)) {
    const head = `${r.name} (${r.week.length} update${r.week.length > 1 ? 's' : ''})`;
    const url = `${base}/${r.slug}/`;
    const make = (s: string) => `${head}\n${s}\n${url}`;
    const text = r.week.map((d) => newsText(d.summary ?? '')).find((t) => t) ?? '';
    const fitted = text ? fitSummary(text, make) : '';
    parts.push(fitted ? make(fitted) : `${head}\n${url}`);
  }
  // The poster appends "\n\n{link}" to the last part (Bluesky also the AI
  // label, bluesky-post.ts threadLastPost), so the closing line stays last.
  const more = rows.length > maxTrackers ? `…and ${rows.length - maxTrackers} more trackers.` : 'Every tracker:';
  const closing = `${more} #Watchboard`;
  const tail = fits(`${closing}\n\n${base}`) ? closing : more;
  // The /vote invitation (owner decision VT-01): weekly thread only, and only
  // when the last post still fits with the poster's link and label.
  const withVote = `${voteLine(base)}\n\n${tail}`;
  parts.push(fits(`${withVote}\n\n${base}`) && graphemes(withVote) <= BSKY_MAX - POSTER_RESERVE ? withVote : tail);

  const cost = opts.costPerPost ?? 0.01;
  return {
    id: opts.newId(),
    type: 'thread',
    voice: 'analyst',
    tracker: 'watchboard',
    lang: 'en',
    text: header,
    hashtags: ['#Watchboard'],
    link: base,
    image: null,
    memegenUrl: null,
    publishAt: new Date(Math.ceil(opts.now.getTime() / 60_000) * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    status: 'auto_approved',
    estimatedCost: Math.round(parts.length * cost * 100) / 100,
    judge: {
      method: 'template',
      score: 1,
      verdict: 'PUBLISH',
      comment: 'Built verbatim from the week’s tracker digests (hollow ones left out); no model wrote it.',
      factChecks: [],
    },
    threadTweets: parts,
    tweetId: null,
    postedAt: null,
  };
}

/** Replace an earlier, unposted weekly thread in the day's queue; keep the rest. */
export function mergeWeekly<T extends Partial<QueueEntry> & { postedTo?: unknown }>(existing: readonly T[], thread: T): T[] {
  const isOldWeekly = (e: T) => e && e.type === 'thread' && e.tracker === 'watchboard' && e.status !== 'posted' && !e.postedTo;
  return [...existing.filter((e) => e && !isOldWeekly(e)), thread];
}
