#!/usr/bin/env tsx
/**
 * social-engagement.ts — how does each KIND of post do, per channel and week?
 *
 * Owner decision (2026-12-15): no kind of post is switched off; each one is
 * measured weekly and iterated on until it works. The 2026-12-14 audit had to
 * count interactions by hand (83 over 517 Bluesky posts, 26 alerts with 0);
 * this makes that count a daily file.
 *
 * Subcommands (both run by .github/workflows/metrics-daily.yml):
 *
 *   collect  Bluesky: the account's own feed over the last 4-5 ISO weeks
 *            (public API, no key), each post classified by kind, counts of
 *            likes/reposts/replies/quotes per kind and week. Telegram: the
 *            messages sent per kind and week, from the repo's own send
 *            records (a bot gets no per-message stats on a channel), and
 *            members from audience.json. UTM clicks from PostHog only when
 *            POSTHOG_PERSONAL_API_KEY + POSTHOG_PROJECT_ID exist (else null).
 *            Writes public/_metrics/social-engagement.json. A failed Bluesky
 *            fetch is a warning and leaves the previous file untouched: a
 *            file with no posts is never written as if it were a measurement.
 *   summary  Prints the weekly summary (last complete ISO week vs the one
 *            before) for the PRIVATE ops chat; the workflow sends it on Mondays.
 *
 * Classification, most specific evidence first:
 *   1. the post's URI is a social-queue entry (`postedTo.bluesky.id` / `tweetId`
 *      in public/_social/queue-*.json, or history.json) → that entry's `type`;
 *   2. a reply in our own thread → folded into the thread's root post;
 *   3. a video embed → video_daily / video_brief / video_deepdive / video_progress by the video post records
 *      (public/_social/video-post[-progress]-*.json: rkey, then send time);
 *   4. a light-scan alert: links to a URL the light scan alerted within 30 min
 *      (triage log `alertedAt`), a link with utm_medium=alert, or the alert's
 *      label line (old "Unverified automated alert" or a newer "Automated
 *      alert" / Spanish "Alerta automática" wording);
 *   5. a watchboard.dev link whose utm_medium names a queue type → that type;
 *   6. a reply to someone else → reply; anything else → other.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isoWeekKey, readTriageLog, weeklyLogPath } from '../../src/lib/triage-log';
import {
  SocialEngagementFileSchema,
  type SocialEngagementFile, type SocialEngagementRow, type SocialPostRef, type SocialWeekTotals,
} from '../../src/lib/schemas';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * What the Telegram member count is worth today. audience.json's totals carry
 * the last value that was read; when today's read failed ("fetch failed",
 * 2026-12-19) that value is not "ok" but the last known one, and says so.
 */
export function telegramMembersSource(members: number | null, audienceTelegram: string | undefined): string {
  if (members == null) return `not in audience.json (${audienceTelegram ?? 'file missing'})`;
  if (audienceTelegram === 'ok') return 'ok (audience.json)';
  return `last known value; today's read: ${audienceTelegram ?? 'not recorded'} (audience.json)`;
}

export const ENGAGEMENT_PATH = join(ROOT, 'public', '_metrics', 'social-engagement.json');
const SOCIAL_DIR = join(ROOT, 'public', '_social');
const HOURLY_DIR = join(ROOT, 'public', '_hourly');
const VIDEO_LOG = join(ROOT, 'video', 'state', 'daily-log.json');
const AUDIENCE_PATH = join(ROOT, 'public', '_metrics', 'audience.json');
export const BLUESKY_ACTOR = 'watchboard.bsky.social';
const API = 'https://public.api.bsky.app/xrpc';
/** Complete weeks measured before the current one. */
const WINDOW_WEEKS = 4;
/** Weeks kept in the file; older ones fall off. */
const KEEP_WEEKS = 26;
const MAX_PAGES = 30;
const DAY = 86_400_000;

// ── Types ────────────────────────────────────────────────────────────────

/** The fields of an app.bsky.feed.defs#postView this script reads. */
export interface FeedPost {
  uri: string;
  record: {
    createdAt: string;
    text?: string;
    langs?: string[];
    embed?: { $type?: string; external?: { uri?: string }; media?: { $type?: string } };
    facets?: { features?: { $type?: string; uri?: string }[] }[];
    reply?: { root?: { uri?: string }; parent?: { uri?: string } };
  };
  embed?: { $type?: string; external?: { uri?: string }; media?: { $type?: string } };
  likeCount?: number;
  repostCount?: number;
  replyCount?: number;
  quoteCount?: number;
}
export interface FeedItem { post: FeedPost; reason?: unknown }

/** `video_daily` is the legacy breaking brief, `video_brief` the format that replaced it on 2026-12-17: kept apart so the two can be compared. */
export type VideoKind = 'video_daily' | 'video_brief' | 'video_deepdive' | 'video_progress';
export interface ClassifyContext {
  /** at:// URI → social-queue type. */
  queueKinds: Map<string, string>;
  /** Video post records: Bluesky rkey and send time. */
  videoPosts: { kind: VideoKind; rkey: string | null; postedAt: number }[];
  /** Light-scan alerts: the candidate URL and when the alert went out. */
  alertRecords: { url: string; alertedAt: number }[];
}

export interface ClassifiedPost {
  uri: string;
  url: string;
  kind: string;
  /** Which rule decided the kind (for debugging and the run log). */
  rule: 'queue' | 'thread' | 'video-record' | 'video' | 'alert-record' | 'alert-utm' | 'alert-label' | 'utm' | 'reply' | 'other';
  createdAt: string;
  text: string;
  langs: string[];
  likes: number;
  reposts: number;
  replies: number;
  quotes: number;
  /** Replies of our own folded into this post (threads). */
  threadPosts: number;
}

