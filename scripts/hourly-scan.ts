/**
 * hourly-scan.ts
 * RSS/GDELT polling + URL dedup for the hourly breaking-news pipeline.
 * Outputs candidate headlines to /tmp/hourly-candidates.json for hourly-triage.ts.
 */

import { readFileSync, readdirSync, existsSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { XMLParser } from 'fast-xml-parser';
import {
  type Candidate,
  type HeavyState,
  type PendingCandidate,
  loadHeavyState,
  saveHeavyState,
  loadPending,
  splitPending,
  orderPending,
  loadHeavyDecidedUrls,
  heavyDecisionsPath,
  normalizeCandidate,
  feedSummary,
  STRONG_PENDING_SCORE,
  STRONG_PENDING_ALERT_HOURS,
  PATHS,
} from './hourly-types.js';
import { resolveFeedsForActiveTrackers } from '../src/lib/tracker-feeds.js';
import { pollRealtimeSources } from '../src/lib/realtime-sources.js';
import { loadAllTrackers } from './lib/load-trackers-node.js';

// --- Constants ---

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const STOPWORDS = new Set([
  'that', 'this', 'with', 'from', 'have', 'been', 'were', 'they', 'their',
  'about', 'would', 'could', 'should', 'which', 'there', 'where', 'when',
  'what', 'will', 'into', 'also', 'than', 'them', 'then', 'some', 'other',
  'more', 'between', 'including', 'during', 'after', 'before', 'since',
  'under', 'over', 'such', 'each', 'through', 'most', 'same',
]);

const GDELT_ENDPOINT = 'https://api.gdeltproject.org/api/v2/doc/doc';
const GDELT_THEMES =
  'theme:TERROR OR theme:MILITARY OR theme:NATURAL_DISASTER OR theme:POLITICAL_VIOLENCE';

/** Concurrent per-tracker GDELT queries. Kept modest — GDELT rate-limits. */
const GDELT_BATCH_SIZE = 6;
/** Wall-clock cap for the whole per-tracker GDELT phase. */
const GDELT_PHASE_BUDGET_MS = 90_000;
/** Consecutive failed queries after which the endpoint is treated as down. */
const GDELT_FAILURE_STREAK_LIMIT = 8;

/**
 * How far before the previous heavy run the window starts. Covers items that
 * were published while that run was polling, and feeds that publish late.
 */
export const WINDOW_OVERLAP_MS = 30 * 60 * 1000;
/**
 * The furthest back a heavy run looks: the first run, or the first after an
 * outage. Must stay below PRUNE_HOURS (48 h, hourly-types.ts) so every URL in
 * the window is still in `seen` once triaged.
 */
export const MAX_WINDOW_MS = 24 * 60 * 60 * 1000;
/**
 * Candidates handed to AI triage per run. Only these are marked seen; the rest
 * stay eligible for the next run. Was 30, applied in hourly-scan.yml after
 * every candidate had already been marked seen: 77 of 77 runs exceeded it and
 * 13,902 of 16,212 candidates were dropped unread and never looked at again.
 */
export const MAX_TRIAGE_CANDIDATES = 80;

/** High-quality general RSS feeds for broad coverage */
const GENERAL_RSS_FEEDS = [
  // ── Tier 1: Major international wire services & broadsheets ──
  // No Reuters: feeds.reuters.com has served no RSS since 2020 (the light
  // scan's copy failed 97 of 97 runs, audits/latencia.md) and the failure was
  // swallowed, so it read as a quiet feed rather than a dead one.
  'https://rss.nytimes.com/services/xml/rss/nyt/World.xml',
  'https://www.theguardian.com/world/rss',
  'https://www.latimes.com/world-nation/rss2.0.xml',
  // ── Tier 1: Aggregators ──
  'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en',
  'https://news.google.com/rss?hl=es-419&gl=MX&ceid=MX:es-419',
  // ── Tier 2: Regional powerhouses ──
  'https://www.aljazeera.com/xml/rss/all.xml',               // Middle East & Global South
  'https://feeds.bbci.co.uk/news/world/rss.xml',              // UK/Global
  'https://feeds.bbci.co.uk/news/technology/rss.xml',         // Tech
  'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml', // Science
  'https://www.bbc.co.uk/mundo/index.xml',                    // LatAm Spanish
  'https://www.france24.com/en/rss',                          // Africa & Francophone
  'https://www.rfi.fr/en/rss',                                // Africa & Francophone
  'https://rss.dw.com/xml/rss-en-world',                      // German perspective, global
  'https://www.middleeasteye.net/rss',                        // MENA region
  'https://www.scmp.com/rss/91/feed',                         // China & East Asia
  'https://www.japantimes.co.jp/feed/',                       // Japan & East Asia
  'https://www.thehindu.com/news/international/feeder/default.rss', // India & South Asia
  // ── Tier 2: Humanitarian & conflict-specific ──
  'https://reliefweb.int/updates/rss.xml',                    // UN humanitarian (Somalia, Sahel, etc.)
  'https://news.un.org/feed/subscribe/en/news/all/rss.xml',   // UN official
  'https://www.thenewhumanitarian.org/rss.xml',               // Crisis journalism
  // ── Tier 2: LatAm & security ──
  'https://elpais.com/rss/elpais/portada.xml',                // Spain & LatAm
  'https://aristeguinoticias.com/feed/',                      // Mexico investigative
  'https://www.insightcrime.org/feed/',                       // Organized crime LatAm
  'https://www.borderreport.com/feed/',                       // US-Mexico border
];

/** Union the static general feeds with dynamic per-tracker feeds. */
function buildFeedList(): string[] {
  const dynamic = resolveFeedsForActiveTrackers(loadAllTrackers());
  const all = new Set<string>([...GENERAL_RSS_FEEDS, ...dynamic.map((d) => d.url)]);
  return [...all];
}

const XML_PARSER = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
});

