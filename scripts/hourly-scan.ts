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
  feedSummary, outletUrl,
  STRONG_PENDING_SCORE,
  STRONG_PENDING_ALERT_HOURS,
  PATHS,
} from './hourly-types.js';
import { resolveFeedsForActiveTrackers, GENERAL_FEEDS } from '../src/lib/tracker-feeds.js';
import { pollRealtimeSources } from '../src/lib/realtime-sources.js';
import { loadAllTrackers } from './lib/load-trackers-node.js';
import {
  fetchGkgStream,
  pickGkgCandidates,
  GDELT_LASTUPDATE_URL,
  GDELT_LASTUPDATE_TRANSLATION_URL,
  MAX_FILES as GDELT_MAX_FILES,
  TRANSLATION_LAG_MS,
  type GkgRow,
} from './lib/gdelt-gkg.js';
import { buildKeywordIndices, routeCandidate, type KeywordIndex } from '../src/lib/keyword-match.js';
import { classifySource } from '../src/lib/source-tiers.js';
import { parsePublishedAt } from './hourly-types.js';
import {
  applyObservations,
  failedObservation,
  observeDates,
  summarizeHealth,
  type SourceKind,
  type SourceObservation,
} from './lib/source-health.js';
import { loadHealthFile, saveHealthFile } from './lib/source-health-node.js';

// --- Constants ---

const STOPWORDS = new Set([
  'that', 'this', 'with', 'from', 'have', 'been', 'were', 'they', 'their',
  'about', 'would', 'could', 'should', 'which', 'there', 'where', 'when',
  'what', 'will', 'into', 'also', 'than', 'them', 'then', 'some', 'other',
  'more', 'between', 'including', 'during', 'after', 'before', 'since',
  'under', 'over', 'such', 'each', 'through', 'most', 'same',
]);

/**
 * GDELT comes from its 15-minute GKG file exports (scripts/lib/gdelt-gkg.ts).
 * The DOC API it replaced delivered 0 items in every December 2026 run (429,
 * text answers, resets). Budget for both streams together.
 */
const GDELT_PHASE_BUDGET_MS = 60_000;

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
 * 80 → 120 on 2026-12-20: the new source registry (#706) brings ~330 items
 * scored >= OWN_CANDIDATE_MIN_SCORE per 3 h window; at ~18 heavy runs a day
 * (14 dispatched, the schedule fallback) 120 gives ~2,160 triage places a
 * day against ~2,600 such items, and the least relevant are the ones left.
 */
export const MAX_TRIAGE_CANDIDATES = 120;
/**
 * The heavy scan's own polled items reach the triage only from this router
 * score (the light scan queues from MODERATE_THRESHOLD, 0.25). Measured on a
 * 3 h window of 2026-12-20: 917 unique items, 290 non-GDELT at >= 0.25, 267 at
 * >= 0.4. The 0.25–0.4 band was misrouted ("CPP-NPA declares ceasefire" →
 * world-war-2, "Lake Chad fishing community attack" → october-7-attack); the
 * 0.4–0.5 band was on topic (Strait of Hormuz flows, Russian generals).
 */
export const OWN_CANDIDATE_MIN_SCORE = 0.4;

/**
 * Broad feeds every heavy run polls. The list lives in src/lib/tracker-feeds.ts
 * with the country, region and domain feeds; re-exported for the census.
 */
export const GENERAL_RSS_FEEDS: string[] = GENERAL_FEEDS.map((f) => f.url);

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
  /** Publication date, or the parse time when the item carries none (legacy). */
  timestamp: string;
  /** The item's description (scripts/hourly-types.ts feedSummary). */
  summary?: string;
  outletUrl?: string;
  /** The item's own publication date; null when absent or unparseable. */
  publishedAt?: string | null;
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
  gdelt: SourceTally;
}

export const emptyTally = (): SourceTally => ({ attempted: 0, ok: 0, failed: [], skipped: 0, items: 0 });