export interface TelegramEvent { kind: string; at: string }
export interface UtmCount { source: string | null; medium: string | null; campaign: string | null; week: string; count: number }

// ── Classification (pure) ────────────────────────────────────────────────

/** Types the social queue writes (scripts/social-types.ts), read from utm_medium. */
export const QUEUE_TYPES = new Set([
  'digest', 'breaking', 'thread', 'data_viz', 'contested', 'stale_data', 'escalation', 'cross_tracker', 'hot_take', 'meme',
]);

/** First line of a light-scan alert, today's wording and the redesigned one. */
export const ALERT_LABEL = /^\W{0,4}\s*(unverified automated alert|automated alert|automated, not yet verified|alerta autom[aá]tica)/i;

const VIDEO_MATCH_MS = 20 * 60_000;
const ALERT_MATCH_MS = 30 * 60_000;

export const rkeyOf = (uriOrUrl: string): string | null => uriOrUrl.match(/\/(?:app\.bsky\.feed\.post|post)\/([a-z0-9]+)\/?$/i)?.[1] ?? null;
export const postUrl = (uri: string, actor = BLUESKY_ACTOR): string => `https://bsky.app/profile/${actor}/post/${rkeyOf(uri) ?? ''}`;

/** Every link a post carries: facets and the external embed card. */
export function linksOf(post: FeedPost): string[] {
  const out: string[] = [];
  for (const f of post.record.facets ?? []) for (const feat of f.features ?? []) if (feat.uri) out.push(feat.uri);
  const ext = post.record.embed?.external?.uri ?? post.embed?.external?.uri;
  if (ext) out.push(ext);
  return out;
}

const utmMedium = (link: string): string | null => {
  try { return new URL(link).searchParams.get('utm_medium'); } catch { return null; }
};
/** Same URL up to a trailing slash and query string (outlets append tracking). */
const sameUrl = (a: string, b: string) => {
  const norm = (u: string) => u.split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase();
  return norm(a) === norm(b);
};

const isVideo = (post: FeedPost) =>
  [post.record.embed?.$type, post.record.embed?.media?.$type, post.embed?.$type, post.embed?.media?.$type]
    .some((t) => typeof t === 'string' && t.startsWith('app.bsky.embed.video'));

/** Kind of one post, from the post alone (threads are resolved in classifyFeed). */
export function classifyPost(post: FeedPost, ctx: ClassifyContext): { kind: string; rule: ClassifiedPost['rule'] } {
  const queued = ctx.queueKinds.get(post.uri);
  if (queued) return { kind: queued, rule: 'queue' };

  const created = Date.parse(post.record.createdAt);
  if (isVideo(post)) {
    const rkey = rkeyOf(post.uri);
    const byKey = ctx.videoPosts.find((v) => v.rkey && v.rkey === rkey);
    if (byKey) return { kind: byKey.kind, rule: 'video-record' };
    // The Spanish cut is a second post minutes after the recorded English one.
    const near = ctx.videoPosts
      .filter((v) => Math.abs(v.postedAt - created) <= VIDEO_MATCH_MS)
      .sort((a, b) => Math.abs(a.postedAt - created) - Math.abs(b.postedAt - created))[0];
    if (near) return { kind: near.kind, rule: 'video-record' };
    return { kind: 'video', rule: 'video' };
  }

  const links = linksOf(post);
  if (ctx.alertRecords.some((a) => Math.abs(a.alertedAt - created) <= ALERT_MATCH_MS && links.some((l) => sameUrl(l, a.url)))) {
    return { kind: 'alert', rule: 'alert-record' };
  }
  const mediums = links.filter((l) => /(^|\.)watchboard\.dev/i.test(safeHost(l))).map(utmMedium).filter((m): m is string => !!m);
  if (mediums.includes('alert')) return { kind: 'alert', rule: 'alert-utm' };
  if (ALERT_LABEL.test((post.record.text ?? '').trimStart())) return { kind: 'alert', rule: 'alert-label' };
  const typed = mediums.find((m) => QUEUE_TYPES.has(m));
  if (typed) return { kind: typed, rule: 'utm' };
  if (post.record.reply) return { kind: 'reply', rule: 'reply' };
  return { kind: 'other', rule: 'other' };
}

function safeHost(link: string): string {
  try { return new URL(link).hostname; } catch { return ''; }
}

/**
 * Classify a page of the author feed. Reposts of other accounts are skipped.
 * A reply whose thread root is one of our posts in the feed is folded into
 * that root (its counts added, `threadPosts` incremented): a weekly thread is
 * one unit of content, and its twelve replies do not reach followers' feeds
 * as twelve posts. A reply to anyone else is its own post of kind `reply`
 * (unless the queue or another rule knows it).
 */
