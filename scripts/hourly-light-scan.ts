/**
 * hourly-light-scan.ts
 *
 * Fast 15-min scan: polls a curated subset of high-signal feeds + Bluesky +
 * Telegram, scores each candidate against active trackers via deterministic
 * keyword matching. HIGH-score (>= 0.85, with substance gate) → posts to
 * Telegram for instant alerting AND queues to pending-candidates.json so the
 * next heavy scan promotes it to AI triage + tracker data update. MODERATE
 * (>= MODERATE_THRESHOLD) → pending only. LOW → discarded to audit log.
 *
 * Telegram is an alert channel; only the heavy scan writes tracker data. Both
 * paths queue to pending so high-confidence breaking news actually reaches
 * the tracker's events file.
 *
 * No LLM call — by design, this path is keyword-only.
 */
import { pathToFileURL } from 'node:url';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import { dirname } from 'path';
import { XMLParser } from 'fast-xml-parser';
import {
  type Candidate,
  type PendingCandidates,
  type TriageLogEntry,
  type HourlyState,
  type SkipCounts,
  PATHS,
  loadState,
  saveState,
  normalizeCandidate,
  parsePublishedAt,
  checkFreshness,
  withTimeout,
  bump,
  formatSkips,
  SOURCE_FETCH_TIMEOUT_MS,
} from './hourly-types.js';
import { buildKeywordIndices, scoreCandidateDetailed, hasSubstance as hasSubstanceFor, HIGH_THRESHOLD, MODERATE_THRESHOLD } from '../src/lib/keyword-match.js';
import { pollRealtimeSources } from '../src/lib/realtime-sources.js';
import { appendTriageEntries, readTriageLog } from '../src/lib/triage-log.js';
import { buildAlertsFile } from '../src/lib/alerts-file.js';
import { parseGdacsRss, buildGdacsFile, gdacsToCandidates, GDACS_RSS_URL } from './lib/gdacs.js';
import { loadAllTrackers } from './lib/load-trackers-node.js';
import { refreshGazetteerFile } from './lib/gazetteer-node.js';
import { collectRecentEventUrls } from './lib/event-urls-node.js';
import { geoparse } from '../src/lib/gazetteer.js';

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
/** Max light-scan alerts per day, across all trackers. */
const ALERT_DAILY_CAP = 6;
/** Word overlap above which two headlines are treated as the same story. */
const TOPIC_MATCH_RATIO = 0.6;
/**
 * Shared significant words above which two headlines are the same story
 * regardless of ratio.
 *
 * The ratio alone was too strict in practice. Measured against 242 real
 * headlines from a single day, the same story covered by three outlets scored
 * 0.38-0.40 -- just under the 0.6 bar -- so each outlet alerted separately:
 *
 *   "United Arab Emirates suspends trade with Iran after ..."   } shared:
 *   "UAE says it is suspending trade with Iran after missile"   } iran,
 *   "UAE cuts off trade with Iran after missiles land in water" } missile, trade
 *
 * Outlets write the same event at different lengths and with different framing,
 * which inflates the denominator; what actually identifies a story is the
 * entities it names. Three shared significant words is a strong signal, and
 * over-merging is the cheap direction to err in: the cost is one missed alert
 * in a 12h window, while the heavy scan still ingests every candidate into
 * tracker data. Under-merging spams a public channel with outside subscribers.
 */
const TOPIC_MIN_SHARED = 3;

const TOPIC_STOPWORDS = new Set([
  'the','and','for','with','from','that','this','after','over','into','says',
  'said','amid','new','breaking','update','live','report','reports','reported',
  'has','have','been','will','its','his','her','their','they','are','was','were',
  'more','than','who','what','when','where','why','how','about','out','off',
  // Weak verbs and qualifiers that survive the 3-char filter and pad the
  // denominator without saying anything about which story this is.
  'again','could','would','should','may','might','still','back','told','say',
  'make','made','take','took','get','got','via',
]);

/**
 * Outlet names, which arrive inside feed titles ("... - The Washington Post")
 * and are pure noise for topic identity: they are precisely the part that
 * differs when two outlets cover one story.
 */
const TOPIC_OUTLETS = new Set([
  'reuters','reut','jazeera','aljazeera','wsj','bbc','cnn','nyt','nytimes',
  'wapo','guardian','bloomberg','axios','cnbc','npr','afp','apnews','politico',
  'telegraph','independent','newsweek','forbes','thehill','hill',
]);