// --- Types ---

interface RssItem {
  title: string;
  url: string;
  source: string;
  timestamp: string;
  /** The item's description (scripts/hourly-types.ts feedSummary). */
  summary?: string;
}

/** What one source family did in a run: attempted, worked, failed and why. */
export interface SourceTally {
  attempted: number;
  ok: number;
  failed: { url: string; reason: string }[];
  /** Attempts never made (GDELT budget or circuit breaker). */
  skipped: number;
  /** Items returned in the window by the sources that worked. */
  items: number;
}

export interface SourceReport {
  rssTracker: SourceTally;
  rssGeneral: SourceTally;
  gdeltTracker: SourceTally;
  gdeltGlobal: SourceTally;
}

export const emptyTally = (): SourceTally => ({ attempted: 0, ok: 0, failed: [], skipped: 0, items: 0 });

const SOURCE_LABELS: Record<keyof SourceReport, string> = {
  rssTracker: 'RSS (tracker feeds)',
  rssGeneral: 'RSS (general feeds)',
  gdeltTracker: 'GDELT (per tracker)',
  gdeltGlobal: 'GDELT (global sweep)',
};

/**
 * Pure: one line per source family, saying how many sources failed. A run
 * where every feed timed out used to print the same "No new candidates" as a
 * quiet hour; these lines are what tells them apart.
 */
export function describeSources(report: SourceReport): string[] {
  return (Object.keys(SOURCE_LABELS) as (keyof SourceReport)[]).map((k) => {
    const t = report[k];
    const parts = [`${t.ok}/${t.attempted} ok`];
    if (t.failed.length) parts.push(`${t.failed.length} failed`);
    if (t.skipped) parts.push(`${t.skipped} skipped`);
    return `${SOURCE_LABELS[k]}: ${parts.join(', ')}; ${t.items} item(s) in window`;
  });
}

/** Pure: failed and skipped sources across the report, and all sources (attempted + skipped). */
export function unhealthySources(report: SourceReport): { failed: number; skipped: number; total: number } {
  let failed = 0, skipped = 0, total = 0;
  for (const t of Object.values(report)) {
    failed += t.failed.length;
    skipped += t.skipped;
    total += t.attempted + t.skipped;
  }
  return { failed, skipped, total };
}

interface TrackerInfo {
  slug: string;
  searchContext: string;
  rssFeeds: string[];
}

// --- Public exports ---

/**
 * Extracts 4+ character lowercase words from text, excluding stopwords and
 * pure numeric tokens.
 */