export function classifyFeed(items: readonly FeedItem[], ctx: ClassifyContext): ClassifiedPost[] {
  const own = items.filter((i) => !i.reason && i.post?.record?.createdAt);
  const byUri = new Map<string, ClassifiedPost>();
  const toPost = (p: FeedPost, kind: string, rule: ClassifiedPost['rule']): ClassifiedPost => ({
    uri: p.uri, url: postUrl(p.uri), kind, rule,
    createdAt: p.record.createdAt, text: p.record.text ?? '', langs: p.record.langs ?? [],
    likes: p.likeCount ?? 0, reposts: p.repostCount ?? 0, replies: p.replyCount ?? 0, quotes: p.quoteCount ?? 0,
    threadPosts: 0,
  });
  const pending: FeedPost[] = [];
  for (const { post } of own) {
    if (post.record.reply && !ctx.queueKinds.has(post.uri)) { pending.push(post); continue; }
    const { kind, rule } = classifyPost(post, ctx);
    byUri.set(post.uri, toPost(post, kind, rule));
  }
  for (const post of pending) {
    const root = byUri.get(post.record.reply?.root?.uri ?? '');
    if (root) {
      root.likes += post.likeCount ?? 0;
      root.reposts += post.repostCount ?? 0;
      root.replies += post.replyCount ?? 0;
      root.quotes += post.quoteCount ?? 0;
      root.threadPosts++;
      if (root.rule !== 'queue') root.rule = 'thread';
      continue;
    }
    const { kind, rule } = classifyPost(post, ctx);
    byUri.set(post.uri, toPost(post, kind, rule));
  }
  // Each of our own thread replies is counted once in its parent's replyCount: take them out.
  for (const p of byUri.values()) if (p.threadPosts) p.replies = Math.max(0, p.replies - p.threadPosts);
  return [...byUri.values()].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
}

// ── Aggregation (pure) ───────────────────────────────────────────────────

export const interactionsOf = (p: Pick<ClassifiedPost, 'likes' | 'reposts' | 'replies' | 'quotes'>) => p.likes + p.reposts + p.replies + p.quotes;

/** Monday 00:00 UTC of the week holding `d`. */
export function mondayOf(d: Date): Date {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() || 7) - 1));
  return t;
}

/** Start of the measured window: the Monday WINDOW_WEEKS complete weeks before this one. */
export const windowStartOf = (now: Date, weeks = WINDOW_WEEKS): Date => new Date(mondayOf(now).getTime() - weeks * 7 * DAY);

