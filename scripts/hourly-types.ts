import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

// --- Types ---

export interface SeenEntry {
  url: string;
  tracker: string;
  eventId: string;
  ts: string;
}

/** A high-confidence candidate whose Telegram alert Telegram rejected (4xx,
 *  or never reached). The next light scan retries the alert (the candidate is still queued to
 *  pending for the heavy scan regardless). */
export interface TelegramFailedEntry {
  url: string;
  title: string;
  tracker: string;
  score: number;
  ts: string;
  /** 'es' when the alert was for the Spanish channel (TELEGRAM_CHANNEL_ID_ES). */
  lang?: 'es';
}

export interface HourlyState {
  lastScan: string;
  seen: SeenEntry[];
  telegramFailed?: TelegramFailedEntry[];
  /**
   * Telegram alerts already sent, for topic-level deduplication.
   *
   * `seen` dedups by URL, which does not stop the channel repeating itself:
   * when Reuters, AP and the BBC all cover one story that is three URLs, three
   * passes of the substance gate, and three near-identical posts. This records
   * what a post was *about* so the next one can be suppressed.
   */
  alerted?: AlertedEntry[];
  /** Set after the first light scan that saw GDACS alerts; that run seeds `seen` without alerting. */
  gdacsSeeded?: boolean;
}

export interface AlertedEntry {
  /** Tracker the alert was filed under. */
  tracker: string;
  /** Normalised significant words from the headline — the topic fingerprint. */
  topicKey: string;
  ts: string;
  /** The send timed out or got a 5xx: it may have published. Recorded so it
   *  counts toward cooldown and the daily cap, and is never re-sent. */
  uncertain?: boolean;
  /** 'es': sent to the Spanish channels. Cap and cooldown count per language
   *  channel; an entry without it is the English channel's. */
  lang?: 'es';
  /** Deaths the headline gave, from REPEATED_TOLL_MIN: the same toll days later is the same story (alertLimits). */
  deaths?: number;
  /** 'held': it went to Bluesky only, below the Telegram bar (telegramAlertHold). */
  telegram?: 'held';
  /** The alerted article's URL. telegram-notify.yml matches a tracker update
   *  to its alert by this URL among the event's sources (read-only: the light
   *  scan stays the only writer of state.json). */
  url?: string;
  /** Telegram `message_id` of the alert in its language's channel (`lang`),
   *  so the tracker update for the same story is sent as a reply to it.
   *  Absent for an `uncertain` send (Telegram returned no id). */
  telegramMessageId?: number;
}

export interface ManifestUpdate {
  tracker: string;
  action: 'update' | 'new_tracker';
  eventIds: string[];
  sections: string[];
  tweetId: string | null;
  timestamp: string;
  seeded?: boolean;
}

export interface HourlyManifest {
  date: string;
  updates: ManifestUpdate[];
}

export interface Candidate {
  title: string;
  url: string;
  source: string;
  timestamp: string;
  matchedTracker: string | null;
  feedOrigin: 'rss' | 'gdelt' | 'bluesky' | 'telegram' | 'gdacs';
  /** Coordinates when the source supplied them (GDACS georss) or geoparsing resolved them (E6). */
  geo?: { lat: number; lon: number; place?: string; method: 'georss' | 'gazetteer' };
  /** Source-tier hint propagated from the feed registry; 1 = official, 2 = major outlet, 3 = institutional. */
  sourceTier?: 1 | 2 | 3;
  /**
   * Set on a headline queued for being a big story no topic matched
   * (scripts/lib/wide-stories.ts): how many outlets tell it, other headlines
   * of it, and the URLs read together, so that none of them is queued again.
   */
  wide?: { outlets: number; headlines: string[]; urls: string[] };
  /** ISO 639-1 language code from the source feed (informational; matching is language-agnostic). */
  language?: 'en' | 'es' | 'fr' | 'pt' | 'ar' | 'zh' | 'ja' | 'hi';
  /**
   * Other active trackers the light scan queued this candidate for, besides
   * `matchedTracker`: they follow an entity the headline names (ontology
   * ON-11, scripts/lib/entity-anchors.ts). Absent when there are none.
   */
  alsoTrackers?: string[];
  /** The headline of the article a post links, from its card (Bluesky). */
  articleTitle?: string;
  /**
   * The feed item's own description (RSS `description`, Atom `summary`),
   * tags stripped, at most FEED_SUMMARY_MAX characters. The act job hands it
   * to the agent as source text (scripts/lib/source-text.ts). Kept on the
   * pending queue and the candidates file, not in the triage log.
   */
  summary?: string;
  /** The outlet's own site, as Google News gives it (`<source url>`): where its article is looked up (scripts/lib/find-original.ts). */
  outletUrl?: string;
  /**
   * The heavy scan's relevance score for one of its own polled items: the
   * light scan's router (keyword-match.ts routeCandidate) run on the title.
   * Absent on queue entries, which carry the light scan's `score`.
   */
  relevance?: number;
}

