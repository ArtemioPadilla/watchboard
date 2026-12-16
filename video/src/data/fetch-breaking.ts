/**
 * Fetches the top 3 breaking trackers from the Watchboard data directory.
 * Falls back to sample data if the tracker files are unavailable.
 *
 * Supports two scoring modes via VIDEO_MODE env var:
 *   - "conflict" (default): prioritizes breaking news, recent updates, conflict trackers
 *   - "positive": prioritizes trackers with tone="progress"
 *
 * Freshness rules (both modes, see `exclusionReason`):
 *   - A headline already shown in either brief in the last HEADLINE_DEDUP_DAYS
 *     days is excluded (it was 3 days, so every headline returned on day 4)
 *   - A tracker not updated within MAX_AGE_HOURS[mode] is excluded
 *   - A headline that carries its own date ("Nov 14: …") is excluded once that
 *     date is more than MAX_DATED_HEADLINE_HOURS old
 *   - Progress brief only: a headline that reports a setback ("…Fails Phase 3")
 *     is excluded — the filter used to be the tracker's tone, not the headline's
 *   - Fewer than MIN_ITEMS[mode] usable items → the day is skipped, not padded
 *
 * Headline source: a tracker's `meta.heroHeadline`. In the progress brief,
 * when the hero headline is excluded, the tracker's newest verified event of
 * the last MAX_AGE_HOURS that passes the same rules stands in for it
 * (`progressEventHeadline`): the 13 progress trackers rewrite their hero
 * headline every few weeks, so with a 14-day window the brief had nothing
 * left from 2026-12-08 on, while they were adding events every week.
 *
 * Diversity rules (conflict mode):
 *   - Trackers that appeared recently receive a decaying cooldown penalty
 *   - Max 2 trackers from the same domain in the final top 3 (domain diversity pick)
 *
 * Usage: npx tsx video/src/data/fetch-breaking.ts
 *        VIDEO_MODE=positive npx tsx video/src/data/fetch-breaking.ts
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { computeActivity, countKpiDeltas } from '../../../src/lib/activity-index.js';
import { resolveEventDate } from '../../../src/lib/timeline-utils.js';
import { join, resolve } from 'node:path';
import { SAMPLE_DATA, type BreakingData, type BreakingTracker } from './types.js';
import { arcContextFor, loadTrackerEvents } from './arc-context.js';
import { DEFAULT_SLIDE_STYLE } from './slide-style.js';

const TRACKERS_DIR = resolve(import.meta.dirname ?? '.', '../../../trackers');
const OUTPUT_PATH = resolve(import.meta.dirname ?? '.', './breaking.json');
const SOCIAL_DIR = resolve(import.meta.dirname ?? '.', '../../../public/_social');
const DAILY_LOG_PATH = resolve(import.meta.dirname ?? '.', '../../state/daily-log.json');

// ── Tracker diversity state ──────────────────────────────────────────
/**
 * Where the "which trackers were used lately" history lives.
 *
 * `WATCHBOARD_VIDEO_STATE_DIR` overrides it so a test can point at a temp
 * directory. The unit tests used to rm the real file in beforeEach AND
 * afterEach, so `npm test` in this package deleted the repo's committed
 * tracker history — silently, and the next render lost its memory of what had
 * already been shown.
 */
const STATE_DIR = process.env.WATCHBOARD_VIDEO_STATE_DIR
  ?? resolve(import.meta.dirname ?? '.', '../../state');
const STATE_PATH = join(STATE_DIR, 'tracker-history.json');

/** The resolved path, so tests assert against the same file the code writes. */
export const trackerHistoryPath = (): string => STATE_PATH;

export interface TrackerHistory {
  version: number;
  entries: Record<string, string[]>; // slug → ["2026-04-19", "2026-04-18", ...]
}

export function loadHistory(): TrackerHistory {
  try {
    if (!existsSync(STATE_PATH)) return { version: 1, entries: {} };
    const raw = JSON.parse(readFileSync(STATE_PATH, 'utf-8'));
    if (raw && typeof raw === 'object' && raw.version === 1 && typeof raw.entries === 'object') {
      return raw as TrackerHistory;
    }
    return { version: 1, entries: {} };
  } catch {
    return { version: 1, entries: {} };
  }
}

export function pruneHistory(history: TrackerHistory): TrackerHistory {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 7);
  const cutoffStr = cutoff.toISOString().split('T')[0];

  const entries: Record<string, string[]> = {};
  for (const [slug, dates] of Object.entries(history.entries)) {
    const kept = dates.filter((d) => d >= cutoffStr);
    if (kept.length > 0) entries[slug] = kept;
  }
  return { version: 1, entries };
}

export function saveUsedTrackers(slugs: string[]): void {
  if (!existsSync(STATE_DIR)) mkdirSync(STATE_DIR, { recursive: true });
  const history = pruneHistory(loadHistory());
  const today = new Date().toISOString().split('T')[0];

  for (const slug of slugs) {
    if (!history.entries[slug]) {
      history.entries[slug] = [today];
    } else if (!history.entries[slug].includes(today)) {
      history.entries[slug].push(today);
    }
  }

  writeFileSync(STATE_PATH, JSON.stringify(history, null, 2));
}

export function cooldownPenalty(slug: string, history: TrackerHistory): number {
  const dates = history.entries[slug];
  if (!dates || dates.length === 0) return 0;

  const today = new Date().toISOString().split('T')[0];
  // Find most recent past appearance (not today)
  const pastDates = dates.filter((d) => d < today).sort().reverse();
  if (pastDates.length === 0) return 0;

  const mostRecent = pastDates[0];
  const daysAgo = daysSince(mostRecent);

  if (daysAgo <= 1) return 60;
  if (daysAgo <= 2) return 30;
  if (daysAgo <= 3) return 15;
  if (daysAgo <= 4) return 7;
  return 3; // 5+ days ago
}

