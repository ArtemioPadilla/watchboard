/**
 * alerts-file.ts — builds public/_hourly/alerts.json, the small file the
 * homepage alerts panel reads.
 *
 * triage-log.json is the full audit trail (4+ MB, every discard included)
 * and is the right thing for /breaking-news-audit/. The homepage needs the
 * opposite: the last few actionable decisions, small enough to poll every
 * five minutes. Pure function so the size and window rules are tested.
 */
import type { TriageLogEntry } from '../../scripts/hourly-types';
import { alertWorthiness } from '../../scripts/lib/alert-worthiness';
import type { BreakingFeed } from './breaking-live';
import { cleanHeadline, tokens } from './coverage/text';
import { severityFromScore, severityRank, type AlertSeverity } from './alert-severity';

export interface AlertEntry {
  /** Stable id: sha-free, derived from timestamp + url so re-runs dedupe. */
  id: string;
  timestamp: string;
  tracker: string | null;
  title: string;
  url: string;
  source: string;
  sourceTier: number | null;
  score: number;
  severity: AlertSeverity;
  decision: 'update' | 'new_tracker';
  feedOrigin: TriageLogEntry['candidate']['feedOrigin'];
  scanType: TriageLogEntry['scanType'];
  /** Filled by E6 geoparsing when a place was resolved. */
  geo?: { lat: number; lon: number; place?: string };
  /** True once a tracker event cites this URL or tells the same fact: the pin yields to the event. */
  resolved?: boolean;
  /** That event's page, when it was found by what it says. */
  eventPath?: string;
  /** Other topics the same news was matched to by another item. */
  also?: string[];
}

export interface AlertsFile {
  version: 1;
  generated: string;
  windowHours: number;
  /** Hours the list really reaches back: less than the window once it is cut at ALERTS_MAX_ENTRIES. */
  coveredHours?: number;
  entries: AlertEntry[];
  /** What the home page and /today/ show (scripts/lib/breaking-feed.ts). */
  breaking?: BreakingFeed;
}

/**
 * Only http(s) URLs may become a clickable link. Feed `<guid>` fallbacks
 * and realtime sources are external input; `rel="noopener"` does nothing
 * against a `javascript:` scheme.
 */
export function safeHref(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

export const ALERTS_MAX_ENTRIES = 60;
export const ALERTS_WINDOW_HOURS = 72;

const ACTIONABLE = new Set<TriageLogEntry['decision']>(['update', 'new_tracker']);

export function alertId(e: Pick<TriageLogEntry, 'timestamp'> & { candidate: { url: string } }): string {
  const t = e.timestamp.replace(/[^0-9]/g, '').slice(0, 14);
  const u = e.candidate.url.replace(/^https?:\/\//, '').replace(/[^a-zA-Z0-9]+/g, '-').slice(0, 60);
  return `${t}-${u}`;
}

/**
 * The label of an alert. "Critical" and "high" are for something that
 * happened: the score alone gave them to parishioners at a cathedral and to
 * a truce that began (24 Dec 2026). The rule is the one that decides what the
 * public channels post, plus an event word in the headline.
 */
export function alertSeverity(title: string, tracker: string | null, score: number, tier: number | null): AlertSeverity {
  const s = severityFromScore(score, tier);
  if (severityRank(s) > severityRank('high')) return s;
  const w = alertWorthiness({ title, tracker: { slug: tracker ?? '' }, sources: 1 });
  return w.worthy && w.signals.eventWords.length > 0 ? s : 'elevated';
}

/** Whether two headlines are one news: six in ten of their words, at least four. */
function sameNews(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const shared = [...a].filter((w) => b.has(w)).length;
  return shared >= 4 && shared / (a.size + b.size - shared) >= 0.6;
}

/** A post's own headline: its first paragraph, without the emoji it opens with. */
function headlineOf(post: string): string {
  const first = post.trim().split(/\n\s*\n/)[0];
  return cleanHeadline(first).replace(/^[^\p{L}\p{N}"'“‘«¿¡(]+/u, '') || post.trim();
}

export function toAlertEntry(e: TriageLogEntry & { geo?: AlertEntry['geo'] }): AlertEntry {
  const c = e.candidate as TriageLogEntry['candidate'] & { geo?: AlertEntry['geo'] };
  return {
    id: alertId(e),
    timestamp: e.timestamp,
    tracker: c.matchedTracker,
    title: headlineOf(c.title),
    url: c.url,
    source: c.source,
    sourceTier: c.sourceTier ?? null,
    score: e.confidence,
    severity: alertSeverity(c.title, c.matchedTracker, e.confidence, c.sourceTier ?? null),
    decision: e.decision as AlertEntry['decision'],
    feedOrigin: c.feedOrigin,
    scanType: e.scanType,
    ...(c.geo ? { geo: c.geo } : e.geo ? { geo: e.geo } : {}),
  };
}

/**
 * Newest first, actionable decisions only, within the window, capped. One row
 * per news: another item telling it (the same URL, or the same words from
 * another account or topic) joins the newest, which takes the worst severity
 * of all of them. `eventOf` finds the event that already tells it.
 */
export function buildAlertsFile(
  entries: TriageLogEntry[],
  now: Date = new Date(),
  resolvedUrls: ReadonlySet<string> = new Set(),
  eventOf: (e: TriageLogEntry) => string | null = () => null,
): AlertsFile {
  const cutoff = now.getTime() - ALERTS_WINDOW_HOURS * 3_600_000;
  const seen = new Set<string>();
  const picked: { entry: AlertEntry; words: Set<string> }[] = [];
  const sorted = [...entries]
    .filter(e => ACTIONABLE.has(e.decision))
    .filter(e => {
      const t = Date.parse(e.timestamp);
      return Number.isFinite(t) && t >= cutoff && t <= now.getTime() + 60_000;
    })
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  let coveredHours = ALERTS_WINDOW_HOURS;
  for (const e of sorted) {
    if (seen.has(e.candidate.url)) continue;
    seen.add(e.candidate.url);
    const entry = toAlertEntry(e);
    const words = new Set(tokens(entry.title));
    const twin = picked.find((p) => sameNews(p.words, words))?.entry;
    if (twin) {
      if (severityRank(entry.severity) < severityRank(twin.severity)) twin.severity = entry.severity;
      if (resolvedUrls.has(entry.url)) twin.resolved = true;
      if (entry.tracker && entry.tracker !== twin.tracker && !twin.also?.includes(entry.tracker)) (twin.also ??= []).push(entry.tracker);
      continue;
    }
    if (picked.length >= ALERTS_MAX_ENTRIES) {
      coveredHours = Math.max(1, Math.floor((now.getTime() - Date.parse(picked[picked.length - 1].entry.timestamp)) / 3_600_000));
      break;
    }
    const eventPath = eventOf(e);
    if (eventPath) entry.eventPath = eventPath;
    if (eventPath || resolvedUrls.has(entry.url)) entry.resolved = true;
    picked.push({ entry, words });
  }
  return { version: 1, generated: now.toISOString(), windowHours: ALERTS_WINDOW_HOURS, coveredHours, entries: picked.map((p) => p.entry) };
}