export function extractKeywords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .split(/[\s\-\/,.:;!?()\[\]{}'"]+/)
    .filter((w) => w.length >= 4 && !/^\d+$/.test(w) && !STOPWORDS.has(w));
  return new Set(words);
}

/**
 * Finds the best matching tracker for a headline based on keyword overlap.
 * Returns the slug of the tracker with the most hits (minimum 2), or null.
 */
export function matchTrackerByKeywords(
  headline: string,
  trackerKeywords: Map<string, Set<string>>,
): string | null {
  const headlineKw = extractKeywords(headline);
  let bestSlug: string | null = null;
  let bestScore = 1; // minimum threshold: must exceed 1 (i.e., >= 2)

  for (const [slug, kwSet] of trackerKeywords) {
    let hits = 0;
    for (const kw of headlineKw) {
      if (kwSet.has(kw)) hits++;
    }
    if (hits > bestScore) {
      bestScore = hits;
      bestSlug = slug;
    }
  }

  return bestSlug;
}

/**
 * Parses RSS 2.0 or Atom XML and returns normalized items.
 */
export function parseRssFeed(xml: string): RssItem[] {
  const parsed = XML_PARSER.parse(xml);
  const items: RssItem[] = [];

  // RSS 2.0 format
  if (parsed.rss?.channel) {
    const channel = parsed.rss.channel;
    const rawItems = Array.isArray(channel.item)
      ? channel.item
      : channel.item
        ? [channel.item]
        : [];

    for (const item of rawItems) {
      const title = typeof item.title === 'string' ? item.title.trim() : '';
      const url =
        typeof item.link === 'string'
          ? item.link.trim()
          : typeof item.guid === 'string'
            ? item.guid.trim()
            : '';
      const timestamp =
        typeof item.pubDate === 'string'
          ? new Date(item.pubDate).toISOString()
          : new Date().toISOString();
      const source =
        typeof item.source === 'string'
          ? item.source.trim()
          : typeof item['dc:creator'] === 'string'
            ? item['dc:creator'].trim()
            : '';

      if (title && url) {
        const summary = feedSummary(item.description, title);
        items.push({ title, url, source, timestamp, ...(summary ? { summary } : {}) });
      }
    }
    return items;
  }

  // Atom format
  if (parsed.feed) {
    const feed = parsed.feed;
    const rawEntries = Array.isArray(feed.entry)
      ? feed.entry
      : feed.entry
        ? [feed.entry]
        : [];

    for (const entry of rawEntries) {
      const title =
        typeof entry.title === 'string'
          ? entry.title.trim()
          : typeof entry.title === 'object' && entry.title?.['#text']
            ? String(entry.title['#text']).trim()
            : '';

      // Atom link can be an object with @_href attribute or a string
      let url = '';
      if (Array.isArray(entry.link)) {
        const altLink = entry.link.find(
          (l: { '@_rel'?: string; '@_href'?: string }) =>
            !l['@_rel'] || l['@_rel'] === 'alternate',
        );
        url = altLink?.['@_href'] ?? entry.link[0]?.['@_href'] ?? '';
      } else if (typeof entry.link === 'object' && entry.link?.['@_href']) {
        url = String(entry.link['@_href']);
      } else if (typeof entry.link === 'string') {
        url = entry.link.trim();
      }

      const timestamp =
        typeof entry.updated === 'string'
          ? new Date(entry.updated).toISOString()
          : typeof entry.published === 'string'
            ? new Date(entry.published).toISOString()
            : new Date().toISOString();

      const source =
        typeof entry.author?.name === 'string' ? entry.author.name.trim() : '';

      if (title && url) {
        const summary = feedSummary(entry.summary, title);
        items.push({ title, url, source, timestamp, ...(summary ? { summary } : {}) });
      }
    }
    return items;
  }

  return items;
}

/**
 * Removes candidates whose URLs are already in the seen set.
 */
export function dedup(candidates: Candidate[], seenUrls: Set<string>): Candidate[] {
  return candidates.filter((c) => !seenUrls.has(c.url));
}

/**
 * The heavy scan's state: its own clock (`lastHeavyScan`, so the window
 * measures the time since the previous heavy run rather than since the latest
 * light run) and its own `seen`. Kept in `public/_hourly/heavy-state.json`;
 * the heavy scan never writes the light scan's `state.json` (see `HeavyState`).
 */
export type HeavyScanState = HeavyState;

/**
 * Start of the publication window for this run:
 * `max(lastHeavyScan − 30 min, now − 24 h)`.
 *
 * Replaces a fixed two-hour window: with heavy runs ~9 h apart (GitHub drops
 * most scheduled runs) it covered about 20% of the time. A missing or
 * unparseable `lastHeavyScan` counts as no previous run; one in the future
 * counts as now.
 */
export function scanWindowStart(lastHeavyScan: string | undefined, now: Date): Date {
  const floor = now.getTime() - MAX_WINDOW_MS;
  const last = lastHeavyScan ? Date.parse(lastHeavyScan) : NaN;
  if (Number.isNaN(last)) return new Date(floor);
  return new Date(Math.max(Math.min(last, now.getTime()) - WINDOW_OVERLAP_MS, floor));
}

/**
 * Picks the candidates for AI triage. `priority` (pending entries the light
 * scan queued) goes first. The rest is taken round-robin across trackers,
 * newest first within each, so one busy tracker cannot fill the batch; items
 * no tracker matched come last.
 */
export function selectForTriage(
  priority: Candidate[],
  rest: Candidate[],
  cap: number = MAX_TRIAGE_CANDIDATES,
): Candidate[] {
  const newestFirst = (a: Candidate, b: Candidate) =>
    (b.timestamp || '').localeCompare(a.timestamp || '');
  const out = priority.slice(0, cap);

  const groups = new Map<string, Candidate[]>();
  const unmatched: Candidate[] = [];
  for (const c of rest) {
    if (!c.matchedTracker) {
      unmatched.push(c);
      continue;
    }
    const g = groups.get(c.matchedTracker);
    if (g) g.push(c);
    else groups.set(c.matchedTracker, [c]);
  }
  const queues = [...groups.values()].map((g) => g.sort(newestFirst));
  queues.sort((a, b) => newestFirst(a[0], b[0]));

  for (let round = 0; out.length < cap; round++) {
    let took = false;
    for (const q of queues) {
      if (round < q.length && out.length < cap) {
        out.push(q[round]);
        took = true;
      }
    }
    if (!took) break;
  }
  for (const c of unmatched.sort(newestFirst)) {
    if (out.length >= cap) break;
    out.push(c);
  }
  return out;
}

/**
 * The state to save after a heavy run: the previous heavy state with
 * `lastHeavyScan` moved to now and only `triaged` added to `seen`. Unknown
 * fields are spread through. (When both scans shared state.json, rebuilding
 * it as `{ lastScan, seen }` erased the light scan's `alerted` and
 * `gdacsSeeded` on every heavy run, P-01; the heavy scan now has a file of
 * its own and never writes state.json.)
 */
export function markTriaged(
  state: HeavyScanState,
  triaged: Candidate[],
  now: Date,
): HeavyScanState {
  const ts = now.toISOString();
  const known = new Set(state.seen.map((s) => s.url));
  const added: HeavyState['seen'] = [];
  for (const c of triaged) {
    if (known.has(c.url)) continue;
    known.add(c.url);
    added.push({ url: c.url, tracker: c.matchedTracker ?? 'unknown', eventId: '', ts });
  }
  return { ...state, lastHeavyScan: ts, seen: [...state.seen, ...added] };
}

// --- Internal helpers ---

/**
 * Loads all active (non-draft) tracker configs and extracts slug, searchContext,
 * and any rssFeeds.
 */
function loadActiveTrackers(): TrackerInfo[] {
  const trackersDir = PATHS.trackersDir;
  const trackers: TrackerInfo[] = [];

  if (!existsSync(trackersDir)) return trackers;

  const slugs = readdirSync(trackersDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  for (const slug of slugs) {
    const configPath = join(trackersDir, slug, 'tracker.json');
    if (!existsSync(configPath)) continue;
    try {
      const config = JSON.parse(readFileSync(configPath, 'utf8'));
      if (config.status !== 'active') continue;
      trackers.push({
        slug,
        searchContext: config.ai?.searchContext ?? config.name ?? slug,
        rssFeeds: config.ai?.rssFeeds ?? [],
      });
    } catch {
      // skip malformed configs
    }
  }

  return trackers;
}

/**
 * Builds a keyword set for each tracker from its searchContext.
 */
function buildTrackerKeywordMap(trackers: TrackerInfo[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const t of trackers) {
    map.set(t.slug, extractKeywords(t.searchContext));
  }
  return map;
}

/**
 * Collects source URLs from recent event files for a tracker (for dedup).
 */
function collectEventUrls(slug: string, daysBack: number): Set<string> {
  const urls = new Set<string>();
  const eventsDir = join(PATHS.trackersDir, slug, 'data', 'events');
  if (!existsSync(eventsDir)) return urls;

  const cutoff = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);

  const files = readdirSync(eventsDir)
    .filter((f) => f.endsWith('.json'))
    .filter((f) => {
      const dateStr = f.replace('.json', '');
      return new Date(dateStr) >= cutoff;
    });

  for (const file of files) {
    try {
      const events = JSON.parse(readFileSync(join(eventsDir, file), 'utf8'));
      if (!Array.isArray(events)) continue;
      for (const event of events) {
        if (Array.isArray(event.media)) {
          for (const m of event.media) {
            if (m.url) urls.add(m.url);
          }
        }
        if (Array.isArray(event.sources)) {
          for (const s of event.sources) {
            if (s.url) urls.add(s.url);
          }
        }
      }
    } catch {
      // skip malformed files
    }
  }

  return urls;
}

/**
 * Fetches a GDELT query and returns raw article data.
 *
 * `items` is `null` when the request itself failed (network error, timeout,
 * non-OK status) as opposed to succeeding with no articles, and `error` says
 * why. Callers use that distinction to trip a circuit breaker when the
 * endpoint is unreachable — see the GDELT phase in `scan()` — and to log a
 * failure as a failure rather than as "0 articles".
 */
async function queryGdelt(
  query: string,
  maxRecords: number = 25,
  timespanMinutes: number = 120,
): Promise<{ items: RssItem[] | null; error?: string }> {
  const params = new URLSearchParams({
    query,
    mode: 'ArtList',
    maxrecords: String(maxRecords),
    timespan: `${Math.max(15, Math.ceil(timespanMinutes))}min`,
    sort: 'DateDesc',
    format: 'json',
  });

  const url = `${GDELT_ENDPOINT}?${params.toString()}`;

  try {
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      headers: { 'User-Agent': 'Watchboard/1.0 hourly-scan' },
    });
    if (!resp.ok) return { items: null, error: `HTTP ${resp.status}` };
    const data = await resp.json();
    const articles = data?.articles ?? [];
    const items: RssItem[] = articles.map(
      (a: { title?: string; url?: string; domain?: string; seendate?: string }) => ({
        title: a.title ?? '',
        url: a.url ?? '',
        source: a.domain ?? '',
        timestamp: a.seendate
          ? new Date(
              a.seendate.replace(
                /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/,
                '$1-$2-$3T$4:$5:$6Z',
              ),
            ).toISOString()
          : new Date().toISOString(),
      }),
    );
    return { items };
  } catch (err) {
    return { items: null, error: errorReason(err) };
  }
}