/**
 * Reward a tracker for having something new to say since it was last shown.
 *
 * "New" is the headline changing. It used to be `meta.lastUpdated` moving past
 * the last appearance — but the nightly bumps `lastUpdated` whether or not the
 * hero headline changed, so sudan-conflict won +20 "novelty" for the same
 * headline it had carried for a month, and came back every fourth day.
 *
 *   never shown (no history, no record)      → +10
 *   shown, and the headline is different     → +20
 *   shown with the same headline             → −20
 *   shown, but what it said is not recorded  →   0 (no reward for novelty nobody can see)
 */
export function noveltyBonus(
  headline: string,
  slug: string,
  history: TrackerHistory,
  lastShownHeadline?: string,
): number {
  const dates = history.entries[slug];
  const inHistory = Boolean(dates && dates.length > 0);
  if (!inHistory && lastShownHeadline === undefined) return 10;
  if (!lastShownHeadline) return 0;
  return sameHeadline(headline, lastShownHeadline) ? -20 : 20;
}

// ── Headline freshness (review 2026-12, V-01) ────────────────────────
/**
 * How long a headline counts as "already shown". 14 days, in either brief.
 *
 * It was 3. Over 2026-11-08 → 12-07, 41 of 93 breaking slots repeated a
 * headline, on a period of exactly four days: the day after it fell out of the
 * window. "Britain Sanctions Sudanese Commanders…" went out seven times.
 */
export const HEADLINE_DEDUP_DAYS = 14;

/**
 * Oldest `meta.lastUpdated` a tracker may have and still be in the brief.
 * The breaking brief is today's news: 72 h. The progress brief draws on 13
 * trackers that update weekly at best, so 14 days — and it used to accept 90.
 */
export const MAX_AGE_HOURS: Record<VideoMode, number> = { conflict: 72, positive: 14 * 24 };

/** A headline that names its own date ("Nov 14: Starship…") is stale once that date is this old. */
export const MAX_DATED_HEADLINE_HOURS = 72;

/**
 * Fewer usable items than this and the brief is skipped rather than padded
 * with a stale or repeated one. The progress brief publishes two or nothing.
 */
export const MIN_ITEMS: Record<VideoMode, number> = { conflict: 1, positive: 2 };