/** Longest feed description kept on a candidate. */
export const FEED_SUMMARY_MAX = 400;

/** The site a feed item says it comes from (`<source url="https://…">`), as an https origin. */
export function outletUrl(source: unknown): string | undefined {
  const url = source && typeof source === 'object' ? (source as Record<string, unknown>)['@_url'] : undefined;
  try { return typeof url === 'string' ? new URL(url).origin : undefined; } catch { return undefined; }
}

/** A feed item's description as plain text, or undefined. */
export function feedSummary(raw: unknown, title?: string): string | undefined {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)['#text'] : raw;
  if (typeof v !== 'string') return undefined;
  const text = v
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
  // Google News descriptions repeat the headline and the outlet: no text of their own.
  const letters = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  if (!text || text.length < 30 || (title && letters(text).startsWith(letters(title).slice(0, 30)))) return undefined;
  return text.length > FEED_SUMMARY_MAX ? `${text.slice(0, FEED_SUMMARY_MAX - 1)}…` : text;
}

export interface TriageResult {
  index: number;
  action: 'update' | 'new_tracker' | 'discard';
  tracker: string | null;
  confidence: number;
  summary: string;
  reason: string;
  suggestedSlug?: string;
  suggestedDomain?: string;
  suggestedRegion?: string;
  suggestedName?: string;
}

export interface ActionPlan {
  updates: ActionPlanUpdate[];
  newTrackers: ActionPlanNewTracker[];
  scannedAt: string;
  candidateCount: number;
  discardedCount: number;
}

export interface ActionPlanUpdate {
  tracker: string;
  events: { summary: string; sources: string[]; timestamp: string }[];
}

export interface ActionPlanNewTracker {
  suggestedSlug: string;
  suggestedDomain: string;
  suggestedRegion: string;
  suggestedName: string;
  triggerEvent: { summary: string; sources: string[]; timestamp: string };
}

/** A candidate the light scan saw with moderate confidence. The next heavy
 *  scan reads this file, merges with its own poll, and runs full triage. */
export interface PendingCandidate {
  candidate: Candidate;
  /** Multi-signal score from the light scan: keyword + liveness + tier. 0-1. */
  score: number;
  /** When the light scan recorded it. */
  recordedAt: string;
}

export interface PendingCandidates {
  version: 1;
  entries: PendingCandidate[];
}

/** One row in the audit log. Append-only; pruned at 14 days. */
export interface TriageLogEntry {
  timestamp: string;
  candidate: Candidate;
  decision: 'update' | 'new_tracker' | 'defer' | 'discard';
  reason: string;
  confidence: number;
  model: string | null;       // null for keyword-only decisions
  scanType: 'light' | 'heavy';
  /**
   * When the light scan sent the public alert (Telegram outcome `sent` or
   * `unknown`), on `update` entries only. Absent when nothing went out:
   * withheld, duplicate, over the daily cap, or rejected. The latency ledger
   * reads it as the moment of public alerting.
   */
  alertedAt?: string;
}