/** ISO week keys from `start` to `now`, ascending. */
export function weeksBetween(start: Date, now: Date): string[] {
  const out: string[] = [];
  for (let t = mondayOf(start).getTime(); t <= now.getTime(); t += 7 * DAY) out.push(isoWeekKey(t));
  return out;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function aggregateBluesky(posts: readonly ClassifiedPost[], weeks: readonly string[]): SocialEngagementRow[] {
  const keep = new Set(weeks);
  const buckets = new Map<string, SocialEngagementRow>();
  for (const p of posts) {
    const week = isoWeekKey(p.createdAt);
    if (!keep.has(week)) continue;
    const key = `${p.kind}|${week}`;
    const row = buckets.get(key) ?? {
      channel: 'bluesky' as const, kind: p.kind, week, posts: 0,
      likes: 0, reposts: 0, replies: 0, quotes: 0, interactions: 0, interactionsPerPost: null, langs: {}, utmClicks: null,
    };
    row.posts++;
    row.likes! += p.likes; row.reposts! += p.reposts; row.replies! += p.replies; row.quotes! += p.quotes;
    row.interactions! += interactionsOf(p);
    for (const l of p.langs.length ? p.langs : ['none']) row.langs[l] = (row.langs[l] ?? 0) + 1;
    buckets.set(key, row);
  }
  for (const r of buckets.values()) r.interactionsPerPost = r.posts ? round2((r.interactions ?? 0) / r.posts) : null;
  return sortRows([...buckets.values()]);
}

export function aggregateTelegram(events: readonly TelegramEvent[], weeks: readonly string[]): SocialEngagementRow[] {
  const keep = new Set(weeks);
  const buckets = new Map<string, SocialEngagementRow>();
  for (const e of events) {
    const week = isoWeekKey(e.at);
    if (!keep.has(week)) continue;
    const key = `${e.kind}|${week}`;
    const row = buckets.get(key) ?? {
      channel: 'telegram' as const, kind: e.kind, week, posts: 0,
      likes: null, reposts: null, replies: null, quotes: null, interactions: null, interactionsPerPost: null, langs: {}, utmClicks: null,
    };
    row.posts++;
    buckets.set(key, row);
  }
  return sortRows([...buckets.values()]);
}

/** utm_source/utm_medium/utm_campaign of a click → the channel and kind of the post it came from. */
export function utmTarget(u: Pick<UtmCount, 'source' | 'medium' | 'campaign'>): { channel: 'bluesky' | 'telegram'; kind: string } | null {
  const channel = u.source === 'bluesky' || u.source === 'telegram' ? u.source : null;
  if (!channel) return null;
  if (u.campaign === 'tracker_update') return { channel, kind: 'tracker_update' };
  if (!u.medium || u.medium === 'channel') return null;
  return { channel, kind: u.medium };
}

/**
 * Attach PostHog clicks to the rows. `utm` null = PostHog not configured: every
 * row keeps utmClicks null. Clicks count in the week they happened, and a
 * channel × kind × week with clicks but no post gets a row of its own.
 */
export function applyUtm(rows: SocialEngagementRow[], utm: readonly UtmCount[] | null, weeks: readonly string[]): SocialEngagementRow[] {
  if (utm == null) return rows;
  const keep = new Set(weeks);
  const clicks = new Map<string, number>();
  for (const u of utm) {
    const t = utmTarget(u);
    if (!t || !keep.has(u.week)) continue;
    const k = `${t.channel}|${t.kind}|${u.week}`;
    clicks.set(k, (clicks.get(k) ?? 0) + u.count);
  }
  const out = rows.map((r) => (keep.has(r.week) ? { ...r, utmClicks: clicks.get(`${r.channel}|${r.kind}|${r.week}`) ?? 0 } : r));
  const have = new Set(out.map((r) => `${r.channel}|${r.kind}|${r.week}`));
  for (const [k, n] of clicks) {
    if (have.has(k)) continue;
    const [channel, kind, week] = k.split('|') as ['bluesky' | 'telegram', string, string];
    const nul = channel === 'telegram' ? null : 0;
    out.push({ channel, kind, week, posts: 0, likes: nul, reposts: nul, replies: nul, quotes: nul, interactions: nul, interactionsPerPost: null, langs: {}, utmClicks: n });
  }
  return sortRows(out);
}

function sortRows(rows: SocialEngagementRow[]): SocialEngagementRow[] {
  return rows.sort((a, b) => a.channel.localeCompare(b.channel) || a.week.localeCompare(b.week) || b.posts - a.posts || a.kind.localeCompare(b.kind));
}

/** Text start for a summary line: first meaningful line, whitespace collapsed, cut at a word boundary. */
export function excerpt(text: string, max = 90): string {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  // Skip label lines (the alert's "Unverified automated alert · …", a video's "📊 2026-12-14"):
  // the first line that says something is the one worth quoting.
  const says = (l: string) => !ALERT_LABEL.test(l) && (l.match(/\p{L}{2,}/gu) ?? []).length >= 3;
  const line = lines.find(says) ?? lines[0] ?? '';
  const flat = line.replace(/\s+/g, ' ');
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max / 2 ? cut.slice(0, sp) : cut).replace(/[\s,.;:·—-]+$/, '')}…`;
}

const toRef = (p: ClassifiedPost): SocialPostRef => ({ kind: p.kind, url: p.url, text: excerpt(p.text), createdAt: p.createdAt, interactions: interactionsOf(p) });

/** Best and worst post of each week; ties for worst go to the earliest post and are counted. */
export function weeklyHighlights(posts: readonly ClassifiedPost[], weeks: readonly string[]): SocialEngagementFile['highlights'] {
  return weeks.map((week) => {
    const inWeek = posts.filter((p) => isoWeekKey(p.createdAt) === week);
    if (!inWeek.length) return { channel: 'bluesky' as const, week, best: null, worst: null, worstTies: 0 };
    const best = inWeek.reduce((a, b) => (interactionsOf(b) > interactionsOf(a) ? b : a));
    const min = Math.min(...inWeek.map(interactionsOf));
    const tied = inWeek.filter((p) => interactionsOf(p) === min);
    // Among ties, the kind with the most of them is the one to look at first.
    const perKind = new Map<string, number>();
    for (const p of tied) perKind.set(p.kind, (perKind.get(p.kind) ?? 0) + 1);
    const worstKind = [...perKind].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    const worst = tied.find((p) => p.kind === worstKind)!;
    return {
      channel: 'bluesky' as const, week,
      best: interactionsOf(best) > 0 ? toRef(best) : null,
      worst: toRef(worst),
      worstTies: tied.length,
    };
  });
}

/** Fresh weeks replace the previous run's; older weeks stay, frozen at their last reading, up to KEEP_WEEKS. */
export function mergeWithPrevious(prev: SocialEngagementFile | null, fresh: SocialEngagementFile, now: Date): SocialEngagementFile {
  if (!prev) return fresh;
  const freshWeeks = new Set(weeksBetween(new Date(fresh.windowStart), now));
  const oldest = isoWeekKey(mondayOf(new Date(now.getTime() - (KEEP_WEEKS - 1) * 7 * DAY)));
  const keepOld = (w: string) => !freshWeeks.has(w) && w >= oldest;
  return {
    ...fresh,
    rows: sortRows([...prev.rows.filter((r) => keepOld(r.week)), ...fresh.rows]),
    highlights: [...prev.highlights.filter((h) => keepOld(h.week)), ...fresh.highlights].sort((a, b) => a.week.localeCompare(b.week)),
  };
}

/** The Bluesky account is newer than the site; the history backfill reads the feed back to here. */
export const HISTORY_START = '2026-03-02';
/**
 * First week whose Bluesky and Telegram links carry their own utm_source
 * (#415, #460, #538, all merged on 2026-12-07). Until then Bluesky links had
 * none or X's, so a click could not be told apart: not measured, never 0.
 */
export const LINKS_TAGGED_FROM = '2026-W50';

/**
 * Weekly totals per channel from per-kind rows. A week before the first post,
 * the first recorded Telegram message or LINKS_TAGGED_FROM (clicks) is null there,
 * not 0: nothing was measured.
 */
export function weekTotals(
  rows: readonly SocialEngagementRow[],
  weeks: readonly string[],
  known: { blueskyFrom: string | null; telegramFrom: string | null; clicksFrom: string | null },
  now: Date,
): SocialWeekTotals[] {
  const since = (from: string | null, w: string) => from != null && w >= from;
  const sum = (w: string, channel: string, f: (r: SocialEngagementRow) => number | null) =>
    rows.filter((r) => r.week === w && r.channel === channel).reduce((n, r) => n + (f(r) ?? 0), 0);
  return weeks.flatMap((week) => {
    const mon = mondayOfWeekKey(week, now);
    if (!mon) return [];
    const clicks = (c: string) => (since(known.clicksFrom, week) ? sum(week, c, (r) => r.utmClicks) : null);
    return [{
      week,
      start: mon.toISOString().slice(0, 10),
      bluesky: since(known.blueskyFrom, week) ? { posts: sum(week, 'bluesky', (r) => r.posts), interactions: sum(week, 'bluesky', (r) => r.interactions), clicks: clicks('bluesky') } : null,
      telegram: since(known.telegramFrom, week) ? { posts: sum(week, 'telegram', (r) => r.posts), clicks: clicks('telegram') } : null,
    }];
  }).filter((w) => w.bluesky || w.telegram);
}

/** Fresh weeks replace the archived ones; a channel measured before stays if today's run could not measure it. */
export function mergeHistory(prev: readonly SocialWeekTotals[], fresh: readonly SocialWeekTotals[]): SocialWeekTotals[] {
  // A week the links were not tagged in stays unmeasured, whatever an earlier run
  // archived; that covers the weeks no run reads again, not only the fresh ones.
  const untagged = (w: SocialWeekTotals): SocialWeekTotals => (w.week >= LINKS_TAGGED_FROM ? w : {
    ...w,
    bluesky: w.bluesky && { ...w.bluesky, clicks: null },
    telegram: w.telegram && { ...w.telegram, clicks: null },
  });
  const by = new Map(prev.map((w) => [w.week, w]));
  for (const w of fresh) {
    const old = by.get(w.week);
    by.set(w.week, {
      ...w,
      bluesky: w.bluesky ? { ...w.bluesky, clicks: w.bluesky.clicks ?? old?.bluesky?.clicks ?? null } : old?.bluesky ?? null,
      telegram: w.telegram ? { ...w.telegram, clicks: w.telegram.clicks ?? old?.telegram?.clicks ?? null } : old?.telegram ?? null,
    });
  }
  return [...by.values()].map(untagged).sort((a, b) => a.week.localeCompare(b.week));
}

// ── Weekly summary (pure) ────────────────────────────────────────────────

const fmtRate = (v: number | null) => (v == null ? '—' : v.toFixed(2));
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Monday 00:00 UTC of an ISO week key, found by walking back from `now`. */
export function mondayOfWeekKey(week: string, now: Date): Date | null {
  for (let i = 0; i < 520; i++) {
    const mon = new Date(mondayOf(now).getTime() - i * 7 * DAY);
    if (isoWeekKey(mon) === week) return mon;
  }
  return null;
}

function weekRange(week: string, now: Date): string {
  const mon = mondayOfWeekKey(week, now);
  if (!mon) return week;
  const f = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `${f(mon)}–${f(new Date(mon.getTime() + 6 * DAY))}`;
}

/** True when the send record of channel/kind began after this week ended. */
export function notRecorded(file: Pick<SocialEngagementFile, 'coverageStart'>, channel: string, kind: string, week: string, now: Date): boolean {
  const start = file.coverageStart[`${channel}/${kind}`];
  const mon = mondayOfWeekKey(week, now);
  if (!start || !mon) return false;
  return new Date(mon.getTime() + 7 * DAY).toISOString().slice(0, 10) <= start;
}

/**
 * The Monday note for the private ops chat: per channel and kind, posts and
 * interactions/post for the last complete week against the week before, then
 * the week's best and worst Bluesky post. Plain text, at most `maxChars`
 * (whole kind lines are dropped to fit, never cut).
 */
export function buildWeeklySummary(file: SocialEngagementFile, now: Date, maxChars = 3500): string {
  const week = isoWeekKey(new Date(mondayOf(now).getTime() - 7 * DAY));
  const prevWeek = isoWeekKey(new Date(mondayOf(now).getTime() - 14 * DAY));
  const head = [`Watchboard social · week ${week} (${weekRange(week, now)}) vs ${prevWeek}`];
  if (now.getTime() - Date.parse(file.generatedAt) > 36 * 3600_000) head.push(`(data as of ${file.generatedAt.slice(0, 16).replace('T', ' ')} UTC — today's collection failed)`);

  const sections: string[][] = [];
  for (const channel of ['bluesky', 'telegram'] as const) {
    const rows = file.rows.filter((r) => r.channel === channel);
    const cur = new Map(rows.filter((r) => r.week === week).map((r) => [r.kind, r]));
    const prev = new Map(rows.filter((r) => r.week === prevWeek).map((r) => [r.kind, r]));
    const kinds = [...new Set([...cur.keys(), ...prev.keys()])]
      .sort((a, b) => (cur.get(b)?.posts ?? 0) - (cur.get(a)?.posts ?? 0) || a.localeCompare(b));
    const followers = file.followers[channel];
    const lines = [channel === 'bluesky'
      ? `Bluesky · ${followers ?? '—'} followers`
      : `Telegram · ${followers ?? '—'} members (messages sent; a bot gets no per-message stats)`];
    if (!kinds.length) lines.push('• nothing posted either week');
    for (const kind of kinds) {
      const c = cur.get(kind);
      const p = prev.get(kind);
      const posts = c?.posts ?? 0;
      const clicks = c?.utmClicks != null ? `, ${plural(c.utmClicks, 'click')}` : '';
      const prevMissing = !p && notRecorded(file, channel, kind, prevWeek, now);
      if (channel === 'bluesky') {
        const was = p ? `prev ${fmtRate(p.interactionsPerPost)} over ${plural(p.posts, 'post')}` : prevMissing ? 'prev not recorded' : 'none the week before';
        lines.push(`• ${kind}: ${plural(posts, 'post')}, ${plural(c?.interactions ?? 0, 'interaction')}, ${fmtRate(c?.interactionsPerPost ?? null)}/post (${was})${clicks}`);
      } else {
        const was = p ? `prev ${p.posts}` : prevMissing ? 'prev not recorded' : 'none the week before';
        lines.push(`• ${kind}: ${plural(posts, 'message')} (${was})${clicks}`);
      }
    }
    if (channel === 'bluesky') {
      const h = file.highlights.find((x) => x.channel === 'bluesky' && x.week === week);
      if (h?.best) lines.push(`Best: ${h.best.kind}, ${plural(h.best.interactions, 'interaction')} — "${h.best.text}" ${h.best.url}`);
      else if (h?.worst) lines.push('Best: no post had any interaction');
      if (h?.worst) lines.push(`Worst: ${h.worst.kind}, ${plural(h.worst.interactions, 'interaction')}${h.worstTies > 1 ? ` (${h.worstTies} posts tied)` : ''} — "${h.worst.text}" ${h.worst.url}`);
    }
    sections.push(lines);
  }
  const clicksNote = file.sources.posthog && file.sources.posthog !== 'ok' ? [`UTM clicks: not measured (${file.sources.posthog})`] : [];

  const render = () => [...head, ...sections.flatMap((s) => ['', ...s]), ...(clicksNote.length ? ['', ...clicksNote] : [])].join('\n');
  let text = render();
  // Too long: drop the last (smallest) kind line of the longer section; titles and highlights stay.
  while (text.length > maxChars) {
    const bullets = (s: string[]) => s.filter((l) => l.startsWith('• ')).length;
    const s = sections.reduce((a, b) => (bullets(b) > bullets(a) ? b : a));
    const idx = s.map((l) => l.startsWith('• ')).lastIndexOf(true);
    if (idx < 0) break;
    s.splice(idx, 1);
    text = render();
  }
  return text;
}