/** Compare headlines as a reader would: case, quotes, punctuation and spacing do not make a headline new. */
export function normalizeHeadline(headline: string): string {
  return headline
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201B\u2032]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sameHeadline(a: string, b: string): boolean {
  return normalizeHeadline(a) === normalizeHeadline(b);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATED_PREFIX = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?\s*[:\u2014\u2013]/i;

/**
 * Age in days of the date a headline carries in front ("Nov 14: …",
 * "Oct 9, 2026 — …"), or null when it carries none. A prefix without a year
 * is read as the most recent such date that is not in the future.
 */
export function datedHeadlineAgeDays(headline: string, now: Date = new Date()): number | null {
  const m = headline.trim().match(DATED_PREFIX);
  if (!m) return null;
  const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
  const day = Number(m[2]);
  if (month < 0 || day < 1 || day > 31) return null;
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let year = m[3] ? Number(m[3]) : now.getUTCFullYear();
  let then = Date.UTC(year, month, day);
  if (!m[3] && then > todayUtc) then = Date.UTC(--year, month, day);
  return Math.floor((todayUtc - then) / 86_400_000);
}

/**
 * A headline that reports a setback. The progress brief filtered on the
 * tracker's tone, so "BioNTech mRNA Cancer Vaccine Fails Phase 3 Trial" went
 * out seven times under "✅ … Science doesn't take days off".
 *
 * Verb forms only: a word right after "of" or "despite" is a noun phrase about
 * the past ("Tesla Unveils New Roadster After Nine Years of Delays"), not news
 * of a setback.
 */
const SETBACK = /(?<!\b(?:of|despite)\s)\b(fail(s|ed|ure|ures)?|halt(s|ed)?|delay(s|ed)?|postpone(s|d)?|cancel(s|led|ed)?|suspend(s|ed)?|scrap(s|ped)?|abandon(s|ed)?|pause[sd]|setbacks?|collapse(s|d)?|crash(es|ed)?|explode(s|d)?|recall(s|ed)?|dies|died|killed|shut(s)? down)\b/i;

export function isSetbackHeadline(headline: string): boolean {
  return SETBACK.test(headline);
}

// ── Events as headlines (progress brief) and as link targets ─────────

/** One event of a tracker's daily partitions, reduced to what selection needs. */
export interface RecentEvent {
  id: string;
  title: string;
  /** YYYY-MM-DD: the event's own date (`year`), else its partition's. */
  date: string;
  /**
   * The date in the event's permalink — `resolveEventDate(year)`, which is
   * what the event pages are built from. Absent when `year` does not resolve:
   * that event has no page, so nothing may link to one.
   */
  pageDate?: string;
  type?: string;
  status?: string;
}

/**
 * The events of a tracker's newest `maxFiles` daily partitions, newest
 * first. Unreadable partitions and events without an id or title are skipped.
 */
export function loadRecentEvents(slug: string, trackersDir: string = TRACKERS_DIR, maxFiles = 20): RecentEvent[] {
  const dir = join(trackersDir, slug, 'data', 'events');
  if (!existsSync(dir)) return [];
  const out: RecentEvent[] = [];
  const files = readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse().slice(0, maxFiles);
  for (const file of files) {
    try {
      const events = JSON.parse(readFileSync(join(dir, file), 'utf-8'));
      if (!Array.isArray(events)) continue;
      for (const e of events) {
        if (typeof e?.id !== 'string' || typeof e?.title !== 'string' || !e.title.trim()) continue;
        const own = typeof e.year === 'string' ? resolveEventDate(e.year) : null;
        out.push({
          id: e.id,
          title: e.title.trim(),
          date: own && /^\d{4}-\d{2}-\d{2}$/.test(own) ? own : file.slice(0, 10),
          ...(own && /^\d{4}-\d{2}-\d{2}$/.test(own) ? { pageDate: own } : {}),
          ...(typeof e.type === 'string' ? { type: e.type } : {}),
          ...(typeof e.status === 'string' ? { status: e.status } : {}),
        });
      }
    } catch {
      // an unreadable partition is fewer candidates, not a failed render
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * The progress brief's stand-in for an excluded hero headline: the newest
 * event that is
 *   - dated inside MAX_AGE_HOURS.positive and not in the future,
 *   - not marked `status: "unverified"` (a public brief does not state an
 *     unverified event as news),
 *   - not of type `setback`,
 *   - and passes `exclusionReason` itself — so a title already shown in
 *     either brief in the last HEADLINE_DEDUP_DAYS days, a self-dated stale
 *     one or a setback headline is skipped exactly as a hero headline is.
 * The no-repeat guarantee holds because the title chosen is what the brief
 * shows and records (`trackerHeadlines` of the post record).
 */
export function progressEventHeadline(
  events: RecentEvent[],
  shown: ShownHeadlines,
  now: Date = new Date(),
): RecentEvent | null {
  const today = now.toISOString().slice(0, 10);
  for (const e of events) {
    if (e.date > today) continue;
    if (e.status === 'unverified' || e.type === 'setback') continue;
    if (exclusionReason({ headline: e.title, lastUpdated: `${e.date}T12:00:00Z` }, 'positive', shown, now)) continue;
    return e;
  }
  return null;
}

const MATCH_WORD = /[\p{L}\p{N}]{3,}/gu;
const matchWords = (s: string) => new Set((normalizeHeadline(s).match(MATCH_WORD) ?? []));

/**
 * The recent event a hero headline is about, so a caption can link to the
 * event page instead of the tracker page. Conservative: at least 70 % of the
 * shorter title's words (3+ letters) must be in the other, and at least
 * three of them. Measured on the 119 active trackers with a hero headline
 * (2026-12-15): 52 matched an event of their last five partitions at ≥ 0.6;
 * between 0.5 and 0.6 the "match" was often a different event, so 0.7 it is.
 * No match → null, and the caption links the tracker page.
 */
export function matchEventForHeadline(headline: string, events: RecentEvent[]): RecentEvent | null {
  const h = matchWords(headline);
  if (h.size < 3) return null;
  let best: RecentEvent | null = null;
  let bestScore = 0;
  for (const e of events) {
    const t = matchWords(e.title);
    if (t.size < 3) continue;
    let shared = 0;
    for (const w of h) if (t.has(w)) shared++;
    const score = shared / Math.min(h.size, t.size);
    if (shared >= 3 && score >= 0.7 && score > bestScore) {
      best = e;
      bestScore = score;
    }
  }
  return best;
}

/** One earlier brief, reduced to what dedup needs: when, and which headline each tracker showed. */
export interface ShownRecord {
  date: string;
  headlines: Record<string, string>;
}

export interface ShownHeadlines {
  /** Every normalized headline shown inside the window, any tracker, either brief. */
  all: Set<string>;
  /** The most recent headline each tracker showed inside the window ('' when the record did not say). */
  lastBySlug: Map<string, { daysAgo: number; headline: string }>;
}

function daysBetween(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86_400_000);
}

/**
 * What the briefs said in the `windowDays` days before `today` (today itself
 * excluded: a re-run of today's job must pick what it picked the first time).
 */
export function collectShownHeadlines(
  records: ShownRecord[],
  today: string,
  windowDays: number = HEADLINE_DEDUP_DAYS,
): ShownHeadlines {
  const all = new Set<string>();
  const lastBySlug = new Map<string, { daysAgo: number; headline: string }>();
  for (const r of records) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) continue;
    const daysAgo = daysBetween(r.date, today);
    if (daysAgo < 1 || daysAgo > windowDays) continue;
    for (const [slug, raw] of Object.entries(r.headlines)) {
      const headline = typeof raw === 'string' ? raw.trim() : '';
      if (headline) all.add(normalizeHeadline(headline));
      const prev = lastBySlug.get(slug);
      // The most recent appearance wins; on the same day, the one that says something.
      if (!prev || daysAgo < prev.daysAgo || (daysAgo === prev.daysAgo && !prev.headline && headline)) {
        lastBySlug.set(slug, { daysAgo, headline });
      }
    }
  }
  return { all, lastBySlug };
}

/**
 * Every earlier brief this checkout knows about: the post records of both
 * briefs (`video-post-<date>.json`, `video-post-progress-<date>.json`) and the
 * breaking brief's `daily-log.json`, which survives a post that never wrote
 * its record. Unreadable files are skipped; a missing directory is no history.
 */
export function loadShownRecords(
  socialDir: string = SOCIAL_DIR,
  dailyLogPath: string = DAILY_LOG_PATH,
): ShownRecord[] {
  const out: ShownRecord[] = [];
  if (existsSync(socialDir)) {
    for (const file of readdirSync(socialDir)) {
      const m = file.match(/^video-post-(?:progress-)?(\d{4}-\d{2}-\d{2})\.json$/);
      if (!m) continue;
      try {
        const post = JSON.parse(readFileSync(join(socialDir, file), 'utf-8'));
        if (post?.trackerHeadlines && typeof post.trackerHeadlines === 'object') {
          out.push({ date: m[1], headlines: post.trackerHeadlines as Record<string, string> });
        } else if (Array.isArray(post?.trackerSlugs)) {
          // Legacy record: who appeared, not what they said.
          out.push({ date: m[1], headlines: Object.fromEntries(post.trackerSlugs.map((s: string) => [s, ''])) });
        }
      } catch {
        // skip malformed files
      }
    }
  }
  if (existsSync(dailyLogPath)) {
    try {
      const log = JSON.parse(readFileSync(dailyLogPath, 'utf-8'));
      if (Array.isArray(log)) {
        for (const entry of log) {
          if (typeof entry?.date !== 'string' || !Array.isArray(entry.items)) continue;
          const headlines: Record<string, string> = {};
          for (const item of entry.items) {
            if (typeof item?.slug === 'string') headlines[item.slug] = typeof item.headline === 'string' ? item.headline : '';
          }
          out.push({ date: entry.date, headlines });
        }
      }
    } catch {
      // an unreadable log is no history, not a failed render
    }
  }
  return out;
}

/**
 * Why a tracker may not appear in today's brief, or null when it may.
 * Pure: the clock and the history are arguments.
 */
export function exclusionReason(
  c: { headline: string; lastUpdated: string },
  mode: VideoMode,
  shown: ShownHeadlines,
  now: Date = new Date(),
): string | null {
  const headline = c.headline.trim();
  if (headline && shown.all.has(normalizeHeadline(headline))) {
    return `headline already shown in the last ${HEADLINE_DEDUP_DAYS} days`;
  }
  const updated = Date.parse(c.lastUpdated);
  const ageHours = Number.isNaN(updated) ? Infinity : (now.getTime() - updated) / 3_600_000;
  if (ageHours > MAX_AGE_HOURS[mode]) {
    return `not updated in the last ${MAX_AGE_HOURS[mode]} h (lastUpdated ${c.lastUpdated})`;
  }
  const datedAge = datedHeadlineAgeDays(headline, now);
  if (datedAge !== null && datedAge * 24 > MAX_DATED_HEADLINE_HOURS) {
    return `headline is dated ${datedAge} days ago`;
  }
  if (mode === 'positive' && isSetbackHeadline(headline)) {
    return 'headline reports a setback, not progress';
  }
  return null;
}

export type VideoMode = 'conflict' | 'positive';

interface TrackerConfig {
  slug: string;
  updateIntervalDays?: number;
  name: string;
  shortName?: string;
  icon: string;
  status: string;
  tone?: string;
  domain?: string;
  temporal?: string;
  tags?: string[];
  map?: { center?: { lat: number; lon: number } };
}

interface MetaData {
  heroHeadline?: string;
  breaking?: boolean;
  dayCount?: number;
  lastUpdated?: string;
}

interface KpiItem {
  id: string;
  label: string;
  value: string;
  source: string;
  /** Structured change (BL-024 / plan E7); feeds the activity index. */
  deltaDetail?: { value: number; direction: 'up' | 'down' | 'flat'; period: string };
}

export interface ScoredCandidate {
  tracker: BreakingTracker;
  score: number;
  breaking: boolean;
  lastUpdated: string;
  /** 0-100 activity index (src/lib/activity-index.ts); adds up to ACTIVITY_BONUS_MAX. */
  activity?: number;
  tone?: string;
  domain?: string;
  temporal?: string;
  tags?: string[];
  dayCount: number;
  /** What this tracker's headline said the last time a brief showed it, if a record says. */
  lastShownHeadline?: string;
}

function parseKpiNumericValue(raw: string): number {
  const cleaned = raw.replace(/[~,+><!]/g, '').trim();
  const match = cleaned.match(/[\d.]+/);
  return match ? parseFloat(match[0]) : 0;
}

/**
 * Extracts display-friendly prefix and suffix from a raw KPI value string.
 *
 * Examples:
 *   "~1.323M"   → prefix: "~",  suffix: "M"
 *   "150,000+"  → prefix: "",   suffix: "+"
 *   "145%"      → prefix: "",   suffix: "%"
 *   "+0.7%"     → prefix: "+",  suffix: "%"
 *   "14 million+" → prefix: "", suffix: " million+"
 *   "49"        → prefix: "",   suffix: ""
 *   "~90"       → prefix: "~",  suffix: ""
 *   "100B+"     → prefix: "",   suffix: "B+"
 *   "4×"        → prefix: "",   suffix: "×"
 */
export function parseKpiDisplay(raw: string): { prefix: string; suffix: string } {
  const s = raw.trim();

  // Leading prefix: ~, +, >, <, !, $, €, £, ¥
  const prefixMatch = s.match(/^([~+><!$€£¥]*)/);
  const prefix = prefixMatch ? prefixMatch[1] : '';

  // After stripping leading prefix, find the numeric core
  const afterPrefix = s.slice(prefix.length);

  // Numeric core: digits, commas, dots, optional dash for ranges
  const numericMatch = afterPrefix.match(/^[\d,.\/–-]+/);
  if (!numericMatch) return { prefix: '', suffix: '' };

  const suffix = afterPrefix.slice(numericMatch[0].length).trim();

  // Normalize common long-form suffixes
  const normalizedSuffix = suffix
    .replace(/^million\+$/i, 'M+')
    .replace(/^million$/i, 'M')
    .replace(/^billion\+$/i, 'B+')
    .replace(/^billion$/i, 'B')
    .replace(/^trillion\+$/i, 'T+')
    .replace(/^trillion$/i, 'T')
    .replace(/^thousand\+$/i, 'K+')
    .replace(/^thousand$/i, 'K');

  return { prefix, suffix: normalizedSuffix };
}

/**
 * Heuristic check — does this URL look like a direct image link, vs. an
 * article page URL that happened to land in the `thumbnail` field by mistake?
 *
 * Accepts:
 *   - explicit image extensions: .jpg .jpeg .png .webp .gif .avif .svg
 *   - known image CDN path patterns: /wp-content/uploads/, i0.wp.com,
 *     i.ytimg.com, /images/, /img/, /photos/, /media/ + ext, /resize=, /fit=
 *
 * Rejects everything else (article URLs, /news/, /story/, /article/, etc.)
 */
function looksLikeImageUrl(url: string): boolean {
  const lower = url.toLowerCase();
  // Direct image extensions (with or without query string)
  if (/\.(jpe?g|png|webp|gif|avif|svg)(\?|$)/i.test(lower)) return true;
  // Common image CDN/host patterns
  if (/i\d?\.(wp\.com|ytimg\.com|imgur\.com|redd\.it)/.test(lower)) return true;
  // wp-content uploads even when extension is masked
  if (/\/wp-content\/uploads\//.test(lower)) return true;
  // Image resize/fit operators
  if (/[?&](resize|fit|w|h)=\d+/.test(lower)) return true;
  return false;
}

function findThumbnailUrls(slug: string, trackersDir: string = TRACKERS_DIR): string[] {
  const eventsDir = join(trackersDir, slug, 'data', 'events');
  if (!existsSync(eventsDir)) return [];

  const eventFiles = readdirSync(eventsDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse()
    .slice(0, 5);

  const directImages: string[] = [];
  const articleUrls: string[] = [];
  for (const file of eventFiles) {
    try {
      const events = JSON.parse(readFileSync(join(eventsDir, file), 'utf-8'));
      if (!Array.isArray(events)) continue;
      for (const event of events) {
        if (!Array.isArray(event.media)) continue;
        for (const item of event.media) {
          // Prefer real image in thumbnail; fall back to media url; collect
          // article URLs separately so the renderer can extract og:image as
          // a last-resort fallback.
          if (item.thumbnail && looksLikeImageUrl(item.thumbnail)) {
            directImages.push(item.thumbnail);
          } else if (item.url && looksLikeImageUrl(item.url)) {
            directImages.push(item.url);
          } else if (item.thumbnail) {
            articleUrls.push(item.thumbnail);
          } else if (item.url) {
            articleUrls.push(item.url);
          }
        }
      }
    } catch {
      // skip malformed event files
    }
  }

  // Direct images win; article URLs only get tried when no direct image is
  // available. The renderer's downloadThumbnail() will detect them as HTML
  // and extract og:image (see render.ts).
  return [...new Set([...directImages, ...articleUrls])];
}

function daysSince(dateStr: string): number {
  const then = new Date(dateStr).getTime();
  const now = Date.now();
  return Math.max(0, Math.floor((now - then) / 86_400_000));
}

/**
 * Escalation signal: how much did this tracker move TODAY, relative to itself?
 *
 * The existing score measures freshness and tone — whether a tracker updated
 * recently and whether its mood fits the video mode. It cannot distinguish a
 * tracker that added one routine event from one that added fifteen including
 * casualties, so a quiet tracker that happens to be `breaking` outranks a war
 * that just escalated. That is the gap #157 describes as "impact ranking".
 *
 * Measured against the tracker's own baseline rather than an absolute count,
 * because trackers have wildly different normal volumes: three events is a
 * huge day for a country-history tracker and a slow one for an active war.
 *
 * Deterministic — reads the daily event partitions, makes no model call.
 */
export function escalationScore(
  slug: string,
  today: string,
  trackersDir: string = TRACKERS_DIR,
): { recent: number; baseline: number; ratio: number; bonus: number } {
  const dir = join(trackersDir, slug, 'data', 'events');
  if (!existsSync(dir)) return { recent: 0, baseline: 0, ratio: 0, bonus: 0 };

  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return { recent: 0, baseline: 0, ratio: 0, bonus: 0 };
  }

  const countOn = (date: string): number => {
    const f = join(dir, `${date}.json`);
    if (!existsSync(f)) return 0;
    try {
      const parsed = JSON.parse(readFileSync(f, 'utf-8'));
      return Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      return 0;
    }
  };

  const shift = (date: string, days: number): string => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - days);
    return d.toISOString().slice(0, 10);
  };

  // Today plus yesterday: the nightly run lands at 14:00 UTC, so "today" alone
  // is empty for a video rendered before it and the signal would vanish.
  const recent = countOn(today) + countOn(shift(today, 1));

  // Baseline: mean daily events over the preceding 14 days, excluding the two
  // days already counted as recent so a spike cannot inflate its own baseline.
  const WINDOW = 14;
  let total = 0;
  for (let i = 2; i < 2 + WINDOW; i++) total += countOn(shift(today, i));
  const baseline = total / WINDOW;

  // Guard the divisor: a tracker with no history at all would otherwise show
  // an infinite ratio on its first event.
  const ratio = recent === 0 ? 0 : recent / Math.max(baseline, 0.5);

  // Bounded so escalation informs the ranking without dominating it — the
  // `breaking` flag is still worth more (100).
  let bonus = 0;
  if (recent > 0) {
    if (ratio >= 4) bonus = 40;
    else if (ratio >= 2.5) bonus = 25;
    else if (ratio >= 1.5) bonus = 12;
    // A tracker moving at its normal rate gets nothing: that is not escalation.
  }

  // Cap by absolute volume. Running this against the real repo showed the
  // ratio alone is not enough: `france` had a baseline of 0.07 events/day, so
  // two events scored the same maximum as a genuine escalation, while
  // `ukraine` going from 1.29/day to 3 scored a third of it. A near-silent
  // tracker publishing twice is noise with a big ratio, not impact.
  const volumeCap = recent >= 6 ? 40 : recent >= 3 ? 25 : 12;
  bonus = Math.min(bonus, volumeCap);

  return { recent, baseline, ratio, bonus };
}