const SOURCE_LABELS: Record<keyof SourceReport, string> = {
  rssTracker: 'RSS (tracker feeds)',
  rssGeneral: 'RSS (general feeds)',
  gdelt: 'GDELT (GKG files)',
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
 * Parses RSS 2.0, RSS 1.0 (RDF) or Atom XML and returns normalized items.
 *
 * RDF (nature.com, AllAfrica, DW's rdf feeds, Taipei Times) puts its items
 * beside the channel and dates them with `dc:date`; it used to read as "not
 * an RSS or Atom document". An unparseable date no longer throws (it failed
 * the whole feed); `publishedAt` is null for it and for an undated item.
 */
export function parseRssFeed(xml: string): RssItem[] {
  const parsed = XML_PARSER.parse(xml);
  const items: RssItem[] = [];

  // RSS 2.0 format, or RSS 1.0 (RDF)
  const rdf = parsed['rdf:RDF'];
  if (parsed.rss?.channel || rdf) {
    const holder = parsed.rss?.channel ?? rdf;
    const rawItems = Array.isArray(holder.item)
      ? holder.item
      : holder.item
        ? [holder.item]
        : [];

    for (const item of rawItems) {
      const title = typeof item.title === 'string' ? item.title.trim() : '';
      const url =
        typeof item.link === 'string'
          ? item.link.trim()
          : typeof item.guid === 'string'
            ? item.guid.trim()
            : '';
      const publishedAt = parsePublishedAt(item.pubDate ?? item['dc:date']);
      const timestamp = publishedAt ?? new Date().toISOString();
      const source =
        typeof item.source === 'string'
          ? item.source.trim()
          : typeof item['dc:creator'] === 'string'
            ? item['dc:creator'].trim()
            : '';

      if (title && url) {
        const summary = feedSummary(item.description, title);
        const outlet = outletUrl(item.source);
        items.push({ title, url, source, timestamp, publishedAt, ...(summary ? { summary } : {}), ...(outlet ? { outletUrl: outlet } : {}) });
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

      const publishedAt = parsePublishedAt(entry.updated ?? entry.published);
      const timestamp = publishedAt ?? new Date().toISOString();

      const source =
        typeof entry.author?.name === 'string' ? entry.author.name.trim() : '';

      if (title && url) {
        const summary = feedSummary(entry.summary, title);
        items.push({ title, url, source, timestamp, publishedAt, ...(summary ? { summary } : {}) });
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
 * most relevant then newest first within each, so one busy tracker cannot fill the batch; items
 * no tracker matched come last.
 */
export function selectForTriage(
  priority: Candidate[],
  rest: Candidate[],
  cap: number = MAX_TRIAGE_CANDIDATES,
): Candidate[] {
  const newestFirst = (a: Candidate, b: Candidate) =>
    (b.relevance ?? 0) - (a.relevance ?? 0) || (b.timestamp || '').localeCompare(a.timestamp || '');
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
      if (config.status !== 'active' || config.catchAll) continue;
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

/** Short reason for a failed fetch: "timeout", or the error's own message. */
function errorReason(err: unknown): string {
  const e = err as { name?: string; message?: string; cause?: { code?: string } };
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'timeout';
  return e?.cause?.code ?? e?.message ?? String(err);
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
  /** Receives one health observation per fetch (source-health.ts). */
  onObservation: (o: SourceObservation) => void = () => {},
): Promise<{ item: RssItem; slug: string }[]> {
  const results: { item: RssItem; slug: string }[] = [];

  await processBatched(feeds, 10, 'Fetching RSS', async ({ slug, url }) => {
    // Failures are non-fatal but never silent: each one is counted and named,
    // so a dead feed does not read as a quiet one.
    tally.attempted++;
    const kind: SourceKind = url.includes('news.google.com') ? 'gnews' : 'rss';
    const fail = (reason: string) => {
      tally.failed.push({ url, reason });
      onObservation(failedObservation(url, kind, reason));
    };
    try {
      const resp = await fetch(url, {
        signal: AbortSignal.timeout(10_000),
        headers: { 'User-Agent': 'Watchboard/1.0 hourly-scan' },
      });
      if (!resp.ok) {
        fail(`HTTP ${resp.status}`);
        return;
      }
      const xml = await resp.text();
      const items = parseRssFeed(xml);
      if (items.length === 0 && !/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) {
        fail('not an RSS, Atom or RDF document');
        return;
      }
      tally.ok++;
      onObservation({ id: url, kind, ok: true, ...observeDates(items.map((i) => i.publishedAt ?? null)) });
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
      fail(errorReason(err));
    }
  });

  // Google News items keep their news.google.com/rss/articles/ URL (tier 4
  // in the fixed table, publisherOf names the outlet from the title). The
  // HEAD "resolver" that used to run here never resolved one: Google answers
  // a HEAD with the same URL (plus &hl=), so the log said "100 of 100
  // resolved" while every candidate kept an aggregator link, and with the
  // per-tracker searches on `when:1d` it cost ~450 HEAD requests a run.
  // The outlet's own page is looked up in its sitemap, only for the items an
  // event is written from (scripts/lib/find-original.ts).
  return results;
}

/**
 * GDELT candidates from its 15-minute GKG files: the English stream (2 h)
 * and the translated one (1 h), newest files first, inside one time budget.
 * Rows are routed with the light scan's keyword scorer (keyword-match.ts) and
 * only the best MAX_GDELT_CANDIDATES go on (pickGkgCandidates). One health
 * observation per stream. Never throws: a dead stream is a failed tally line.
 */
async function pollGdelt(
  since: Date,
  tally: SourceTally,
  onObservation: (o: SourceObservation) => void,
): Promise<Candidate[]> {
  const started = Date.now();
  const rows: GkgRow[] = [];
  const streams = [
    { id: 'gdelt:gkg', url: GDELT_LASTUPDATE_URL, max: GDELT_MAX_FILES.english, from: since },
    // Translated files come out ~1 h late: look further back (gdelt-gkg.ts).
    { id: 'gdelt:gkg-translation', url: GDELT_LASTUPDATE_TRANSLATION_URL, max: GDELT_MAX_FILES.translation, from: new Date(since.getTime() - TRANSLATION_LAG_MS) },
  ];
  for (const st of streams) {
    tally.attempted++;
    const budgetMs = GDELT_PHASE_BUDGET_MS - (Date.now() - started);
    if (budgetMs <= 0) { tally.skipped++; tally.attempted--; continue; }
    try {
      const r = await fetchGkgStream({ lastUpdateUrl: st.url, since: st.from, maxFiles: st.max, budgetMs });
      for (const f of r.failed) console.warn(`[hourly-scan] GDELT file skipped: ${f.url} — ${f.reason}`);
      if (r.files.ok === 0) throw new Error(`0 of ${r.files.attempted} GKG files read`);
      tally.ok++;
      rows.push(...r.rows.filter((x) => Date.parse(x.timestamp) >= st.from.getTime()));
      onObservation({ id: st.id, kind: 'gdelt', ok: true, ...observeDates(r.rows.map((x) => x.timestamp)) });
      console.log(`[hourly-scan] GDELT ${st.id}: ${r.files.ok}/${r.files.attempted} file(s), ${r.rows.length} titled row(s)`);
    } catch (err) {
      const reason = errorReason(err);
      tally.failed.push({ url: st.id, reason });
      onObservation(failedObservation(st.id, 'gdelt', reason));
    }
  }
  if (rows.length === 0) return [];

  const indices = activeTrackerIndices();
  const known = (url: string) => ['official', 'major-outlet', 'institutional'].includes(classifySource({ url }).kind);
  const picked = pickGkgCandidates(
    rows,
    (row) => {
      const route = routeCandidate(
        { title: row.title, url: row.url, source: row.domain, timestamp: row.timestamp, matchedTracker: null, feedOrigin: 'gdelt' },
        indices,
      );
      return { tracker: route.tracker || null, score: route.detail.score, known: known(row.url) };
    },
  );
  tally.items += picked.length;
  console.log(`[hourly-scan] GDELT: ${rows.length} row(s) -> ${picked.length} routed to a tracker (score >= 0.5, deduped, capped)`);
  return picked.map(({ row, tracker }) =>
    normalizeCandidate({ title: row.title, url: row.url, source: row.domain, timestamp: row.timestamp }, tracker, 'gdelt'));
}

/** A JSON array with one candidate per line (see the triage file's writer). */
export function candidatesFileText(candidates: readonly Candidate[]): string {
  return candidates.length ? `[\n${candidates.map((c) => JSON.stringify(c.wide ? { ...c, wide: { outlets: c.wide.outlets, headlines: c.wide.headlines } } : c)).join(',\n')}\n]\n` : '[]\n';
}

/** The light scan's keyword indices over the active trackers (keyword-match.ts). */
function activeTrackerIndices(): Map<string, KeywordIndex> {
  const trackers = loadAllTrackers().filter((t) => t.status === 'active' && !t.catchAll);
  return buildKeywordIndices(trackers.map((t) => ({
    slug: t.slug,
    keywords: [...(Array.isArray(t.tags) ? t.tags : []), ...(t.name ? [t.name] : [])],
    searchContext: t.ai?.searchContext,
    historical: t.temporal === 'historical',
    frozen: !!t.frozen,
  })));
}

/**
 * Scores the heavy scan's own polled items with the light scan's router and
 * keeps those at OWN_CANDIDATE_MIN_SCORE or above, best first.
 *
 * With the source registry of 2026-12-20 (#706) one 3 h window polls ~1,000
 * items, against a triage cap of 80. They used to be matched by bare keyword
 * overlap (matchTrackerByKeywords), with no score: the cap then took them
 * round-robin by recency and most never reached the triage, while a run
 * marked only the triaged batch seen. The score is the light scan's own, so a
 * headline is judged the same way whichever scan saw it; the bar is higher
 * than the light scan's queueing bar because this is the second net. The router's tracker replaces the feed's own
 * guess when it has one (a Google News search for one tracker returns
 * headlines about others too). GDELT rows were already routed and keep their
 * pick (score >= 0.5).
 */
export function scoreOwnCandidates(
  candidates: readonly Candidate[],
  route: (c: Candidate) => { tracker: string | null; score: number },
  threshold: number = OWN_CANDIDATE_MIN_SCORE,
): { kept: Candidate[]; dropped: number } {
  const kept: Candidate[] = [];
  let dropped = 0;
  for (const c of candidates) {
    if (c.feedOrigin === 'gdelt') {
      kept.push({ ...c, relevance: c.relevance ?? 0.5 });
      continue;
    }
    const r = route(c);
    if (r.score < threshold) {
      dropped++;
      continue;
    }
    kept.push({ ...c, matchedTracker: r.tracker ?? c.matchedTracker, relevance: r.score });
  }
  kept.sort((a, b) => (b.relevance ?? 0) - (a.relevance ?? 0));
  return { kept, dropped };
}

/**
 * Fold this run's observations into heavy-source-health.json (state/hourly-scan;
 * this scan is its only writer). The light scan reads it and alerts the ops
 * chat when a source has been silent for SILENT_DAYS. Never throws.
 */
function recordHeavySourceHealth(observations: SourceObservation[], now: Date, path?: string): void {
  try {
    const file = applyObservations(loadHealthFile('heavy', path, now), observations, now);
    saveHealthFile(file, path);
    for (const line of summarizeHealth(file, now)) console.log(`[hourly-scan] source health: ${line}`);
  } catch (err) {
    console.warn('[hourly-scan] source health not recorded:', (err as Error).message);
  }
}

// --- Main orchestrator ---

/**
 * Main scan function: polls RSS feeds and GDELT for items published since
 * `scanWindowStart`, and returns the ones not already seen. It does not mark
 * anything seen; `runHeavyScan` does that for the candidates it hands to
 * triage.
 */
export async function scan(
  opts: { state?: HeavyScanState; now?: Date; onObservation?: (o: SourceObservation) => void } = {},
): Promise<{ candidates: Candidate[]; state: HeavyScanState; windowStart: Date; sources: SourceReport }> {
  const onObservation = opts.onObservation ?? (() => {});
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
    gdelt: emptyTally(),
  };

  // 1. RSS feeds (per-tracker rssFeeds arrays)
  const rssFeedList: { slug: string; url: string }[] = [];
  for (const t of trackers) {
    for (const feedUrl of t.rssFeeds) {
      rssFeedList.push({ slug: t.slug, url: feedUrl });
    }
  }

  if (rssFeedList.length > 0) {
    const rssResults = await fetchRssFeeds(rssFeedList, windowStart, sources.rssTracker, onObservation);
    for (const { item, slug } of rssResults) {
      if (!item.title || !item.url) continue;
      const c = normalizeCandidate(item, slug, 'rss', { ...(item.summary ? { summary: item.summary } : {}), ...(item.outletUrl ? { outletUrl: item.outletUrl } : {}) });
      candidates.push(c);
    }
  }

  // 1b. General RSS feeds (broad coverage — matched by keywords)
  const generalFeedList = buildFeedList().map((url) => ({ slug: '__general__', url }));
  if (generalFeedList.length > 0) {
    const generalResults = await fetchRssFeeds(generalFeedList, windowStart, sources.rssGeneral, onObservation);
    for (const { item } of generalResults) {
      if (!item.title || !item.url) continue;
      const matched = matchTrackerByKeywords(item.title, trackerKeywordMap);
      candidates.push(normalizeCandidate(item, matched, 'rss', { ...(item.summary ? { summary: item.summary } : {}), ...(item.outletUrl ? { outletUrl: item.outletUrl } : {}) }));
    }
  }

  // 2. GDELT through its 15-minute GKG files (scripts/lib/gdelt-gkg.ts).
  for (const c of await pollGdelt(windowStart, sources.gdelt, onObservation)) candidates.push(c);

  for (const line of describeSources(sources)) console.log(`[hourly-scan] ${line}`);
  for (const t of [sources.rssTracker, sources.rssGeneral]) {
    for (const f of t.failed) console.warn(`[hourly-scan] RSS failed: ${f.url} — ${f.reason}`);
  }
  const gdeltReasons = new Map<string, number>();
  for (const f of sources.gdelt.failed) {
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
  const indices = activeTrackerIndices();
  const { kept, dropped } = scoreOwnCandidates(dedupedFresh, (c) => {
    const r = routeCandidate({ ...c, matchedTracker: null }, indices);
    return { tracker: r.tracker || null, score: r.detail.score };
  });
  console.log(
    `[hourly-scan] ${candidates.length} item(s) polled -> ${fresh.length} not seen before -> ` +
      `${dedupedFresh.length} unique URL(s) -> ${kept.length} scored >= ${OWN_CANDIDATE_MIN_SCORE} (${dropped} below, left out)`,
  );

  return { candidates: kept, state, windowStart, sources };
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
    pollRealtime?: (opts?: { onObservation?: (o: SourceObservation) => void }) => Promise<Candidate[]>;
    /** The heavy scan's source-health file (read and written; source-health.ts). */
    sourceHealthPath?: string;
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

  const observations: SourceObservation[] = [];
  const onObservation = (o: SourceObservation) => { observations.push(o); };
  const { candidates: polled, windowStart, sources } = await scan({ state: loaded, now, onObservation });

  // Realtime candidates are deduped against the same heavy `seen` that scan()
  // used, plus the in-flight batch.
  const inFlight = new Set([...seenUrls, ...polled.map((c) => c.url)]);
  const realtime = await (opts.pollRealtime ?? pollRealtimeSources)({ onObservation });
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
  recordHeavySourceHealth(observations, now, opts.sourceHealthPath ?? join(dirname(heavyStatePath), 'heavy-source-health.json'));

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
    // One candidate per line: the triage agent reads this file with the Read
    // tool, which stops at 2,000 lines, and 120 indented candidates with their
    // descriptions came close to that.
    writeFileSync(candidatesPath, candidatesFileText(triage), 'utf8');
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