// ── I/O ──────────────────────────────────────────────────────────────────

const readJson = <T>(path: string, fallback: T): T => {
  if (!existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; }
};

interface QueueEntryLite { type?: string; tweetId?: string | null; postedTo?: { bluesky?: { id?: string } } }

/** at:// URI → queue type, from every queue file and the posted history. */
export function loadQueueKinds(socialDir = SOCIAL_DIR): Map<string, string> {
  const map = new Map<string, string>();
  const add = (uri: unknown, type: unknown) => {
    if (typeof uri === 'string' && uri.startsWith('at://') && typeof type === 'string' && type) map.set(uri, type);
  };
  if (!existsSync(socialDir)) return map;
  for (const h of readJson<{ tweetId?: string; type?: string }[]>(join(socialDir, 'history.json'), [])) add(h?.tweetId, h?.type);
  for (const f of readdirSync(socialDir).filter((n) => /^queue-\d{4}-\d{2}-\d{2}\.json$/.test(n))) {
    const q = readJson<QueueEntryLite[]>(join(socialDir, f), []);
    if (!Array.isArray(q)) continue;
    for (const e of q) { add(e?.postedTo?.bluesky?.id, e?.type); add(e?.tweetId, e?.type); }
  }
  return map;
}

interface VideoRecordLite { posted?: { bluesky?: { url?: string; postedAt?: string }; telegram?: { postedAt?: string } } }