/**
 * Computes a numeric score for a tracker candidate based on the video mode.
 *
 * Returns null if the candidate should be excluded entirely (e.g., wrong tone
 * in positive mode).
 *
 * Cooldown/novelty penalties and bonuses from TrackerHistory are applied in both
 * conflict and positive modes when history is provided.
 */
/** Maximum points the activity index can add in conflict mode. */
export const ACTIVITY_BONUS_MAX = 25;

export function scoreCandidate(
  candidate: ScoredCandidate,
  mode: VideoMode,
  history?: TrackerHistory,
  today?: string,
): number | null {
  const age = daysSince(candidate.lastUpdated);

  if (mode === 'positive') {
    // REQUIRED: tone must be 'progress'
    if (candidate.tone !== 'progress') {
      return null;
    }

    let score = 50; // tone match bonus (always awarded since we passed the check)
    // Anything older than MAX_AGE_HOURS.positive (14 days) never gets here:
    // exclusionReason drops it. This used to score up to 90 days.
    if (age <= 7) score += 30;
    else if (age <= 14) score += 15;
    if (candidate.temporal === 'live') score += 20;
    if (candidate.breaking) score += 15;
    if (candidate.dayCount > 1000) score += 5;
    if (history) {
      const penalty = cooldownPenalty(candidate.tracker.slug, history);
      const novelty = noveltyBonus(candidate.tracker.headline, candidate.tracker.slug, history, candidate.lastShownHeadline);
      score = Math.max(0, score - penalty + novelty);
    }
    return score;
  }

  // conflict mode (default)
  let score = 0;
  if (candidate.breaking) score += 100;
  // Shared activity index (plan E7): the same number the homepage ranks on,
  // scaled so it can reorder non-breaking trackers but never outrank breaking.
  if (typeof candidate.activity === 'number') score += Math.round((Math.max(0, Math.min(100, candidate.activity)) / 100) * ACTIVITY_BONUS_MAX);
  if (age <= 1) score += 30;
  else if (age <= 7) score += 15;
  else if (age <= 30) score += 5;
  if (candidate.domain === 'conflict') score += 10;
  if (candidate.temporal === 'live') score += 5;
  if (candidate.dayCount > 0) score += 3;
  // Impact, not just freshness: a tracker that spiked above its own baseline
  // outranks one that merely updated. See escalationScore.
  if (today) score += escalationScore(candidate.tracker.slug, today).bonus;
  if (history) {
    const penalty = cooldownPenalty(candidate.tracker.slug, history);
    const novelty = noveltyBonus(candidate.tracker.headline, candidate.tracker.slug, history, candidate.lastShownHeadline);
    score = Math.max(0, score - penalty + novelty);
  }

  return score;
}

