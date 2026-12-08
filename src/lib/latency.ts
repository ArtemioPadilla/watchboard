/**
 * Pipeline latency ledger (review item O-01).
 *
 * Nobody measured how long a story takes to travel from the outlet that
 * published it to the site: the 2026-12 latency audit had to reconstruct it by
 * hand from run logs (publication -> live 2 h to 8 h, alerts ~4 h). This module
 * turns the artefacts the pipeline already commits into per-item timestamps and
 * per-stage percentiles, so /metrics/ can show them every day.
 *
 * Timestamps per item (all ISO 8601, null when unknown):
 *   publishedAt  — the outlet's own publication date (candidate.timestamp).
 *   firstSeenAt  — first triage-log decision about the URL (light or heavy scan).
 *   alertedAt    — the public Telegram alert, when one was sent.
 *   committedAt  — first commit of a tracker event that cites the URL.
 *   liveAt       — end of the first successful Pages deploy started after that commit.
 *
 * Everything here is pure (clock and lookups injected); I/O lives in
 * scripts/metrics/latency-ledger.ts. The output file is public/_metrics/latency.json.
 */

export interface LatencyItem {
  url: string;
  title: string;
  tracker: string | null;
  source: string;
  sourceTier: number | null;
  feedOrigin: string;
  decision: string;
  publishedAt: string | null;
  firstSeenAt: string;
  alertedAt: string | null;
  committedAt: string | null;
  liveAt: string | null;
}

export type StageId =
  | 'publish_to_detect'
  | 'detect_to_alert'
  | 'publish_to_alert'
  | 'detect_to_commit'
  | 'commit_to_live'
  | 'publish_to_live';

export interface StageStat {
  id: StageId;
  label: string;
  /** Number of items with both timestamps and a non-negative duration. */
  n: number;
  /** Items dropped because the later stamp came first (already in the data before detection, clock skew). */
  negative: number;
  p50Min: number | null;
  p90Min: number | null;
  /** Proposed SLO from the review (README §3), minutes; absent where none was set. */
  sloP50Min?: number;
  sloP90Min?: number;
}

export interface LeadStat {
  /** Stories (same tracker + same topic) that had a dated tier 1–2 item. */
  n: number;
  /** Minutes from our first detection to the first tier 1–2 publication. Positive = we saw it first. */
  p50Min: number | null;
  p90Min: number | null;
  /** Stories where our first detection came before any tier 1–2 publication. */
  ahead: number;
}

export interface LatencyFile {
  version: 1;
  generatedAt: string;
  windowDays: number;
  stages: StageStat[];
  lead: LeadStat;
  /** Totals behind the stages, so a reader can tell "no data" from "fast". */
  counts: { items: number; datedItems: number; alerted: number; committed: number; live: number };
  /** Items worth keeping for later runs: anything routed, alerted or committed. */
  items: LatencyItem[];
  notes: string[];
}

/** Proposed SLOs (review README §3): alert p50 ≤ 20 min / p90 ≤ 45 min from
 *  publication; data on the site p50 ≤ 90 min / p90 ≤ 3 h. */
export const LATENCY_SLO = {
  publish_to_alert: { p50: 20, p90: 45 },
  publish_to_live: { p50: 90, p90: 180 },
} as const;

export const LATENCY_WINDOW_DAYS = 7;

const STAGES: { id: StageId; label: string; from: keyof LatencyItem; to: keyof LatencyItem }[] = [
  { id: 'publish_to_detect', label: 'Publication → detection', from: 'publishedAt', to: 'firstSeenAt' },
  { id: 'detect_to_alert', label: 'Detection → Telegram alert', from: 'firstSeenAt', to: 'alertedAt' },
  { id: 'publish_to_alert', label: 'Publication → Telegram alert', from: 'publishedAt', to: 'alertedAt' },
  { id: 'detect_to_commit', label: 'Detection → tracker commit', from: 'firstSeenAt', to: 'committedAt' },
  { id: 'commit_to_live', label: 'Commit → live on the site', from: 'committedAt', to: 'liveAt' },
  { id: 'publish_to_live', label: 'Publication → live on the site', from: 'publishedAt', to: 'liveAt' },
];

/**
 * Until #401 (merged 2026-12-08 04:56 UTC) the light scan stamped RSS and
 * Telegram items with the time of the scan, not the outlet's date. Those
 * stamps would read as a zero-minute detection, so they are not publication
 * dates. Bluesky always carried its own `createdAt`. Seven days after this
 * date the constant stops mattering.
 */
export const REAL_PUBLISHED_AT_SINCE = '2026-12-08T05:00:00.000Z';

/** Clock skew tolerated before a negative duration counts as negative. */
const SKEW_MS = 2 * 60_000;

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

/** Nearest-rank percentile of an ascending-sorted array; null when empty. */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

const round1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);

/** Duration in minutes from `from` to `to`, or null when either is missing.
 *  A small negative (clock skew) is clamped to 0; a large one stays negative. */