/**
 * Significant words of a headline, lowercased, singularised and sorted — the
 * topic key.
 *
 * The trailing-s trim is crude but it is what makes wire copy match: "Houthis
 * claim missile attack" and "Houthi rebels struck with missiles" otherwise
 * share only three words and slip past as separate stories.
 */
export function topicKeyOf(title: string): string {
  const words = (title.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])
    .filter((w) => !TOPIC_STOPWORDS.has(w) && !TOPIC_OUTLETS.has(w))
    // Drop mixed letter+digit tokens: these are tracking-slug fragments from
    // feed URLs ("4x9tv5m"), never topic words. Pure digits are kept -- years
    // and casualty counts do identify a story (subject to the tokeniser's
    // 3-char minimum, so "150" survives and "12" does not).
    .filter((w) => !(/\d/.test(w) && /[a-z]/.test(w)))
    .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
  return [...new Set(words)].sort().join(' ');
}

/** True when two topic keys share enough significant words to be one story. */
export function sameTopic(a: string, b: string): boolean {
  const A = new Set(a.split(' ').filter(Boolean));
  const B = new Set(b.split(' ').filter(Boolean));
  if (A.size === 0 || B.size === 0) return false;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  // Ratio against the shorter headline: a wire snippet and a longer writeup of
  // the same event should still match. The absolute floor catches the case the
  // ratio misses -- two long, differently-framed writeups naming the same
  // entities. See TOPIC_MIN_SHARED.
  if (shared >= TOPIC_MIN_SHARED) return true;
  return shared / Math.min(A.size, B.size) >= TOPIC_MATCH_RATIO;
}

export interface LightFeed { url: string; tier: 1 | 2 | 3; source: string }

/** Curated high-signal RSS feeds for the light scan only. The heavy scan
 *  uses the wider list.
 *
 *  Reuters is not here: feeds.reuters.com has served no RSS since 2020 and
 *  failed 97 of 97 runs in the 2026-12 audit. Reuters still reaches the scan
 *  through its Bluesky account (realtime-sources.ts). */