export interface TriageLog {
  version: 1;
  lastPruned: string;
  entries: TriageLogEntry[];
  /** Index of available weekly archive files (e.g. "2026-W23" →
   *  triage-log-2026-W23.json). Present on the main log only. */
  weeks?: string[];
}

// --- Paths ---

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PATHS = {
  hourlyDir: join(ROOT, 'public', '_hourly'),
  state: join(ROOT, 'public', '_hourly', 'state.json'),
  manifest: join(ROOT, 'public', '_hourly', 'today-updates.json'),
  archiveDir: join(ROOT, 'public', '_hourly', 'archive'),
  trackersDir: join(ROOT, 'trackers'),
  socialBudget: join(ROOT, 'public', '_social', 'budget.json'),
  socialHistory: join(ROOT, 'public', '_social', 'history.json'),
  /**
   * Light → heavy hand-off queue. Written only by the light scan, read by the
   * heavy scan. It lived in scripts/state/, which is gitignored, so every
   * heavy run started from a clean checkout without it: 0 of 649 URLs the
   * light scan queued in Nov/Dec 2026 ever reached triage (#376, P-03).
   */
  pendingCandidates: join(ROOT, 'public', '_hourly', 'pending-candidates.json'),
  /** The heavy scan's own state (`lastHeavyScan` + its `seen`). Written only by the heavy scan. */
  heavyState:        join(ROOT, 'public', '_hourly', 'heavy-state.json'),
  triageLog:         join(ROOT, 'public', '_hourly', 'triage-log.json'),
  /** Homepage alert feed: actionable light-scan decisions, last 72 h, capped (src/lib/alerts-file.ts). */
  alerts:            join(ROOT, 'public', '_hourly', 'alerts.json'),
  /** GDACS Orange/Red alerts of the last 7 days (scripts/lib/gdacs.ts). */
  gdacs:             join(ROOT, 'public', '_hourly', 'gdacs.json'),
  realtimeState:     join(ROOT, 'public', '_hourly', 'realtime-state.json'),
};

// --- Freshness and timeouts for the scans' sources ---

/**
 * Items published longer ago than this are not breaking news and are dropped
 * before deduplication.
 *
 * Until 2026-12 the light scan stamped every RSS and Telegram item with the
 * time of the scan, and `seen` forgets a URL after PRUNE_HOURS. Anything that
 * stayed on a feed longer than that came back as new: pinned Bluesky posts and
 * the Telegram preview page re-alerted the same February F-16 clip four times,
 * and one old "airstrikes on Venezuela" post was picked up 32 times. With the
 * real publication date and this cut-off an item can only be fresh while it is
 * still inside the `seen` window, so it cannot come back (see the invariant
 * test: PRUNE_HOURS must stay >= MAX_ITEM_AGE_HOURS).
 */
export const MAX_ITEM_AGE_HOURS = 24;

/** Publication dates further than this in the future are bad data, not news. */
const MAX_FUTURE_SKEW_MS = 60 * 60 * 1000;

/** Budget for one source fetch (request and body). A hung feed used up the
 *  job's whole 4-minute timeout on 2026-11-28. */
export const SOURCE_FETCH_TIMEOUT_MS = 15_000;

/** Normalise a feed's publication date to ISO 8601, or null when it is absent
 *  or unparseable. Accepts fast-xml-parser's `{ '#text': ... }` nodes. */