export function durationMin(from: string | null, to: string | null): number | null {
  const a = ms(from);
  const b = ms(to);
  if (a == null || b == null) return null;
  const d = b - a;
  if (d < 0 && d >= -SKEW_MS) return 0;
  return d / 60_000;
}

export function stageStats(items: readonly LatencyItem[]): StageStat[] {
  return STAGES.map(({ id, label, from, to }) => {
    const values: number[] = [];
    let negative = 0;
    for (const it of items) {
      const d = durationMin(it[from] as string | null, it[to] as string | null);
      if (d == null) continue;
      if (d < 0) negative++;
      else values.push(d);
    }
    values.sort((a, b) => a - b);
    const slo = (LATENCY_SLO as Record<string, { p50: number; p90: number }>)[id];
    return {
      id, label, n: values.length, negative,
      p50Min: round1(percentile(values, 50)),
      p90Min: round1(percentile(values, 90)),
      ...(slo ? { sloP50Min: slo.p50, sloP90Min: slo.p90 } : {}),
    };
  });
}

/** The fields of a triage-log entry the ledger reads. `alertedAt` is not on
 *  TriageLogEntry yet: the light scan can stamp it once PR-12 adds the field,
 *  and the ledger prefers it over the inference below. */
export interface TriageLike {
  timestamp: string;
  decision: string;
  scanType?: string;
  alertedAt?: string;
  candidate: {
    title: string;
    url: string;
    source: string;
    timestamp: string;
    matchedTracker: string | null;
    feedOrigin: string;
    sourceTier?: number;
  };
}

export interface AlertedLike { tracker: string; topicKey: string; ts: string }

const DECISION_RANK: Record<string, number> = { discard: 0, defer: 1, update: 2, new_tracker: 3 };

/** A publication date the ledger can trust: present, parseable, and not a
 *  scan-time stamp (see REAL_PUBLISHED_AT_SINCE). */
export function trustedPublishedAt(e: TriageLike): string | null {
  const t = ms(e.candidate.timestamp);
  if (t == null) return null;
  if (e.candidate.feedOrigin === 'bluesky' || e.candidate.feedOrigin === 'gdacs') return e.candidate.timestamp;
  return e.timestamp >= REAL_PUBLISHED_AT_SINCE ? e.candidate.timestamp : null;
}

/**
 * The time of the Telegram alert for a light-scan `update` decision.
 *
 * `state.alerted` records each sent (or uncertain) alert with its tracker, the
 * headline's topic key and the send time, but no URL. The send happens in the
 * same loop iteration as the log entry, just before it, so a record with the
 * same tracker and topic key stamped up to five minutes before the entry is
 * that alert. A decision logged as "posted" whose send was skipped (cooldown,
 * daily cap) has no such record and correctly gets null.
 */
export function inferAlertedAt(
  e: TriageLike,
  alerted: readonly AlertedLike[],
  topicKey: (title: string) => string,
): string | null {
  if (e.alertedAt) return e.alertedAt;
  if (e.decision !== 'update' || !e.candidate.matchedTracker) return null;
  const at = ms(e.timestamp);
  if (at == null) return null;
  const key = topicKey(e.candidate.title);
  let best: string | null = null;
  for (const a of alerted) {
    const t = ms(a.ts);
    if (t == null || a.tracker !== e.candidate.matchedTracker || a.topicKey !== key) continue;
    if (t > at + 5_000 || at - t > 5 * 60_000) continue;
    if (!best || a.ts < best) best = a.ts;
  }
  return best;
}

/** Collapse triage entries into one item per URL: earliest sighting, the
 *  strongest decision, the earliest trusted publication date and alert. */
export function itemsFromTriage(
  entries: readonly TriageLike[],
  alerted: readonly AlertedLike[],
  topicKey: (title: string) => string,
  normalize: (url: string) => string | null = (u) => u,
): Map<string, LatencyItem> {
  const out = new Map<string, LatencyItem>();
  for (const e of entries) {
    const c = e.candidate;
    if (!c?.url || !e.timestamp) continue;
    const key = normalize(c.url) ?? c.url;
    const published = trustedPublishedAt(e);
    const alertedAt = inferAlertedAt(e, alerted, topicKey);
    const prev = out.get(key);
    if (!prev) {
      out.set(key, {
        url: c.url, title: c.title, tracker: c.matchedTracker ?? null, source: c.source,
        sourceTier: c.sourceTier ?? null, feedOrigin: c.feedOrigin, decision: e.decision,
        publishedAt: published, firstSeenAt: e.timestamp, alertedAt, committedAt: null, liveAt: null,
      });
      continue;
    }
    if (e.timestamp < prev.firstSeenAt) prev.firstSeenAt = e.timestamp;
    if ((DECISION_RANK[e.decision] ?? 0) > (DECISION_RANK[prev.decision] ?? 0)) {
      prev.decision = e.decision;
      if (c.matchedTracker) prev.tracker = c.matchedTracker;
    }
    if (published && (!prev.publishedAt || published < prev.publishedAt)) prev.publishedAt = published;
    if (alertedAt && (!prev.alertedAt || alertedAt < prev.alertedAt)) prev.alertedAt = alertedAt;
  }
  return out;
}