/** Short reason for a failed fetch: "timeout", or the error's own message. */
function errorReason(err: unknown): string {
  const e = err as { name?: string; message?: string; cause?: { code?: string } };
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'timeout';
  return e?.cause?.code ?? e?.message ?? String(err);
}

/**
 * Resolves a Google News RSS redirect URL to the actual article URL.
 * Returns the original URL if not a Google News URL or on failure.
 */
async function resolveGoogleNewsUrl(url: string): Promise<string> {
  if (!url.startsWith('https://news.google.com/rss/articles/')) return url;
  try {
    const resp = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(5_000),
      headers: { 'User-Agent': 'Watchboard/1.0 hourly-scan' },
    });
    // The final URL after redirects
    if (resp.url && resp.url !== url) return resp.url;
    return url;
  } catch {
    return url;
  }
}

/**
 * Processes an array of items in parallel batches of a given size.
 */
async function processBatched<T, R>(
  items: T[],
  batchSize: number,
  label: string,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  const totalBatches = Math.ceil(items.length / batchSize);

  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const batchNum = Math.floor(i / batchSize) + 1;
    console.log(`[hourly-scan] ${label}: batch ${batchNum}/${totalBatches} (${batch.length} items)`);
    const settled = await Promise.allSettled(batch.map(fn));
    for (const r of settled) {
      if (r.status === 'fulfilled') results.push(r.value);
    }
  }

  return results;
}

