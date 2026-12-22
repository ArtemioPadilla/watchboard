/**
 * priority.ts — what a translation run spends its budget on first.
 *
 * A run carries about 480,000 English characters (3 sessions × 4 chunks ×
 * 40,000) against a backlog of ~26 million per locale (measured 2026-12-19),
 * so the order decides what readers of `/es/` see for weeks. The audit of
 * 2026-12-19 found Spanish meta current for 79 of 128 trackers, kpis 95,
 * digests 51, and event titles translated in 5 trackers: the old order spent
 * each run's tail on timelines and claims of the most active trackers.
 *
 * The order now follows what a reader looks at first:
 *
 *   1. front   — `meta.json` (the hero) and `kpis.json` of every tracker whose
 *                locale file is missing or stale; a missing file before a
 *                stale one, all metas before any kpis
 *   2. events  — event partitions of the last `RECENT_EVENT_DAYS` (7) days,
 *                then the events of the published storylines, whatever their
 *                age (`/es/hilos/` tells them all, plan 5.2); before them the
 *                names of a topic, after them its written figures
 *                (page-words.ts)
 *   3. digests — digest entries dated in the last `RECENT_DIGEST_DAYS` (14)
 *   4. backlog — everything else: event partitions of the last
 *                `MONTH_EVENT_DAYS` (30) days first (small files, the next
 *                thing the timeline shows; spending this part of the budget
 *                on one tracker's timeline.json instead completes ~10 files a
 *                run rather than ~380, simulated 2026-12-19), then the
 *                previous order (timeline, claims and political, the other
 *                files, older partitions newest first, older digest entries)
 *
 * Within a tier, trackers go by audience (owner decision L1, "Spanish and
 * LatAm first" for the website): Mexico, then Latin America, then the rest.
 * Inside each group the furthest behind come first (no locale meta at all,
 * then ≥ 30 days behind the English meta, then ≥ 7, then the rest: on
 * 2026-12-19 sinaloa-fragmentation was 236 days behind in es while the
 * backlog grew run after run), then by sessions in the traffic report
 * (`public/_metrics/traffic.json`, `site.30d.topTrackers`) when there is one,
 * then by the activity index (`rankTrackers` in string-table.ts).
 *
 * Pure apart from `readTraffic`, `readAudience` and `coverageFromDisk`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Event partitions this new are "recent" (tier 2). */
export const RECENT_EVENT_DAYS = 7;
/** Event partitions this new lead the backlog. */
export const MONTH_EVENT_DAYS = 30;
/** Digest entries this new are "recent" (tier 3); older ones wait in the backlog. */
export const RECENT_DIGEST_DAYS = 14;

export const TIERS = {
  front: 1,
  recentEvents: 2,
  recentDigests: 3,
  backlog: 4,
} as const;

export const TIER_LABELS: Record<number, string> = {
  [TIERS.front]: 'front (meta + kpis)',
  [TIERS.recentEvents]: `events, last ${RECENT_EVENT_DAYS} days, and storylines`,
  [TIERS.recentDigests]: `digests, last ${RECENT_DIGEST_DAYS} days`,
  [TIERS.backlog]: 'backlog',
};

/** Order inside the backlog: the previous tiers, kept so the backlog drains as before. */
export const BACKLOG_GROUPS = {
  monthEvents: 0,
  timeline: 1,
  claimsPolitical: 2,
  otherFiles: 3,
  olderEvents: 4,
  olderDigests: 5,
} as const;

/** The virtual files of page-words.ts: a topic's own names, and the figures it writes in words. */
export const NAMES_FILE = 'tracker.json';
export const FIGURES_FILE = 'figures';

const DAY_MS = 86_400_000;

export interface Priority {
  tier: number;
  /** Order inside the tier, before the tracker's rank. */
  group: number;
  /** Order inside a tracker (newer partitions first). */
  sub: number;
}

/** What the priority of a string needs to know about its file. */
export interface PriorityFile {
  rel: string;
  /** The locale file does not exist at all (never made, or purged). */
  missing?: boolean;
  data: unknown;
  /** Ids of this tracker's events that are steps of a published storyline. */
  storyline?: ReadonlySet<string>;
}

function dayOf(date: unknown): number | null {
  if (typeof date !== 'string') return null;
  const t = Date.parse(date.length === 10 ? `${date}T00:00:00Z` : date);
  return Number.isFinite(t) ? t : null;
}