/** Newest digest date and its sections, so the video's activity matches the homepage's. */
function loadDigestInputs(slug: string, trackersDir: string = TRACKERS_DIR): { latestDigestDate: string | null; sectionsUpdatedCount: number } {
  try {
    const digests = JSON.parse(readFileSync(join(trackersDir, slug, 'data', 'digests.json'), 'utf-8'));
    const d = Array.isArray(digests) ? digests[0] : null;
    return { latestDigestDate: typeof d?.date === 'string' ? d.date : null, sectionsUpdatedCount: Array.isArray(d?.sectionsUpdated) ? d.sectionsUpdated.length : 0 };
  } catch {
    return { latestDigestDate: null, sectionsUpdatedCount: 0 };
  }
}

/** Events of the last 60 daily files, enough for any activity window. */
function loadRecentEventsForActivity(slug: string, trackersDir: string = TRACKERS_DIR): { date: string; sources?: { tier: number }[] }[] {
  const eventsDir = join(trackersDir, slug, 'data', 'events');
  if (!existsSync(eventsDir)) return [];
  const out: { date: string; sources?: { tier: number }[] }[] = [];
  for (const file of readdirSync(eventsDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse().slice(0, 60)) {
    try {
      const events = JSON.parse(readFileSync(join(eventsDir, file), 'utf-8'));
      if (!Array.isArray(events)) continue;
      for (const ev of events) out.push({ date: file.slice(0, 10), sources: Array.isArray(ev?.sources) ? ev.sources : [] });
    } catch { /* skip unreadable partition */ }
  }
  return out;
}

interface LoadedTrackerData {
  tracker: BreakingTracker;
  breaking: boolean;
  lastUpdated: string;
  tone?: string;
  domain?: string;
  temporal?: string;
  tags?: string[];
  dayCount: number;
  /** 0-100 activity index (plan E7). */
  activity?: number;
}

/**
 * Is a translation current enough to speak as today's news?
 *
 * One day of tolerance: the translation pass runs after the English update, so
 * being a few hours behind is normal and being a week behind is not. A missing
 * timestamp on either side counts as not current — unknown freshness is not
 * freshness.
 */
export function isTranslationCurrent(
  enLastUpdated: string | undefined,
  esLastUpdated: string | undefined,
  toleranceMs = 24 * 60 * 60 * 1000,
): boolean {
  if (!enLastUpdated || !esLastUpdated) return false;
  const en = Date.parse(enLastUpdated);
  const es = Date.parse(esLastUpdated);
  if (Number.isNaN(en) || Number.isNaN(es)) return false;
  return es >= en - toleranceMs;
}

function loadTrackerBreaking(slug: string, trackersDir: string = TRACKERS_DIR): LoadedTrackerData | null {
  const trackerDir = join(trackersDir, slug);
  const configPath = join(trackerDir, 'tracker.json');
  const metaPath = join(trackerDir, 'data', 'meta.json');
  const kpisPath = join(trackerDir, 'data', 'kpis.json');
  let kpisForActivity: KpiItem[] = [];

  if (!existsSync(configPath) || !existsSync(metaPath)) return null;

  try {
    const config: TrackerConfig = JSON.parse(readFileSync(configPath, 'utf-8'));
    const meta: MetaData = JSON.parse(readFileSync(metaPath, 'utf-8'));

    if (config.status !== 'active') return null;

    const headline = meta.heroHeadline ?? `${config.shortName ?? config.name} — latest updates`;

    // The Spanish hero headline, where the tracker has a CURRENT one.
    //
    // The homepage has read `data-es/meta.json` since the /es/ cards landed;
    // the video never did, so the Spanish narration track spoke English
    // headlines with a Spanish closing line. Reading the file is the easy half.
    // The hard half is that on 2026-10-19 not one of the 57 Spanish metas was
    // current: median 189 days behind the English, minimum 60, maximum 212.
    // ukraine-war's said "Colapsa el alto al fuego de Pascua" while the English
    // one was about US sanctions waivers. A daily brief that reads a six-month
    // old headline as today's news is worse than one that reads today's news in
    // the wrong language, so the translation is used only while it is current
    // and the narration script reports every line that falls back.
    let headlineEs: string | undefined;
    const esMetaPath = join(trackerDir, 'data-es', 'meta.json');
    if (existsSync(esMetaPath)) {
      try {
        const esMeta: MetaData = JSON.parse(readFileSync(esMetaPath, 'utf-8'));
        const candidate = esMeta.heroHeadline?.trim();
        if (candidate && isTranslationCurrent(meta.lastUpdated, esMeta.lastUpdated)) {
          headlineEs = candidate;
        }
      } catch {
        // Unparseable es meta is not worth failing the render over; the
        // narration falls back to the English headline and reports it.
      }
    }

    let kpiLabel = 'DAY';
    let kpiValue = meta.dayCount ?? 0;
    let kpiPrefix = '';
    let kpiSuffix = '';
    let sourceLabel = 'Multiple sources';
    let sourceTier: 1 | 2 | 3 | 4 = 2;

    if (existsSync(kpisPath)) {
      const kpis: KpiItem[] = JSON.parse(readFileSync(kpisPath, 'utf-8'));
      if (Array.isArray(kpis)) kpisForActivity = kpis;
      if (kpis.length > 0) {
        const topKpi = kpis[0];
        kpiLabel = topKpi.label.toUpperCase();
        kpiValue = parseKpiNumericValue(topKpi.value);
        const kpiDisplay = parseKpiDisplay(topKpi.value);
        kpiPrefix = kpiDisplay.prefix;
        kpiSuffix = kpiDisplay.suffix;
        sourceLabel = topKpi.source.split('/')[0].trim();
      }
    }

    const lat = config.map?.center?.lat ?? 0;
    const lng = config.map?.center?.lon ?? 0;

    const thumbnailUrls = findThumbnailUrls(slug, trackersDir);

    const tracker: BreakingTracker = {
      slug: config.slug,
      name: config.shortName ?? config.name,
      icon: config.icon,
      headline,
      ...(headlineEs ? { headlineEs } : {}),
      kpiLabel,
      kpiValue,
      kpiPrefix,
      kpiSuffix,
      sourceTier,
      sourceLabel,
      mapCenter: [lat, lng],
      thumbnailUrls,
    };

    const tone = config.tone ?? 'neutral';

    return {
      tracker,
      breaking: meta.breaking === true,
      lastUpdated: meta.lastUpdated ?? '2000-01-01',
      tone,
      domain: config.domain,
      temporal: config.temporal,
      tags: config.tags,
      dayCount: meta.dayCount ?? 0,
      activity: computeActivity({
        events: loadRecentEventsForActivity(slug, trackersDir),
        breaking: meta.breaking === true,
        lastUpdated: meta.lastUpdated ?? null,
        kpiDeltaCount: countKpiDeltas(kpisForActivity),
        ...loadDigestInputs(slug, trackersDir),
        temporal: config.temporal,
        updateIntervalDays: config.updateIntervalDays,
      }).score,
    };
  } catch {
    console.warn(`Failed to load tracker: ${slug}`);
    return null;
  }
}

/**
 * Picks the top 3 trackers from a scored list enforcing domain diversity.
 * In conflict mode: max 2 trackers from the same domain.
 * This prevents 3x conflict trackers every single day.
 */
function pickWithDiversity(scored: ScoredCandidate[], mode: VideoMode): ScoredCandidate[] {
  if (mode === 'positive') {
    // Positive mode: tone='progress' already filters, no extra diversity needed
    return scored.slice(0, 3);
  }

  // conflict mode: domain diversity — max 2 from same domain
  const MAX_PER_DOMAIN = 2;
  const domainCount = new Map<string, number>();
  const selected: ScoredCandidate[] = [];

  for (const candidate of scored) {
    if (selected.length >= 3) break;
    const domain = candidate.domain ?? 'unknown';
    const count = domainCount.get(domain) ?? 0;
    if (count >= MAX_PER_DOMAIN) continue;
    domainCount.set(domain, count + 1);
    selected.push(candidate);
  }

  // If diversity reduced us below 3, fill from remaining (relax constraint)
  if (selected.length < 3) {
    const selectedSlugs = new Set(selected.map((c) => c.tracker.slug));
    for (const candidate of scored) {
      if (selected.length >= 3) break;
      if (!selectedSlugs.has(candidate.tracker.slug)) {
        selected.push(candidate);
        selectedSlugs.add(candidate.tracker.slug);
      }
    }
  }

  return selected;
}

export interface FetchBreakingOptions {
  mode?: VideoMode;
  dryRun?: boolean;
  /** Overrides for tests: where trackers and earlier briefs live, and the clock. */
  trackersDir?: string;
  socialDir?: string;
  dailyLogPath?: string;
  now?: Date;
}

export function fetchBreakingData(options: FetchBreakingOptions = {}): BreakingData {
  const mode = options.mode ?? 'conflict';
  const dryRun = options.dryRun ?? false;
  const now = options.now ?? new Date();
  const today = now.toISOString().split('T')[0];
  const trackersDir = options.trackersDir ?? TRACKERS_DIR;

  if (!existsSync(trackersDir)) {
    console.warn('Trackers directory not found, using sample data.');
    return SAMPLE_DATA;
  }

  // Load tracker diversity history (cooldown decay + novelty bonus)
  const trackerHistory = loadHistory();

  // What both briefs said in the last HEADLINE_DEDUP_DAYS days
  const shown = collectShownHeadlines(loadShownRecords(options.socialDir, options.dailyLogPath), today);
  console.log(
    `[dedup] ${shown.all.size} headlines shown in the last ${HEADLINE_DEDUP_DAYS} days ` +
      `across ${shown.lastBySlug.size} trackers`,
  );

  const slugs = readdirSync(trackersDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  const scored: ScoredCandidate[] = [];
  const excluded: string[] = [];
  const eventHeadlines: string[] = [];

  for (const slug of slugs) {
    const loaded = loadTrackerBreaking(slug, trackersDir);
    if (!loaded) continue;

    const candidate: ScoredCandidate = {
      tracker: loaded.tracker,
      score: 0,
      breaking: loaded.breaking,
      lastUpdated: loaded.lastUpdated,
      tone: loaded.tone,
      domain: loaded.domain,
      temporal: loaded.temporal,
      tags: loaded.tags,
      dayCount: loaded.dayCount,
      activity: loaded.activity,
      lastShownHeadline: shown.lastBySlug.get(slug)?.headline,
    };

    // Tone first (positive mode takes progress trackers only): no point
    // reading the events of a tracker this brief never shows.
    if (scoreCandidate(candidate, mode) === null) continue;

    // Repeated, stale, self-dated or (progress) setback headlines never reach
    // the ranking — a penalty only works while something better exists, and
    // on a thin day the repeat used to win anyway.
    const reason = exclusionReason(
      { headline: loaded.tracker.headline ?? '', lastUpdated: loaded.lastUpdated },
      mode,
      shown,
      now,
    );
    const events = loadRecentEvents(slug, trackersDir);
    if (reason) {
      // The progress brief's trackers rewrite their hero headline every few
      // weeks but add events every week: an excluded hero headline gives way
      // to the newest event that passes the same rules.
      const stand = mode === 'positive' ? progressEventHeadline(events, shown, now) : null;
      if (!stand) {
        excluded.push(`${slug}: ${reason}${mode === 'positive' ? '; no recent verified event passes either' : ''}`);
        continue;
      }
      eventHeadlines.push(`${slug}: hero headline excluded (${reason}) — using event ${stand.id} (${stand.date})`);
      candidate.tracker = {
        ...loaded.tracker,
        headline: stand.title,
        headlineSource: 'event',
        ...(stand.pageDate ? { eventId: stand.id, eventDate: stand.pageDate } : {}),
      };
      delete candidate.tracker.headlineEs; // a translation of the hero headline, not of this event
    } else {
      const ev = matchEventForHeadline(loaded.tracker.headline, events.slice(0, 40));
      candidate.tracker = {
        ...loaded.tracker,
        headlineSource: 'hero',
        ...(ev?.pageDate ? { eventId: ev.id, eventDate: ev.pageDate } : {}),
      };
    }

    const calculatedScore = scoreCandidate(candidate, mode, trackerHistory);
    if (calculatedScore === null) continue;
    candidate.score = calculatedScore;
    scored.push(candidate);
  }

  // Sort by score descending, then by lastUpdated descending as tiebreaker
  scored.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    return b.lastUpdated.localeCompare(a.lastUpdated);
  });

  if (dryRun) {
    const modeLabel = mode.toUpperCase();
    console.log(`\n=== ${modeLabel} mode (${today}) — top 10 before diversity pick ===`);
    for (let i = 0; i < Math.min(scored.length, 10); i++) {
      const c = scored[i];
      const prior = shown.lastBySlug.get(c.tracker.slug);
      const recentFlag = prior ? ` (last shown ${prior.daysAgo}d ago, new headline)` : '';
      console.log(`${i + 1}. ${c.tracker.icon} ${c.tracker.name} — score: ${c.score}${recentFlag}`);
      console.log(`   Domain: ${c.domain ?? 'n/a'} | Updated: ${c.lastUpdated} | Breaking: ${c.breaking}`);
      console.log(`   Headline: ${c.tracker.headline}`);
      console.log('');
    }
    if (scored.length === 0) {
      console.log('  No trackers matched this mode.\n');
    }
    if (excluded.length > 0) {
      console.log(`=== EXCLUDED (${excluded.length}) ===`);
      for (const line of excluded) console.log(`  ${line}`);
      console.log('');
    }
  } else if (excluded.length > 0) {
    console.log(`[dedup] excluded ${excluded.length} candidates:`);
    for (const line of excluded) console.log(`  ${line}`);
  }
  if (eventHeadlines.length > 0) {
    console.log(`[progress] ${eventHeadlines.length} candidate(s) from events:`);
    for (const line of eventHeadlines) console.log(`  ${line}`);
  }

  const top3candidates = pickWithDiversity(scored, mode);
  const top3 = top3candidates.map((c) => withArcContext(c.tracker, trackersDir, today));

  if (dryRun) {
    console.log('=== SELECTED (after diversity pick) ===');
    for (const c of top3candidates) {
      console.log(`  ✅ ${c.tracker.icon} ${c.tracker.name} (domain: ${c.domain ?? 'n/a'}, score: ${c.score})`);
    }
    console.log('');
  }

  // Too little that is new: skip the day rather than pad the brief with a
  // repeat — or, as this used to do with zero trackers, with SAMPLE_DATA,
  // which would have gone out to the public channels as if it were news.
  if (top3.length < MIN_ITEMS[mode]) {
    const skipped =
      `${top3.length} usable ${mode === 'positive' ? 'progress' : 'breaking'} item(s), ` +
      `fewer than the ${MIN_ITEMS[mode]} this brief needs`;
    console.warn(`[skip] ${skipped} — no video today`);
    return { date: today, trackers: [], totalTrackers: scored.length, skipped };
  }

  // Persist tracker history so cooldown/novelty state survives across runs
  if (!dryRun) {
    saveUsedTrackers(top3candidates.map((c) => c.tracker.slug));
  }

  return { date: today, trackers: top3, totalTrackers: scored.length };
}