const LIGHT_RSS_FEEDS: LightFeed[] = [
  { url: 'https://feeds.bbci.co.uk/news/world/rss.xml',                tier: 2, source: 'bbc' },
  { url: 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en',      tier: 2, source: 'google-news-en' },
  { url: 'https://news.google.com/rss?hl=es-419&gl=MX&ceid=MX:es-419', tier: 2, source: 'google-news-mx' },
];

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
): Candidate[] {
  const parser = new XMLParser({ ignoreAttributes: false });
  const doc = parser.parse(xml);
  const rawItems: unknown = doc?.rss?.channel?.item ?? doc?.feed?.entry ?? [];
  // A feed with a single item parses to an object, not an array.
  const items: any[] = Array.isArray(rawItems) ? rawItems : rawItems ? [rawItems] : [];
  const out: Candidate[] = [];
  for (const item of items.slice(0, ITEMS_PER_FEED)) {
    const title = item.title?.['#text'] ?? item.title ?? '';
    const link = item.link?.['#text'] ?? item.link?.['@_href'] ?? item.link ?? item.guid?.['#text'] ?? item.guid ?? '';
    if (!title || !link || typeof link !== 'string') continue;
    const ts = parsePublishedAt(item.pubDate ?? item.published ?? item.updated ?? item['dc:date']);
    const stale = checkFreshness(ts, now);
    if (stale || !ts) { bump(skipped, stale ?? 'undated'); continue; }
    out.push(normalizeCandidate(
      { title: String(title), url: link, source: feed.source, timestamp: ts },
      null,
      'rss',
      { sourceTier: feed.tier },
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
      const cands = parseLightFeedItems(xml, f, now, skipped);
      console.log(`[light-scan] rss ${f.source}: ${cands.length} fresh, skipped ${formatSkips(skipped)}`);
      return cands;
    } catch (err) {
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

function loadPending(path: string): PendingCandidates {
  if (!existsSync(path)) return { version: 1, entries: [] };
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as PendingCandidates;
    if (raw.version !== 1 || !Array.isArray(raw.entries)) return { version: 1, entries: [] };
    return raw;
  } catch { return { version: 1, entries: [] }; }
}

function savePending(p: PendingCandidates, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(p, null, 2), 'utf8');
}

/** Outcome of one public Telegram send.
 *  - `sent`: HTTP 2xx with a numeric `result.message_id`.
 *  - `rejected`: Telegram did not publish (HTTP 4xx, missing credentials, or a
 *    DNS / connection-refused error that never reached Telegram). Safe to retry.
 *  - `unknown`: it may have published (timeout, reset, HTTP 5xx, 2xx with no
 *    id). Never retried: a lost alert is better than a duplicate public post
 *    (owner question 7 default). */
export type SendOutcome = 'sent' | 'rejected' | 'unknown';

const NEVER_REACHED = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED']);
const TELEGRAM_TIMEOUT_MS = 15_000;

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
type Env = Record<string, string | undefined>;

/** Post one public alert and record it in `state.alerted`, writing state.json
 *  at once. A `sent` post is recorded so a crash later in the scan (or a
 *  re-run) never re-sends it. An `unknown` post is recorded too, flagged
 *  `uncertain`, so it counts toward the cooldown and daily cap and is never
 *  re-sent; `onUncertain` raises the private ops notice. Only `rejected`
 *  leaves state untouched for the caller to queue a retry. */
export async function alertAndRecord(
  state: HourlyState,
  cand: { title: string; url: string; score: number; tracker: string; topicKey: string },
  deps: {
    post: (title: string, url: string, score: number, tracker: string) => Promise<SendOutcome>;
    save: (s: HourlyState) => void;
    onUncertain?: (cand: { title: string; url: string; tracker: string }) => unknown;
    now?: () => Date;
  },
): Promise<SendOutcome> {
  const outcome = await deps.post(cand.title, cand.url, cand.score, cand.tracker);
  if (outcome === 'rejected') return outcome;
  (state.alerted ??= []).push({
    tracker: cand.tracker,
    topicKey: cand.topicKey,
    ts: (deps.now ?? (() => new Date()))().toISOString(),
    ...(outcome === 'unknown' ? { uncertain: true } : {}),
  });
  deps.save(state);
  if (outcome === 'unknown') await deps.onUncertain?.(cand);
  return outcome;
}

/** Post a breaking alert to the public Telegram channel and classify the
 *  outcome (see SendOutcome). Only `rejected` may be retried by a later scan. */
export async function postTelegram(
  title: string, url: string, score: number, trackerSlug: string,
  opts: { fetchImpl?: FetchLike; env?: Env; timeoutMs?: number } = {},
): Promise<SendOutcome> {
  const env = opts.env ?? process.env;
  const doFetch = opts.fetchImpl ?? (fetch as FetchLike);
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.warn('[light-scan] TELEGRAM_BOT_TOKEN/CHAT_ID missing; skipping post');
    return 'rejected';
  }
  // Use plain text instead of Markdown to avoid escaping headache — headlines
  // routinely contain `_`, `*`, `[`, `]`, `(`, `)` which Telegram's Markdown
  // parser treats as formatting. Plain text + URL preview gives the same UX
  // without the breakage risk.
  const text = `⚡ Breaking (${trackerSlug}, score ${score.toFixed(2)})\n${title}\n${url}`;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? TELEGRAM_TIMEOUT_MS);
  try {
    const res = await doFetch(`${env.TELEGRAM_API_BASE || 'https://api.telegram.org'}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: false }),
      signal: ac.signal,
    });
    if (res.ok) {
      let id: unknown;
      try { id = ((await res.json()) as { result?: { message_id?: unknown } })?.result?.message_id; } catch { /* unreadable body */ }
      if (typeof id === 'number') return 'sent';
      console.warn(`[light-scan] telegram HTTP ${res.status} without message_id — outcome unknown, not retrying`);
      return 'unknown';
    }
    const body = await res.text().catch(() => '');
    if (res.status >= 400 && res.status < 500) {
      console.warn(`[light-scan] telegram rejected the post (HTTP ${res.status}):`, body);
      return 'rejected';
    }
    console.warn(`[light-scan] telegram HTTP ${res.status} — outcome unknown, not retrying:`, body);
    return 'unknown';
  } catch (err) {
    const code = (err as { cause?: { code?: string } }).cause?.code;
    if (code && NEVER_REACHED.has(code)) {
      console.warn(`[light-scan] telegram unreachable (${code}); will retry next scan`);
      return 'rejected';
    }
    console.warn('[light-scan] telegram post outcome unknown, not retrying:', (err as Error).message);
    return 'unknown';
  } finally {
    clearTimeout(timer);
  }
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
  if (chat === env.TELEGRAM_CHANNEL_ID || chat === env.TELEGRAM_CHAT_ID) {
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

/**
 * GDACS phase (plan E5.H2): one fetch, 10 s budget, writes the layer file
 * for the globe/map and returns Orange/Red alerts as geo-tagged
 * candidates. On failure the previous gdacs.json is left untouched and
 * the failure is logged, never swallowed.
 */
async function pollGdacs(): Promise<Candidate[]> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 10_000);
  try {
    const res = await fetch(GDACS_RSS_URL, { headers: { 'User-Agent': 'WatchboardLightScan/1.0' }, signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const alerts = parseGdacsRss(await res.text());
    const file = buildGdacsFile(alerts);
    writeFileSync(PATHS.gdacs, JSON.stringify(file, null, 2), 'utf8');
    console.log(`[light-scan] gdacs: ${alerts.length} items, ${file.alerts.length} orange/red in window`);
    return gdacsToCandidates(alerts);
  } catch (err) {
    console.warn('[light-scan] gdacs fetch failed, keeping previous gdacs.json:', (err as Error).message);
    return [];
  } finally {
    clearTimeout(t);
  }
}

async function main() {
  const state = loadState();
  const seenUrls = new Set(state.seen.map((s) => s.url));

  // Retry Telegram alerts that Telegram rejected on a previous scan (the
  // candidate was already queued to pending — only the alert was lost). Only
  // `rejected` sends are ever queued here; an `unknown` one may have
  // published, so it is recorded and never re-sent.
  if (state.telegramFailed?.length) {
    const pending = [...state.telegramFailed];
    const stillFailed: typeof state.telegramFailed = [];
    for (let i = 0; i < pending.length; i++) {
      const f = pending[i];
      const outcome = await alertAndRecord(
        state,
        { title: f.title, url: f.url, score: f.score, tracker: f.tracker, topicKey: topicKeyOf(f.title) },
        {
          post: postTelegram,
          // Drop the entry before saving, so a crash later in this scan never
          // re-sends a retried alert that went (or may have gone) public.
          save: (s) => { s.telegramFailed = [...stillFailed, ...pending.slice(i + 1)]; saveState(s); },
          onUncertain: notifyUncertain,
        },
      );
      if (outcome === 'sent') console.log(`[light-scan] retried telegram alert OK: ${f.url}`);
      else if (outcome === 'rejected') stillFailed.push(f);
    }
    state.telegramFailed = stillFailed;
  }

  const trackers = loadAllTrackers().filter((t) => t.status === 'active');
  if (trackers.length === 0) { console.log('[light-scan] no active trackers'); return; }

  // Build keyword indices corpus-aware so common tokens (e.g. "history",
  // "war", "2025", "tracker") that appear across many trackers are stripped
  // — they generate false positives on unrelated headlines.
  const inputs = trackers.map((t) => ({
    tracker: t,
    config: {
      slug: t.slug,
      keywords: [
        ...(Array.isArray(t.tags) ? t.tags : []),
        ...(t.name ? [t.name] : []),
      ],
      searchContext: t.ai?.searchContext,
    },
  }));
  const indexMap = buildKeywordIndices(inputs.map((i) => i.config));
  const indexes = inputs.map((i) => ({ tracker: i.tracker, index: indexMap.get(i.tracker.slug)! }));
  // Gazetteer from our own map points (plan E6.H1): rebuilt every scan, it
  // is cheap and tracks whatever the nightly update added.
  const gazetteer = refreshGazetteerFile();
  console.log(`[light-scan] gazetteer: ${gazetteer.entries.length} place names`);

  const [rss, realtime, gdacs] = await Promise.all([pollLightFeeds(), pollRealtimeSources(), pollGdacs()]);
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

  // Prune stale pending entries (older than 7 days) to keep queue bounded.
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const beforePrune = pending.entries.length;
  pending.entries = pending.entries.filter((e) => e.recordedAt >= sevenDaysAgo);
  if (pending.entries.length < beforePrune)
    console.log(`[light-scan] pruned ${beforePrune - pending.entries.length} stale pending entries (>7 days)`);

  // Build a Set of URLs already in the queue to prevent duplicate entries.
  const pendingUrls = new Set(pending.entries.map((e) => e.candidate.url));

  const logEntries: TriageLogEntry[] = [];
  let posted = 0, deferred = 0, discarded = 0, queued = 0;

  for (const cand of fresh) {
    let bestScore = 0;
    let bestSlug = '';
    let bestDetail = { specificHits: 0, commonHits: 0, phraseHits: 0 };
    for (const { tracker, index } of indexes) {
      const d = scoreCandidateDetailed(cand, index, indexMap);
      if (d.score > bestScore) {
        bestScore = d.score;
        bestSlug = tracker.slug;
        bestDetail = d;
      }
    }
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
    const hasSubstance = hasSubstanceFor(bestDetail);

    if (bestScore >= HIGH_THRESHOLD && bestSlug && hasSubstance) {
      cand.matchedTracker = bestSlug;

      // Suppress a repeat of a story already announced, and stop a busy day
      // from flooding the channel. Queuing for the heavy scan still happens
      // below either way — this only governs what gets *posted*.
      state.alerted = state.alerted ?? [];
      const key = topicKeyOf(cand.title);
      const cooldownFrom = new Date(Date.now() - TOPIC_COOLDOWN_HOURS * 3600_000).toISOString();
      const dupe = state.alerted.find(
        (a) => a.ts > cooldownFrom && a.tracker === bestSlug && sameTopic(a.topicKey, key),
      );
      const today = new Date().toISOString().slice(0, 10);
      const sentToday = state.alerted.filter((a) => a.ts.slice(0, 10) === today).length;

      let outcome: SendOutcome | null = null;
      if (dupe) {
        console.log(`[light-scan] skip alert (same story as earlier post): ${cand.title.slice(0, 70)}`);
      } else if (sentToday >= ALERT_DAILY_CAP) {
        console.log(`[light-scan] daily alert cap reached (${ALERT_DAILY_CAP}) — queued only`);
      } else {
        outcome = await alertAndRecord(
          state,
          { title: cand.title, url: cand.url, score: bestScore, tracker: bestSlug, topicKey: key },
          {
            post: postTelegram,
            // state.seen already holds this scan's earlier candidates; write
            // the queue with it so a later crash cannot leave them "seen"
            // on disk but missing from pending-candidates.json.
            save: (s) => { saveState(s); savePending(pending, PATHS.pendingCandidates); },
            onUncertain: notifyUncertain,
          },
        );
      }

      if (outcome === 'rejected') {
        // Telegram did not publish: record so the next scan retries the alert
        // (URL is already in state.seen, so without this it would be lost).
        // An `unknown` outcome is never queued here: it may be public.
        state.telegramFailed = state.telegramFailed ?? [];
        state.telegramFailed.push({
          url: cand.url, title: cand.title, tracker: bestSlug,
          score: bestScore, ts: new Date().toISOString(),
        });
      }
      // Also queue for the next heavy scan: Telegram is just an alert channel,
      // it doesn't write to tracker data. Without this, high-confidence breaking
      // news posts to Telegram but the tracker's events file is never updated
      // (e.g. CJNG El Jardinero detention 2026-04-27 — detected 2× at 0.87,
      // posted to Telegram, but mencho-cjng/data/events/* unchanged).
      if (!pendingUrls.has(cand.url)) {
        pending.entries.push({ candidate: cand, score: bestScore, recordedAt: new Date().toISOString() });
        pendingUrls.add(cand.url);
        queued++;
      }
      posted++;
      logEntries.push({
        timestamp: new Date().toISOString(), candidate: cand,
        decision: 'update', reason: `light-scan posted directly + queued for heavy scan (score ${bestScore.toFixed(2)})`,
        confidence: bestScore, model: null, scanType: 'light',
      });
    } else if (bestScore >= MODERATE_THRESHOLD && hasSubstance) {
      cand.matchedTracker = bestSlug;
      if (!pendingUrls.has(cand.url)) {
        pending.entries.push({ candidate: cand, score: bestScore, recordedAt: new Date().toISOString() });
        pendingUrls.add(cand.url);
        queued++;
      }
      deferred++;
      logEntries.push({
        timestamp: new Date().toISOString(), candidate: cand,
        decision: 'defer', reason: `deferred to next heavy scan (score ${bestScore.toFixed(2)})`,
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
  const alertsFile = buildAlertsFile(readTriageLog(PATHS.triageLog).entries, new Date(), resolvedUrls);
  writeFileSync(PATHS.alerts, JSON.stringify(alertsFile, null, 2), 'utf8');
  console.log(`[light-scan] alerts.json: ${alertsFile.entries.length} entries (${Buffer.byteLength(JSON.stringify(alertsFile))} bytes)`);
  state.lastScan = new Date().toISOString();
  saveState(state);

  console.log(`[light-scan] done: posted=${posted} deferred=${deferred} discarded=${discarded} queued=${queued}`);
}

// Only run when invoked directly (`npx tsx scripts/hourly-light-scan.ts`).
// This module is imported by tests/hourly-topic-dedup.test.ts for topicKeyOf
// and sameTopic; without this guard, importing it starts a real scan -- feed
// polling and the Telegram post path -- from inside the test suite.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error('[light-scan] fatal:', err); process.exit(1); });
}