/** Age in days of an event partition (`events/YYYY-MM-DD.json`), or null for any other file. */
export function partitionAgeDays(rel: string, now: number): number | null {
  const m = /^events\/(\d{4}-\d{2}-\d{2})\.json$/.exec(rel);
  if (!m) return null;
  const t = dayOf(m[1]);
  return t === null ? Infinity : (now - t) / DAY_MS;
}

/** Is a digest entry dated within the recent window? */
export function isRecentDigest(entry: unknown, now: number): boolean {
  const t = dayOf(entry && typeof entry === 'object' ? (entry as { date?: unknown }).date : undefined);
  return t !== null && (now - t) / DAY_MS <= RECENT_DIGEST_DAYS;
}

/**
 * Priority of one string. `rootIndex` is the index of the root array item it
 * sits in (digests: the entry), as `collectStrings` reports it.
 */
export function priorityOf(file: PriorityFile, rootIndex: number, now: number): Priority {
  const { rel } = file;
  if (rel === 'meta.json') return { tier: TIERS.front, group: file.missing ? 0 : 1, sub: 0 };
  if (rel === 'kpis.json') return { tier: TIERS.front, group: file.missing ? 2 : 3, sub: 0 };
  // A few words that every page of the topic shows, so before its events.
  if (rel === NAMES_FILE) return { tier: TIERS.recentEvents, group: -1, sub: 0 };
  if (rel === FIGURES_FILE) return { tier: TIERS.recentEvents, group: 2, sub: 0 };
  const age = partitionAgeDays(rel, now);
  if (age !== null) {
    const m = /^events\/(\d{4}-\d{2}-\d{2})/.exec(rel)!;
    const t = dayOf(m[1]);
    // Newer first: sub is the negated day number.
    const sub = t === null ? 0 : -Math.floor(t / DAY_MS);
    if (age <= RECENT_EVENT_DAYS) return { tier: TIERS.recentEvents, group: 0, sub };
    const id = Array.isArray(file.data) && rootIndex >= 0 ? (file.data[rootIndex] as { id?: unknown })?.id : undefined;
    if (typeof id === 'string' && file.storyline?.has(id)) return { tier: TIERS.recentEvents, group: 1, sub };
    return { tier: TIERS.backlog, group: age <= MONTH_EVENT_DAYS ? BACKLOG_GROUPS.monthEvents : BACKLOG_GROUPS.olderEvents, sub };
  }
  if (rel === 'digests.json') {
    const entry = Array.isArray(file.data) && rootIndex >= 0 ? file.data[rootIndex] : undefined;
    return isRecentDigest(entry, now) ? { tier: TIERS.recentDigests, group: 0, sub: rootIndex } : { tier: TIERS.backlog, group: BACKLOG_GROUPS.olderDigests, sub: rootIndex };
  }
  if (rel === 'timeline.json') return { tier: TIERS.backlog, group: BACKLOG_GROUPS.timeline, sub: 0 };
  if (rel === 'claims.json' || rel === 'political.json') return { tier: TIERS.backlog, group: BACKLOG_GROUPS.claimsPolitical, sub: 0 };
  return { tier: TIERS.backlog, group: BACKLOG_GROUPS.otherFiles, sub: 0 };
}

// ── Audience rank ─────────────────────────────────────────────────────────

/** ISO 3166 codes of Latin America and the Spanish-speaking Caribbean (Mexico has its own group). */
export const LATAM_COUNTRIES = new Set(
  'AR BO BR CL CO CR CU DO EC GT HN HT NI PA PE PR PY SV UY VE'.split(' '),
);
const LATAM_REGIONS = new Set(['central-america', 'south-america']);

export interface AudienceConfig {
  country?: string;
  region?: string;
  geoPath?: string[];
  geoSecondary?: string[];
  status?: string;
}

/** 0 = Mexico, 1 = Latin America, 2 = everyone else. */
export function audienceGroup(cfg: AudienceConfig): 0 | 1 | 2 {
  const primary = (cfg.country ?? cfg.geoPath?.[0] ?? '').toUpperCase();
  if (primary === 'MX') return 0;
  if (LATAM_COUNTRIES.has(primary) || (cfg.region && LATAM_REGIONS.has(cfg.region))) return 1;
  // Cross-border trackers that also cover Mexico or Latin America
  // (world-cup-2026: US with MX and CA as secondary).
  const secondary = (cfg.geoSecondary ?? []).map((c) => c.toUpperCase());
  if (secondary.includes('MX') || secondary.some((c) => LATAM_COUNTRIES.has(c))) return 1;
  return 2;
}