/** Days whose daily brief was the new format (video/state/daily-log.json, `format: 'brief'`). */
export function newBriefDays(logPath = VIDEO_LOG): Set<string> {
  const log = readJson<unknown>(logPath, []);
  return new Set((Array.isArray(log) ? log : []).flatMap((e: { date?: string; format?: string }) => (e?.format === 'brief' && e.date ? [e.date] : [])));
}

export function loadVideoRecords(socialDir = SOCIAL_DIR, briefDays = newBriefDays()): { bluesky: ClassifyContext['videoPosts']; telegram: TelegramEvent[] } {
  const bluesky: ClassifyContext['videoPosts'] = [];
  const telegram: TelegramEvent[] = [];
  if (!existsSync(socialDir)) return { bluesky, telegram };
  for (const f of readdirSync(socialDir)) {
    const m = f.match(/^video-post-(progress-|deepdive-)?(\d{4}-\d{2}-\d{2})\.json$/);
    if (!m) continue;
    const kind: VideoKind = m[1] === 'progress-' ? 'video_progress' : m[1] ? 'video_deepdive' : briefDays.has(m[2]) ? 'video_brief' : 'video_daily';
    const r = readJson<VideoRecordLite | null>(join(socialDir, f), null);
    const b = r?.posted?.bluesky;
    if (b?.postedAt) bluesky.push({ kind, rkey: b.url ? rkeyOf(b.url) : null, postedAt: Date.parse(b.postedAt) });
    if (r?.posted?.telegram?.postedAt) telegram.push({ kind, at: r.posted.telegram.postedAt });
  }
  return { bluesky, telegram };
}

/**
 * Light-scan alerts sent to the channel (triage log, main file and weekly
 * partitions in the window). `alertedAt` exists since 2026-12-08; older entries
 * that say "light-scan posted directly" were sent too, at their timestamp.
 */
export function alertSentAt(e: { scanType?: string; decision?: string; reason?: string; timestamp?: string; alertedAt?: string }): string | null {
  if (e.scanType !== 'light' || e.decision !== 'update') return null;
  if (e.alertedAt) return e.alertedAt;
  return /^light-scan posted directly/.test(e.reason ?? '') && e.timestamp ? e.timestamp : null;
}

export function loadAlertRecords(weeks: readonly string[], hourlyDir = HOURLY_DIR): { url: string; alertedAt: string; telegram: boolean }[] {
  const main = join(hourlyDir, 'triage-log.json');
  const logs = [readTriageLog(main), ...weeks.map((w) => readTriageLog(weeklyLogPath(main, w)))];
  const seen = new Set<string>();
  const out: { url: string; alertedAt: string; telegram: boolean }[] = [];
  for (const log of logs) {
    for (const e of log.entries) {
      const at = alertSentAt(e);
      if (!at || !e.candidate?.url) continue;
      const k = `${e.candidate.url}|${at}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ url: e.candidate.url, alertedAt: at, telegram: !/held from Telegram/.test(e.reason ?? '') });
    }
  }
  return out;
}

/**
 * Tracker updates the channel really received (telegram-notify.yml's record;
 * `sent` only), and the date that record begins: weeks before it are "not
 * recorded", not zero.
 */
export function loadTelegramUpdates(hourlyDir = HOURLY_DIR): { events: TelegramEvent[]; recordStart: string | null } {
  const f = readJson<{ entries?: { status?: string; sentAt?: string }[] }>(join(hourlyDir, 'telegram-sent.json'), {});
  const entries = (f.entries ?? []).filter((e) => typeof e.sentAt === 'string');
  const recordStart = entries.map((e) => e.sentAt!).sort()[0] ?? null;
  return {
    events: entries.filter((e) => e.status === 'sent').map((e) => ({ kind: 'tracker_update', at: e.sentAt! })),
    recordStart,
  };
}

async function getJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(url, { ...init, headers: { Accept: 'application/json', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${url.split('?')[0]}`);
      return (await r.json()) as T;
    } catch (err) {
      last = err;
      if (attempt === 0) await new Promise((res) => setTimeout(res, 2000));
    }
  }
  throw last;
}