/**
 * Fetches and parses RSS feeds for each tracker, returning raw items with
 * their tracker slug tagged. Processes feeds in parallel batches of 10.
 */
async function fetchRssFeeds(
  feeds: { slug: string; url: string }[],
  since: Date,
  tally: SourceTally = emptyTally(),
): Promise<{ item: RssItem; slug: string }[]> {
  const results: { item: RssItem; slug: string }[] = [];

  await processBatched(feeds, 10, 'Fetching RSS', async ({ slug, url }) => {
    // Failures are non-fatal but never silent: each one is counted and named,
    // so a dead feed does not read as a quiet one.
    tally.attempted++;
    try {
      const resp = await fetch(url, {
        signal: AbortSignal.timeout(10_000),
        headers: { 'User-Agent': 'Watchboard/1.0 hourly-scan' },
      });
      if (!resp.ok) {
        tally.failed.push({ url, reason: `HTTP ${resp.status}` });
        return;
      }
      const xml = await resp.text();
      const items = parseRssFeed(xml);
      if (items.length === 0 && !/<(rss|feed)[\s>]/i.test(xml)) {
        tally.failed.push({ url, reason: 'not an RSS or Atom document' });
        return;
      }
      tally.ok++;
      for (const item of items) {
        // Drop items published before this run's window (scanWindowStart)
        if (item.timestamp) {
          const itemDate = new Date(item.timestamp);
          if (!isNaN(itemDate.getTime()) && itemDate < since) continue;
        }
        results.push({ item, slug });
        tally.items++;
      }
    } catch (err) {
      tally.failed.push({ url, reason: errorReason(err) });
    }
  });

  // Resolve Google News redirect URLs in batches
  const googleNewsIndices: number[] = [];
  for (let i = 0; i < results.length; i++) {
    if (results[i].item.url.startsWith('https://news.google.com/rss/articles/')) {
      googleNewsIndices.push(i);
    }
  }

  if (googleNewsIndices.length > 0) {
    console.log(`[hourly-scan] Resolving ${googleNewsIndices.length} Google News URL(s)...`);
    const resolved = await processBatched(
      googleNewsIndices,
      10,
      'Resolving Google News URLs',
      async (idx) => {
        const resolvedUrl = await resolveGoogleNewsUrl(results[idx].item.url);
        return { idx, resolvedUrl };
      },
    );
    let changed = 0;
    for (const { idx, resolvedUrl } of resolved) {
      if (resolvedUrl !== results[idx].item.url) changed++;
      results[idx].item.url = resolvedUrl;
    }
    console.log(
      `[hourly-scan] Google News: ${changed} of ${googleNewsIndices.length} URL(s) resolved; ` +
        `the rest keep the news.google.com URL`,
    );
  }

  return results;
}

// --- Main orchestrator ---