/**
 * 0 = no locale meta at all, 1 = ≥ 30 days behind, 2 = ≥ 7 days, 3 = current
 * or nearly. Buckets rather than days, so traffic still decides between two
 * trackers that are both a month behind.
 */
export function behindBucket(days: number | undefined): 0 | 1 | 2 | 3 {
  if (days === undefined) return 3;
  if (days === Infinity) return 0;
  if (days >= 30) return 1;
  if (days >= 7) return 2;
  return 3;
}

/**
 * slug → position (0 = first): audience group, active before archived,
 * furthest behind, then sessions (more first), then the activity rank.
 * `behindDays` is `readBehindDays` (Infinity = no locale meta).
 */
export function audienceRank(
  slugs: string[],
  configs: Map<string, AudienceConfig>,
  sessions: Map<string, number>,
  activityRank: Map<string, number>,
  behindDays: Map<string, number> = new Map(),
): Map<string, number> {
  const key = (s: string) => {
    const cfg = configs.get(s) ?? {};
    return {
      s,
      group: audienceGroup(cfg),
      archived: cfg.status === 'archived' ? 1 : 0,
      behind: behindBucket(behindDays.get(s)),
      sessions: sessions.get(s) ?? 0,
      activity: activityRank.get(s) ?? Number.MAX_SAFE_INTEGER,
    };
  };
  const sorted = slugs
    .map(key)
    .sort((a, b) => a.group - b.group || a.archived - b.archived || a.behind - b.behind || b.sessions - a.sessions || a.activity - b.activity || a.s.localeCompare(b.s));
  return new Map(sorted.map((k, i) => [k.s, i]));
}

function lastUpdatedAt(p: string): number | null {
  try {
    const t = Date.parse((JSON.parse(readFileSync(p, 'utf8')) as { lastUpdated?: string }).lastUpdated ?? '');
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}

/**
 * Days each tracker's locale meta trails the English meta, the measure
 * `scripts/check-translation-freshness.ts` reports: Infinity when there is no
 * locale meta (never made, or purged), 0 when it is level or ahead.
 */
export function readBehindDays(trackersDir: string, slugs: string[], locale: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of slugs) {
    const en = lastUpdatedAt(join(trackersDir, s, 'data', 'meta.json'));
    if (en === null) continue;
    if (!existsSync(join(trackersDir, s, `data-${locale}`, 'meta.json'))) {
      out.set(s, Infinity);
      continue;
    }
    const loc = lastUpdatedAt(join(trackersDir, s, `data-${locale}`, 'meta.json'));
    out.set(s, loc === null ? Infinity : Math.max(0, Math.floor((en - loc) / DAY_MS)));
  }
  return out;
}

/** Sessions per tracker from the traffic report (30-day window, else 7-day); empty when there is none. */
export function sessionsFromTraffic(traffic: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const site = traffic && typeof traffic === 'object' ? (traffic as { site?: Record<string, { topTrackers?: unknown }> }).site : undefined;
  const list = site?.['30d']?.topTrackers ?? site?.['7d']?.topTrackers;
  if (!Array.isArray(list)) return out;
  for (const t of list) {
    if (t && typeof t.slug === 'string' && typeof t.sessions === 'number') out.set(t.slug, t.sessions);
  }
  return out;
}

export const TRAFFIC_FILE = 'public/_metrics/traffic.json';

export function readTraffic(root: string): Map<string, number> {
  const p = join(root, TRAFFIC_FILE);
  if (!existsSync(p)) return new Map();
  try {
    return sessionsFromTraffic(JSON.parse(readFileSync(p, 'utf8')));
  } catch {
    return new Map();
  }
}

export function readAudienceConfigs(trackersDir: string, slugs: string[]): Map<string, AudienceConfig> {
  const out = new Map<string, AudienceConfig>();
  for (const s of slugs) {
    try {
      out.set(s, JSON.parse(readFileSync(join(trackersDir, s, 'tracker.json'), 'utf8')) as AudienceConfig);
    } catch {
      out.set(s, {});
    }
  }
  return out;
}