export function parsePublishedAt(raw: unknown): string | null {
  const v = raw && typeof raw === 'object' && '#text' in raw ? (raw as { '#text': unknown })['#text'] : raw;
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const ms = Date.parse(String(v).trim());
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** Why an item was dropped by `checkFreshness`, or null when it is fresh. */
export type StaleReason = 'undated' | 'too-old' | 'future';

/** An item is fresh when it has a publication date no older than
 *  `maxAgeHours` and not implausibly far in the future. An undated item is not
 *  fresh: stamping it with the scan time is exactly what made old items
 *  resurface as new. */
export function checkFreshness(
  publishedAt: string | null | undefined,
  now: Date = new Date(),
  maxAgeHours: number = MAX_ITEM_AGE_HOURS,
): StaleReason | null {
  if (!publishedAt) return 'undated';
  const t = Date.parse(publishedAt);
  if (Number.isNaN(t)) return 'undated';
  if (t > now.getTime() + MAX_FUTURE_SKEW_MS) return 'future';
  if (now.getTime() - t > maxAgeHours * 3600_000) return 'too-old';
  return null;
}

/** Tally of items a source returned but the scan did not keep. */
export type SkipCounts = Partial<Record<StaleReason | 'pinned' | 'repost', number>>;

export function bump(counts: SkipCounts, key: keyof SkipCounts): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

export function formatSkips(counts: SkipCounts): string {
  const parts = Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${k}=${n}`);
  return parts.length ? parts.join(' ') : 'none';
}

/**
 * Run `fn` with a hard deadline. The signal is aborted when the deadline
 * passes, and the returned promise rejects then even if `fn` ignores the
 * signal, so one hung source can never hold the scan. Covers the body read as
 * well as the request when `fn` does both.
 */
export async function withTimeout<T>(
  label: string,
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${ms} ms`);
      ac.abort(err);
      reject(err);
    }, ms);
  });
  try {
    return await Promise.race([fn(ac.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// --- State I/O ---

/** How long a URL stays in `seen`. Must stay >= MAX_ITEM_AGE_HOURS, or an
 *  item could be forgotten while it is still fresh and be picked up again. */
export const PRUNE_HOURS = 48;

export function loadState(path: string = PATHS.state): HourlyState {
  if (!existsSync(path)) {
    return { lastScan: '', seen: [] };
  }
  try {
    const raw: HourlyState = JSON.parse(readFileSync(path, 'utf8'));
    const cutoff = new Date(Date.now() - PRUNE_HOURS * 60 * 60 * 1000).toISOString();
    raw.seen = raw.seen.filter(e => e.ts > cutoff);
    if (raw.telegramFailed) raw.telegramFailed = raw.telegramFailed.filter(e => e.ts > cutoff);
    if (raw.alerted) raw.alerted = raw.alerted.filter(e => e.ts > cutoff);
    return raw;
  } catch {
    return { lastScan: '', seen: [] };
  }
}

export function saveState(state: HourlyState, path: string = PATHS.state): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(state, null, 2), 'utf8');
}

// --- Heavy scan state ---

/**
 * The heavy scan's own state, in its own file (`PATHS.heavyState`).
 *
 * Both scans used to share `state.json` and its `seen` list. The light scan
 * adds every URL it looks at to `seen`, including the ~90% it discards on a
 * keyword score, so the heavy scan treated everything the light scan had
 * merely looked at as already handled and never sent it to AI triage
 * (#376). Separate files give each scan its own `seen` and mean each file has
 * exactly one writer: the heavy scan can no longer erase the light scan's
 * `alerted` / `gdacsSeeded` (P-01), and the two workflows' state commits can
 * no longer conflict on a rebase.
 */
export interface HeavyState {
  /** When the previous heavy run polled; the next window starts from it. */
  lastHeavyScan?: string;
  /** URLs the heavy scan has handed to AI triage (pruned at PRUNE_HOURS). */
  seen: SeenEntry[];
}

/**
 * Load the heavy scan's state. When the file does not exist yet (the first
 * run after it was split from state.json) the previous run's clock is taken
 * from the shared state.json, where #410 kept it as `lastHeavyScan`, along
 * with the URLs that run marked (they carry its exact timestamp).
 */
export function loadHeavyState(
  path: string = PATHS.heavyState,
  legacyStatePath: string = PATHS.state,
  now: Date = new Date(),
): HeavyState {
  const cutoff = new Date(now.getTime() - PRUNE_HOURS * 3600_000).toISOString();
  const prune = (seen: unknown): SeenEntry[] =>
    Array.isArray(seen)
      ? seen.filter((e): e is SeenEntry => !!e?.url && typeof e.ts === 'string' && e.ts > cutoff)
      : [];
  if (existsSync(path)) {
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<HeavyState>;
      return { ...raw, seen: prune(raw.seen) };
    } catch {
      return { seen: [] };
    }
  }
  if (existsSync(legacyStatePath)) {
    try {
      const legacy = JSON.parse(readFileSync(legacyStatePath, 'utf8')) as { lastHeavyScan?: unknown; seen?: unknown };
      if (typeof legacy.lastHeavyScan === 'string' && legacy.lastHeavyScan) {
        const last = legacy.lastHeavyScan;
        return { lastHeavyScan: last, seen: prune(legacy.seen).filter((e) => e.ts === last) };
      }
    } catch {
      /* no usable legacy state: start fresh */
    }
  }
  return { seen: [] };
}

export function saveHeavyState(state: HeavyState, path: string = PATHS.heavyState): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

// --- Pending candidates (light → heavy hand-off) ---

/**
 * How long a queued candidate scored under STRONG_PENDING_SCORE waits for a
 * heavy triage before it is dropped. A candidate at or above it never expires:
 * it leaves the queue only when a heavy triage recorded a decision for it.
 */
export const PENDING_MAX_AGE_HOURS = PRUNE_HOURS;

/**
 * Queue entries scored at least this (the light scan's HIGH_THRESHOLD, which
 * a test keeps equal) wait until a heavy triage decides them, however long
 * that takes. Until 2026-12-20 every entry expired after PENDING_MAX_AGE_HOURS
 * and every URL in the heavy `seen` counted as triaged: 13 of the 84 strong
 * candidates of 13–20 Dec never got a decision (three days of failed heavy
 * runs, then a run that marked 15 seen and triaged none, #680).
 */
export const STRONG_PENDING_SCORE = 0.85;

/** A strong entry waiting longer than this is overdue: the light scan warns, the watchdog alerts. */
export const STRONG_PENDING_ALERT_HOURS = 6;

/** URL key shared by the queue and heavy-triage.json: no fragment, no trailing slash. */
export function urlKey(url: string): string {
  return url.trim().replace(/#.*$/, '').replace(/\/+$/, '');
}

/** public/_hourly/heavy-triage.json: the heavy scan's recorded decisions (src/lib/triage-log.ts). */
export function heavyDecisionsPath(triageLogPath: string = PATHS.triageLog): string {
  return join(dirname(triageLogPath), 'heavy-triage.json');
}

/**
 * The URLs (by urlKey) a heavy triage recorded a decision for: what the
 * Claude triage decided (record-heavy-triage.ts) and what the decision-model
 * prefilter dropped. A missing or unreadable file is an empty set, so nothing
 * leaves the queue on a guess.
 */
export function loadHeavyDecidedUrls(path: string = heavyDecisionsPath()): Set<string> {
  const out = new Set<string>();
  if (!existsSync(path)) return out;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { entries?: unknown } | unknown[];
    const entries = Array.isArray(raw) ? raw : Array.isArray((raw as { entries?: unknown }).entries) ? (raw as { entries: unknown[] }).entries : [];
    for (const e of entries as Array<{ scanType?: string; candidate?: { url?: unknown } }>) {
      const url = e?.candidate?.url;
      if (e?.scanType === 'heavy' && typeof url === 'string' && url) out.add(urlKey(url));
    }
  } catch {
    /* unreadable: no decision is known */
  }
  return out;
}

export function loadPending(path: string = PATHS.pendingCandidates): PendingCandidates {
  if (!existsSync(path)) return { version: 1, entries: [] };
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as PendingCandidates;
    if (raw.version !== 1 || !Array.isArray(raw.entries)) return { version: 1, entries: [] };
    return raw;
  } catch {
    return { version: 1, entries: [] };
  }
}