/**
 * Merge this run's items into the ledger kept from earlier runs. Earlier runs
 * may hold stamps the current artefacts no longer show (`state.alerted` keeps
 * 48 h), so a known stamp is never replaced by null, and the earliest wins.
 */
export function mergeItems(previous: readonly LatencyItem[], current: Map<string, LatencyItem>, keyOf: (url: string) => string): Map<string, LatencyItem> {
  const merged = new Map(current);
  const earliest = (a: string | null, b: string | null) => (a && b ? (a < b ? a : b) : a ?? b);
  for (const old of previous) {
    const key = keyOf(old.url);
    const cur = merged.get(key);
    if (!cur) { merged.set(key, { ...old }); continue; }
    cur.firstSeenAt = earliest(cur.firstSeenAt, old.firstSeenAt) ?? cur.firstSeenAt;
    cur.publishedAt = earliest(cur.publishedAt, old.publishedAt);
    cur.alertedAt = earliest(cur.alertedAt, old.alertedAt);
    cur.committedAt = earliest(cur.committedAt, old.committedAt);
    cur.liveAt = earliest(cur.liveAt, old.liveAt);
    if ((DECISION_RANK[old.decision] ?? 0) > (DECISION_RANK[cur.decision] ?? 0)) cur.decision = old.decision;
    cur.tracker = cur.tracker ?? old.tracker;
  }
  return merged;
}

export interface DeployRun { startedAt: string; finishedAt: string }

/**
 * When a commit reached the site: the end of the first successful deploy that
 * started after it. A deploy checks out main as it is when it starts (push,
 * schedule, dispatch and workflow_run all build the default branch's head), so
 * one that started later contains the commit. Uses the commit date, which for
 * bot commits is within seconds of the push; a rebase-retried push only moves
 * it later, never earlier.
 */
export function firstLiveAt(committedAt: string | null, deploys: readonly DeployRun[]): string | null {
  const c = ms(committedAt);
  if (c == null) return null;
  let best: string | null = null;
  for (const d of deploys) {
    const s = ms(d.startedAt);
    if (s == null || s < c || !d.finishedAt) continue;
    if (!best || d.finishedAt < best) best = d.finishedAt;
  }
  return best;
}

/**
 * Detection lead against the first tier 1–2 source (review item O-01).
 *
 * Items of one tracker whose headlines are the same topic form a story. For
 * each story with at least one dated tier 1–2 item, the lead is the first
 * tier 1–2 publication minus our first detection of the story by any source.
 * Positive means a tier 3–4 source (a Telegram channel, an OSINT account) put
 * it in front of us before any major outlet or official source had published.
 */
export function leadVsTier12(
  items: readonly LatencyItem[],
  topicKey: (title: string) => string,
  sameTopic: (a: string, b: string) => boolean,
): LeadStat {
  const byTracker = new Map<string, { key: string; items: LatencyItem[] }[]>();
  for (const it of items) {
    if (!it.tracker || it.decision === 'discard') continue;
    const key = topicKey(it.title);
    if (!key) continue;
    const stories = byTracker.get(it.tracker) ?? [];
    const story = stories.find((s) => sameTopic(s.key, key));
    if (story) story.items.push(it);
    else stories.push({ key, items: [it] });
    byTracker.set(it.tracker, stories);
  }
  const leads: number[] = [];
  let ahead = 0;
  for (const stories of byTracker.values()) {
    for (const s of stories) {
      const t12 = s.items
        .filter((i) => i.sourceTier != null && i.sourceTier <= 2 && i.publishedAt)
        .map((i) => i.publishedAt as string)
        .sort()[0];
      if (!t12) continue;
      const firstSeen = s.items.map((i) => i.firstSeenAt).sort()[0];
      const lead = durationMin(firstSeen, t12);
      if (lead == null) continue;
      leads.push(lead);
      if (lead > 0) ahead++;
    }
  }
  leads.sort((a, b) => a - b);
  return { n: leads.length, p50Min: round1(percentile(leads, 50)), p90Min: round1(percentile(leads, 90)), ahead };
}

/** Items worth carrying to the next run: the rest are recomputed from the triage log. */
export function keepItem(it: LatencyItem): boolean {
  return it.decision !== 'discard' || Boolean(it.alertedAt || it.committedAt);
}

export function inWindow(it: LatencyItem, now: Date, days = LATENCY_WINDOW_DAYS): boolean {
  const t = ms(it.firstSeenAt);
  return t != null && now.getTime() - t <= days * 86_400_000 && t <= now.getTime() + SKEW_MS;
}