/** Every own post (and reply) created since `since`, newest first, across pages. */
export async function fetchAuthorFeed(since: Date, actor = BLUESKY_ACTOR): Promise<FeedItem[]> {
  const out: FeedItem[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = new URLSearchParams({ actor, limit: '100', filter: 'posts_with_replies' });
    if (cursor) q.set('cursor', cursor);
    const body = await getJson<{ feed?: FeedItem[]; cursor?: string }>(`${API}/app.bsky.feed.getAuthorFeed?${q}`);
    const feed = body.feed ?? [];
    if (page === 0 && feed.length === 0) throw new Error('the author feed came back empty');
    out.push(...feed);
    const oldest = feed.map((i) => i.post?.record?.createdAt).filter(Boolean).sort()[0];
    if (!body.cursor || !feed.length || (oldest && Date.parse(oldest) < since.getTime())) return out;
    cursor = body.cursor;
  }
  console.log(`::warning::social-engagement: stopped after ${MAX_PAGES} pages; the oldest week may be incomplete`);
  return out;
}

async function posthogUtm(since: Date): Promise<UtmCount[] | null> {
  const key = process.env.POSTHOG_PERSONAL_API_KEY;
  const project = process.env.POSTHOG_PROJECT_ID;
  if (!key || !project) return null;
  const host = (process.env.POSTHOG_API_HOST || 'https://us.posthog.com').replace(/\/$/, '');
  const sql = `SELECT properties.utm_source, properties.utm_medium, properties.utm_campaign, toString(toDate(timestamp)) AS day, count() FROM events WHERE event = '$pageview' AND properties.utm_source IN ('bluesky', 'telegram') AND timestamp >= toDateTime('${since.toISOString().slice(0, 19).replace('T', ' ')}') GROUP BY 1, 2, 3, 4 LIMIT 10000`;
  const body = await getJson<{ results?: unknown[][] }>(`${host}/api/projects/${encodeURIComponent(project)}/query/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query: sql } }),
  });
  return (body.results ?? []).map((r) => ({
    source: r[0] == null ? null : String(r[0]), medium: r[1] == null ? null : String(r[1]),
    campaign: r[2] == null ? null : String(r[2]), week: isoWeekKey(String(r[3])), count: Number(r[4]) || 0,
  }));
}

/**
 * Collect and write the file. Returns false, writing nothing, when the
 * Bluesky feed could not be read: yesterday's file stays, because an empty or
 * partial one would read as "no posts".
 */
export async function collect(opts: { fetchFeed?: typeof fetchAuthorFeed; outPath?: string; now?: Date } = {}): Promise<boolean> {
  const now = opts.now ?? new Date();
  const outPath = opts.outPath ?? ENGAGEMENT_PATH;
  const start = windowStartOf(now);
  const weeks = weeksBetween(start, now);
  const prevParsed = SocialEngagementFileSchema.safeParse(readJson<unknown>(outPath, null));
  const prevFile = prevParsed.success ? prevParsed.data : null;
  // The first run with a history reads the whole feed; later ones only the window.
  const histStart = prevFile?.history?.length ? start : new Date(`${HISTORY_START}T00:00:00Z`);
  const histWeeks = weeksBetween(histStart, now);
  const sources: Record<string, string> = {};

  let items: FeedItem[];
  try {
    items = await (opts.fetchFeed ?? fetchAuthorFeed)(histStart);
  } catch (err) {
    console.log(`::warning::social-engagement: Bluesky feed fetch failed (${String(err)}); ${outPath.replace(ROOT + '/', '')} left as it was`);
    return false;
  }

  const videos = loadVideoRecords();
  const alerts = loadAlertRecords(histWeeks);
  const ctx: ClassifyContext = {
    queueKinds: loadQueueKinds(),
    videoPosts: videos.bluesky,
    alertRecords: alerts.map((a) => ({ url: a.url, alertedAt: Date.parse(a.alertedAt) })),
  };
  const histPosts = classifyFeed(items, ctx).filter((p) => Date.parse(p.createdAt) >= histStart.getTime());
  const posts = histPosts.filter((p) => Date.parse(p.createdAt) >= start.getTime());
  sources.bluesky = 'ok';

  let blueskyFollowers: number | null = null;
  try {
    const p = await getJson<{ followersCount?: number }>(`${API}/app.bsky.actor.getProfile?actor=${BLUESKY_ACTOR}`);
    blueskyFollowers = typeof p.followersCount === 'number' ? p.followersCount : null;
    sources.blueskyFollowers = blueskyFollowers == null ? 'no followersCount in profile' : 'ok';
  } catch (err) {
    sources.blueskyFollowers = `error: ${String(err).slice(0, 120)}`;
  }

  const audience = readJson<{ totals?: { telegramMembers?: number | null }; sources?: Record<string, string> } | null>(AUDIENCE_PATH, null);
  const telegramMembers = typeof audience?.totals?.telegramMembers === 'number' ? audience.totals.telegramMembers : null;
  sources.telegramMembers = telegramMembersSource(telegramMembers, audience?.sources?.telegram);
  const updates = loadTelegramUpdates();
  const telegramEvents: TelegramEvent[] = [
    ...alerts.filter((a) => a.telegram).map((a) => ({ kind: 'alert', at: a.alertedAt })),
    ...updates.events,
    ...videos.telegram,
  ];
  const coverageStart: Record<string, string> = {};
  coverageStart['telegram/tracker_update'] = updates.recordStart?.slice(0, 10) ?? now.toISOString().slice(0, 10);
  sources.telegram = 'ok (messages counted from the repo send records; no per-message engagement available)';

  let utm: UtmCount[] | null = null;
  try {
    utm = await posthogUtm(histStart);
    sources.posthog = utm == null ? 'missing secret POSTHOG_PERSONAL_API_KEY / variable POSTHOG_PROJECT_ID' : 'ok';
  } catch (err) {
    sources.posthog = `error: ${String(err).slice(0, 120)}`;
  }

  const rows = applyUtm([...aggregateBluesky(posts, weeks), ...aggregateTelegram(telegramEvents, weeks)], utm, weeks.filter((w) => w >= LINKS_TAGGED_FROM));
  const firstWeek = (isoDates: string[]) => isoDates.map((d) => isoWeekKey(d)).sort()[0] ?? null;
  const known = {
    blueskyFrom: prevFile?.history?.find((w) => w.bluesky)?.week ?? firstWeek(histPosts.map((p) => p.createdAt)),
    // Alerts are most of what the channel gets: weeks before their log would count videos only.
    telegramFrom: prevFile?.history?.find((w) => w.telegram)?.week ?? firstWeek(alerts.map((a) => a.alertedAt)),
    clicksFrom: utm != null ? LINKS_TAGGED_FROM : null,
  };
  const history = mergeHistory(
    prevFile?.history ?? [],
    weekTotals(applyUtm([...aggregateBluesky(histPosts, histWeeks), ...aggregateTelegram(telegramEvents, histWeeks)], utm, histWeeks), histWeeks, known, now),
  );
  const fresh: SocialEngagementFile = {
    version: 1,
    generatedAt: now.toISOString(),
    windowStart: start.toISOString().slice(0, 10),
    followers: { bluesky: blueskyFollowers, telegram: telegramMembers },
    sources,
    coverageStart,
    rows,
    highlights: weeklyHighlights(posts, weeks),
    history,
    notes: [
      'Bluesky counts are read today for every post of the window, so recent weeks keep growing; weeks that leave the window stay frozen at their last reading.',
      'A thread (root post plus our own replies) counts as one post with the interactions of all its parts.',
      'Telegram: messages actually sent (alerts from the triage log, tracker updates with status "sent", video records); a bot cannot read views or reactions on a channel.',
      'Weekly history: Bluesky totals cover the posts still on the account (deleted ones are not counted); older weeks were read once, on the day the history was built. Telegram updates are counted only since 2026-12-15, alerts since the first week shown.',
      'UTM clicks are counted in the week of the click, by utm_source and utm_medium (utm_campaign=tracker_update for Telegram updates).',
    ],
  };
  const merged = mergeWithPrevious(prevFile, fresh, now);
  const file = SocialEngagementFileSchema.parse(merged);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(file, null, 2) + '\n', 'utf8');

  const byRule = new Map<string, number>();
  for (const p of posts) byRule.set(p.rule, (byRule.get(p.rule) ?? 0) + 1);
  console.log(`[social-engagement] ${items.length} feed items → ${posts.length} posts since ${fresh.windowStart} (${weeks[0]} → ${weeks.at(-1)}); rules: ${[...byRule].map(([k, v]) => `${k} ${v}`).join(', ')}`);
  console.log(`[social-engagement] followers: bluesky ${blueskyFollowers ?? '—'}, telegram ${telegramMembers ?? '—'}`);
  const totals = new Map<string, { posts: number; interactions: number | null }>();
  for (const r of rows) {
    const k = `${r.channel} ${r.kind}`;
    const t = totals.get(k) ?? { posts: 0, interactions: r.interactions == null ? null : 0 };
    t.posts += r.posts;
    if (t.interactions != null && r.interactions != null) t.interactions += r.interactions;
    totals.set(k, t);
  }
  for (const [k, t] of [...totals].sort((a, b) => b[1].posts - a[1].posts)) {
    console.log(`  ${k.padEnd(28)} ${plural(t.posts, 'post').padStart(9)}  ${t.interactions == null ? 'interactions n/a' : `${plural(t.interactions, 'interaction')} (${(t.interactions / Math.max(t.posts, 1)).toFixed(2)}/post)`}`);
  }
  for (const [k, v] of Object.entries(sources)) if (!v.startsWith('ok')) console.log(`::warning::social-engagement ${k}: ${v}`);
  return true;
}

function summaryCmd() {
  const parsed = SocialEngagementFileSchema.safeParse(readJson<unknown>(ENGAGEMENT_PATH, null));
  if (!parsed.success) {
    console.error('[social-engagement] summary: public/_metrics/social-engagement.json missing or invalid');
    process.exit(1);
  }
  process.stdout.write(buildWeeklySummary(parsed.data, new Date()) + '\n');
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'collect') { await collect(); return; }
  if (cmd === 'summary') return summaryCmd();
  console.error('usage: social-engagement.ts collect|summary');
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error('[social-engagement] fatal:', err); process.exit(1); });
}