export function savePending(p: PendingCandidates, path: string = PATHS.pendingCandidates): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(p, null, 2) + '\n', 'utf8');
}

const isStrong = (e: PendingCandidate) => typeof e.score === 'number' && e.score >= STRONG_PENDING_SCORE;

/**
 * Triage order of the queue: highest score first, then the one that waited
 * longest. Pure; returns a new array.
 */
export function orderPending(entries: readonly PendingCandidate[]): PendingCandidate[] {
  return [...entries].sort(
    (a, b) => (b.score ?? 0) - (a.score ?? 0) || (a.recordedAt || '').localeCompare(b.recordedAt || ''),
  );
}

/**
 * Split the queue into what still waits for triage, what a heavy triage has
 * decided (its URL key in `decidedUrls`, from heavy-triage.json), and what
 * expired: an entry under STRONG_PENDING_SCORE older than
 * PENDING_MAX_AGE_HOURS, or a malformed one. A strong entry never expires.
 * `overdue` lists the strong entries still waiting after
 * STRONG_PENDING_ALERT_HOURS (they are also in `waiting`).
 *
 * The heavy `seen` is not a decision: a run marks its batch seen when it
 * polls, before the triage runs, and on 2026-12-19 21:46 a run marked 15
 * queued candidates seen, triaged none, and the next light run dropped them
 * all (round-3 audit N4).
 *
 * Only the light scan rewrites the queue file. The heavy scan consumes it by
 * recording its decisions in heavy-triage.json, and the next light run
 * removes those entries through this function. A heavy run that emptied the
 * file itself would race the light scan's commits of the same file.
 */