/**
 * Main scan function: polls RSS feeds and GDELT for items published since
 * `scanWindowStart`, and returns the ones not already seen. It does not mark
 * anything seen; `runHeavyScan` does that for the candidates it hands to
 * triage.
 */
export async function scan(
  opts: { state?: HeavyScanState; now?: Date } = {},
): Promise<{ candidates: Candidate[]; state: HeavyScanState; windowStart: Date; sources: SourceReport }> {
  const state: HeavyScanState = opts.state ?? loadHeavyState();
  const now = opts.now ?? new Date();
  const windowStart = scanWindowStart(state.lastHeavyScan, now);
  const windowMinutes = (now.getTime() - windowStart.getTime()) / 60_000;
  console.log(
    `[hourly-scan] window: items published since ${windowStart.toISOString()} ` +
      `(${(windowMinutes / 60).toFixed(1)} h; previous heavy run ${state.lastHeavyScan || 'none recorded'})`,
  );
  const seenUrls = new Set(state.seen.map((e) => e.url));

  const trackers = loadActiveTrackers();
  const trackerKeywordMap = buildTrackerKeywordMap(trackers);

  // Collect URLs from recent events across all trackers (last 7 days)
  for (const t of trackers) {
    const eventUrls = collectEventUrls(t.slug, 7);
    for (const u of eventUrls) seenUrls.add(u);
  }

  const candidates: Candidate[] = [];
  const sources: SourceReport = {
    rssTracker: emptyTally(),
    rssGeneral: emptyTally(),
    gdeltTracker: emptyTally(),
    gdeltGlobal: emptyTally(),
  };

  // 1. RSS feeds (per-tracker rssFeeds arrays)
  const rssFeedList: { slug: string; url: string }[] = [];
  for (const t of trackers) {
    for (const feedUrl of t.rssFeeds) {
      rssFeedList.push({ slug: t.slug, url: feedUrl });
    }
  }

  if (rssFeedList.length > 0) {
    const rssResults = await fetchRssFeeds(rssFeedList, windowStart, sources.rssTracker);
    for (const { item, slug } of rssResults) {
      if (!item.title || !item.url) continue;
      const c = normalizeCandidate(item, slug, 'rss', item.summary ? { summary: item.summary } : {});
      candidates.push(c);
    }
  }

  // 1b. General RSS feeds (broad coverage — matched by keywords)
  const generalFeedList = buildFeedList().map((url) => ({ slug: '__general__', url }));
  if (generalFeedList.length > 0) {
    const generalResults = await fetchRssFeeds(generalFeedList, windowStart, sources.rssGeneral);
    for (const { item } of generalResults) {
      if (!item.title || !item.url) continue;
      const matched = matchTrackerByKeywords(item.title, trackerKeywordMap);
      candidates.push(normalizeCandidate(item, matched, 'rss', item.summary ? { summary: item.summary } : {}));
    }
  }

  // 2. Per-tracker GDELT queries (using searchContext)
  //
  // Bounded on purpose. This used to be a serial `for` loop over every tracker,
  // which is fine while GDELT is healthy but catastrophic when it is not: a
  // stalled endpoint burns its ~10s connect timeout per call, so ~96 trackers
  // cost ~18 min and starved the rest of the job until it hit the workflow
  // timeout. Batch the calls, cap the whole phase on wall-clock, and stop early
  // once the endpoint looks dead rather than paying the timeout 96 times.
  const gdeltTrackers = trackers.filter((t) => t.searchContext);
  const gdeltStart = Date.now();
  let failStreak = 0;
  let gdeltDone = 0;

  for (let i = 0; i < gdeltTrackers.length; i += GDELT_BATCH_SIZE) {
    if (Date.now() - gdeltStart > GDELT_PHASE_BUDGET_MS) {
      sources.gdeltTracker.skipped = gdeltTrackers.length - gdeltDone;
      console.warn(
        `[hourly-scan] GDELT phase budget (${GDELT_PHASE_BUDGET_MS / 1000}s) exhausted — ` +
          `skipping ${gdeltTrackers.length - gdeltDone} of ${gdeltTrackers.length} tracker queries`,
      );
      break;
    }
    if (failStreak >= GDELT_FAILURE_STREAK_LIMIT) {
      sources.gdeltTracker.skipped = gdeltTrackers.length - gdeltDone;
      console.warn(
        `[hourly-scan] GDELT endpoint unreachable (${failStreak} consecutive failures) — ` +
          `skipping ${gdeltTrackers.length - gdeltDone} of ${gdeltTrackers.length} tracker queries`,
      );
      break;
    }

    const batch = gdeltTrackers.slice(i, i + GDELT_BATCH_SIZE);
    console.log(
      `[hourly-scan] GDELT per-tracker: batch ${Math.floor(i / GDELT_BATCH_SIZE) + 1}/` +
        `${Math.ceil(gdeltTrackers.length / GDELT_BATCH_SIZE)} (${batch.length} items)`,
    );

    const settled = await Promise.all(
      batch.map(async (t) => ({ slug: t.slug, ...(await queryGdelt(t.searchContext!, 10, windowMinutes)) })),
    );

    for (const { slug, items, error } of settled) {
      gdeltDone++;
      sources.gdeltTracker.attempted++;
      if (items === null) {
        sources.gdeltTracker.failed.push({ url: `gdelt:${slug}`, reason: error ?? 'failed' });
        failStreak++;
        continue;
      }
      sources.gdeltTracker.ok++;
      failStreak = 0;
      for (const item of items) {
        if (!item.title || !item.url) continue;
        candidates.push(normalizeCandidate(item, slug, 'gdelt'));
        sources.gdeltTracker.items++;
      }
    }
  }

  // 3. GDELT global sweep (catches out-of-scope events).
  // Skipped when the per-tracker phase already proved the endpoint is down.
  if (failStreak < GDELT_FAILURE_STREAK_LIMIT) {
    const { items: gdeltItems, error } = await queryGdelt(GDELT_THEMES, 50, windowMinutes);
    sources.gdeltGlobal.attempted++;
    if (gdeltItems === null) {
      sources.gdeltGlobal.failed.push({ url: 'gdelt:global', reason: error ?? 'failed' });
    } else {
      sources.gdeltGlobal.ok++;
    }
    for (const item of gdeltItems ?? []) {
      if (!item.title || !item.url) continue;
      const matched = matchTrackerByKeywords(item.title, trackerKeywordMap);
      candidates.push(normalizeCandidate(item, matched, 'gdelt'));
      sources.gdeltGlobal.items++;
    }
  } else {
    sources.gdeltGlobal.skipped = 1;
    console.warn('[hourly-scan] Skipping GDELT global sweep — endpoint unreachable');
  }

  for (const line of describeSources(sources)) console.log(`[hourly-scan] ${line}`);
  for (const t of [sources.rssTracker, sources.rssGeneral]) {
    for (const f of t.failed) console.warn(`[hourly-scan] RSS failed: ${f.url} — ${f.reason}`);
  }
  const gdeltReasons = new Map<string, number>();
  for (const f of [...sources.gdeltTracker.failed, ...sources.gdeltGlobal.failed]) {
    gdeltReasons.set(f.reason, (gdeltReasons.get(f.reason) ?? 0) + 1);
  }
  if (gdeltReasons.size) {
    console.warn(
      `[hourly-scan] GDELT failures by reason: ` +
        [...gdeltReasons].map(([r, n]) => `${r} ×${n}`).join(', '),
    );
  }

  // 4. Dedup against seen URLs
  const fresh = dedup(candidates, seenUrls);

  // 5. Intra-batch dedup (same URL from multiple sources → keep first)
  const uniqueByUrl = new Map<string, Candidate>();
  for (const c of fresh) {
    if (!uniqueByUrl.has(c.url)) uniqueByUrl.set(c.url, c);
  }
  const dedupedFresh = [...uniqueByUrl.values()];
  console.log(
    `[hourly-scan] ${candidates.length} item(s) polled -> ${fresh.length} not seen before -> ` +
      `${dedupedFresh.length} unique URL(s)`,
  );

  return { candidates: dedupedFresh, state, windowStart, sources };
}