/**
 * The slide's "Follows Dec 12: …" line (arc-context.ts), when the story the
 * headline tells is an event that names an earlier one it follows.
 */
export function withArcContext(tracker: BreakingTracker, trackersDir: string, today: string): BreakingTracker {
  if (!tracker.eventId) return tracker;
  try {
    const line = arcContextFor(loadTrackerEvents(tracker.slug, trackersDir), tracker.slug, tracker.eventId, today, DEFAULT_SLIDE_STYLE.arcLine.maxChars);
    if (!line) return tracker;
    console.log(`[arc] ${tracker.slug}: ${line}`);
    return { ...tracker, arcContext: line };
  } catch (err) {
    // The line is an extra: a failure to build it never costs the slide.
    console.warn(`[arc] ${tracker.slug}: no arc line (${(err as Error).message})`);
    return tracker;
  }
}

// Main execution — only when run directly
const isMain = import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith('fetch-breaking.ts');

if (isMain) {
  const envMode = (process.env.VIDEO_MODE ?? 'conflict') as VideoMode;
  const mode: VideoMode = envMode === 'positive' ? 'positive' : 'conflict';
  const dryRun = process.argv.includes('--dry-run');

  const data = fetchBreakingData({ mode, dryRun });

  if (!dryRun) {
    const outputDir = resolve(OUTPUT_PATH, '..');
    if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true });

    writeFileSync(OUTPUT_PATH, JSON.stringify(data, null, 2));
    console.log(`Breaking data written to ${OUTPUT_PATH}`);
    console.log(`Date: ${data.date}`);
    console.log(`Mode: ${mode}`);
    console.log(`Trackers: ${data.trackers.map((t) => `${t.icon} ${t.name}`).join(', ')}`);
  }
}