export function splitPending(
  entries: PendingCandidate[],
  decidedUrls: ReadonlySet<string>,
  now: Date = new Date(),
): { waiting: PendingCandidate[]; consumed: PendingCandidate[]; expired: PendingCandidate[]; overdue: PendingCandidate[] } {
  const cutoff = new Date(now.getTime() - PENDING_MAX_AGE_HOURS * 3600_000).toISOString();
  const alertCutoff = new Date(now.getTime() - STRONG_PENDING_ALERT_HOURS * 3600_000).toISOString();
  const waiting: PendingCandidate[] = [];
  const consumed: PendingCandidate[] = [];
  const expired: PendingCandidate[] = [];
  const overdue: PendingCandidate[] = [];
  for (const e of entries) {
    if (!e?.candidate?.url || typeof e.recordedAt !== 'string') expired.push(e);
    else if (decidedUrls.has(urlKey(e.candidate.url))) consumed.push(e);
    else if (!isStrong(e) && e.recordedAt < cutoff) expired.push(e);
    else {
      waiting.push(e);
      if (isStrong(e) && e.recordedAt < alertCutoff) overdue.push(e);
    }
  }
  return { waiting, consumed, expired, overdue };
}

// --- Manifest I/O ---

export function todayDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function loadManifest(
  path: string = PATHS.manifest,
  archiveDir: string = PATHS.archiveDir,
): HourlyManifest {
  const today = todayDate();
  if (!existsSync(path)) {
    return { date: today, updates: [] };
  }
  try {
    const raw: HourlyManifest = JSON.parse(readFileSync(path, 'utf8'));
    if (raw.date !== today) {
      // Archive yesterday's manifest
      mkdirSync(archiveDir, { recursive: true });
      renameSync(path, join(archiveDir, `${raw.date}.json`));
      return { date: today, updates: [] };
    }
    return raw;
  } catch {
    return { date: today, updates: [] };
  }
}

export function saveManifest(manifest: HourlyManifest, path: string = PATHS.manifest): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(manifest, null, 2), 'utf8');
}

// --- Candidate Normalization ---

export function normalizeCandidate(
  raw: { title: string; url: string; source: string; timestamp: string },
  matchedTracker: string | null,
  feedOrigin: Candidate['feedOrigin'],
  extra: Pick<Candidate, 'sourceTier' | 'language' | 'summary' | 'articleTitle'> = {},
): Candidate {
  return {
    title: raw.title,
    url: raw.url,
    source: raw.source,
    timestamp: raw.timestamp,
    matchedTracker,
    feedOrigin,
    ...extra,
  };
}