/**
 * The candidates the light scan queued that this heavy run should triage, in
 * triage order: highest score first, then the longest wait (orderPending).
 *
 * An entry leaves only when a heavy triage recorded a decision for it
 * (`decidedUrls`, the URL keys in heavy-triage.json), never because an
 * earlier run marked it seen: the heavy `seen` is stamped at poll time, before
 * the triage runs. Deduplicated within the queue; entries under
 * STRONG_PENDING_SCORE older than PENDING_MAX_AGE_HOURS are left out, strong
 * ones wait until decided. What does not fit the triage cap stays queued.
 */
export function selectPending(
  entries: PendingCandidate[],
  decidedUrls: ReadonlySet<string>,
  now: Date,
): { candidates: Candidate[]; alreadyTriaged: number; expired: number; overdue: PendingCandidate[] } {
  const { waiting, consumed, expired, overdue } = splitPending(entries, decidedUrls, now);
  const urls = new Set<string>();
  const candidates: Candidate[] = [];
  for (const e of orderPending(waiting)) {
    if (urls.has(e.candidate.url)) continue;
    urls.add(e.candidate.url);
    candidates.push(e.candidate);
  }
  return { candidates, alreadyTriaged: consumed.length, expired: expired.length, overdue };
}

/**
 * One heavy-scan run: poll, fold in realtime and pending candidates, pick the
 * batch for triage, and save state with only that batch marked seen.
 */
export async function runHeavyScan(
  opts: {
    /** The heavy scan's own state file (read and written). */
    heavyStatePath?: string;
    /** The light scan's state.json: read only, once, to migrate `lastHeavyScan`. */
    legacyStatePath?: string;
    /** The light scan's queue: read only (see `splitPending`). */
    pendingPath?: string;
    /** heavy-triage.json: the decisions earlier heavy runs recorded (read only here). */
    decisionsPath?: string;
    candidatesPath?: string;
    now?: Date;
    pollRealtime?: () => Promise<Candidate[]>;
  } = {},
): Promise<{
  triage: Candidate[];
  state: HeavyScanState;
  windowStart: Date;
  promoted: number;
  sources: SourceReport;
}> {
  const heavyStatePath = opts.heavyStatePath ?? PATHS.heavyState;
  const legacyStatePath = opts.legacyStatePath ?? PATHS.state;
  const pendingPath = opts.pendingPath ?? PATHS.pendingCandidates;
  const decisionsPath = opts.decisionsPath ?? heavyDecisionsPath();
  const candidatesPath = opts.candidatesPath ?? '/tmp/hourly-candidates.json';
  const now = opts.now ?? new Date();

  const loaded = loadHeavyState(heavyStatePath, legacyStatePath, now);
  const seenUrls = new Set(loaded.seen.map((s) => s.url));

  // What the light scans queued since the previous heavy run. Read first so a
  // URL that is both queued and in this run's own poll counts as pending and
  // goes to the front of the batch.
  const queue = loadPending(pendingPath);
  const pending = selectPending(queue.entries, loadHeavyDecidedUrls(decisionsPath), now);
  console.log(
    `[hourly-scan] pending queue (${pendingPath}): ${queue.entries.length} entries -> ` +
      `${pending.candidates.length} waiting, ${pending.alreadyTriaged} already triaged, ` +
      `${pending.expired} expired`,
  );
  if (pending.overdue.length > 0) {
    console.log(
      `::warning::hourly-scan: ${pending.overdue.length} candidate(s) scored >= ${STRONG_PENDING_SCORE} have waited ` +
        `more than ${STRONG_PENDING_ALERT_HOURS} h for a heavy triage; they go first in this batch`,
    );
  }
  const pendingUrls = new Set(pending.candidates.map((c) => c.url));

  const { candidates: polled, windowStart, sources } = await scan({ state: loaded, now });

  // Realtime candidates are deduped against the same heavy `seen` that scan()
  // used, plus the in-flight batch.
  const inFlight = new Set([...seenUrls, ...polled.map((c) => c.url)]);
  const realtime = await (opts.pollRealtime ?? pollRealtimeSources)();
  for (const c of realtime) {
    if (inFlight.has(c.url)) continue;
    inFlight.add(c.url);
    polled.push(c);
  }
  const candidates = polled.filter((c) => !pendingUrls.has(c.url));

  const triage = selectForTriage(pending.candidates, candidates);
  const promoted = Math.min(pending.candidates.length, MAX_TRIAGE_CANDIDATES);
  const left = candidates.length + pending.candidates.length - triage.length;
  // Searched for in run logs (review item P-03): keep the wording.
  console.log(`[hourly-scan] promoted ${promoted} pending candidate(s) to triage`);
  console.log(
    `[hourly-scan] ${candidates.length} new + ${pending.candidates.length} pending -> ` +
      `${triage.length} for triage (cap ${MAX_TRIAGE_CANDIDATES}); ${left} left unseen for the next run`,
  );
  if (pending.candidates.length > MAX_TRIAGE_CANDIDATES) {
    console.warn(
      `[hourly-scan] ${pending.candidates.length - MAX_TRIAGE_CANDIDATES} pending candidate(s) ` +
        `exceed the triage cap; they stay queued for the next run`,
    );
  }

  const state = markTriaged(loaded, triage, now);
  saveHeavyState(state, heavyStatePath);

  // "0 candidates" only means a quiet window when every source answered.
  const health = unhealthySources(sources);
  if (health.failed > 0 || health.skipped > 0) {
    console.log(
      `::warning::hourly-scan: ${health.failed} source(s) failed and ${health.skipped} were skipped ` +
        `of ${health.total}; this run saw less than the full window (details above)`,
    );
  }
  if (triage.length === 0) {
    console.log(
      health.failed > 0 || health.skipped > 0
        ? `[hourly-scan] No new candidates from the sources that answered ` +
            `(${health.failed} failed, ${health.skipped} skipped). Exiting.`
        : '[hourly-scan] No new candidates. Exiting.',
    );
  } else {
    writeFileSync(candidatesPath, JSON.stringify(triage, null, 2), 'utf8');
    console.log(`[hourly-scan] ${triage.length} candidate(s) written to ${candidatesPath}`);
  }

  return { triage, state, windowStart, promoted, sources };
}

// --- CLI entry point ---

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1]
) {
  await runHeavyScan();
}
