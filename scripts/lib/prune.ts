/**
 * Archive-candidate detection for the weekly Prune job (E7-02).
 *
 * The inline version in tracker-lifecycle.yml never opened an issue
 * (docs/reviews/2026-12/audits/datos.md §4):
 *   - it skipped every tracker without `ai.updatePolicy`, which were exactly
 *     the quietest ones (russia-biolab-incident-2026 at 70 quiet runs,
 *     pakistan-kp-emergency-2026 at 34, paraguay-pena-impeachment at 17);
 *   - its threshold was the escalation ladder's length + 4 quiet runs, and a
 *     policy tracker climbing that ladder is run so rarely that it never
 *     accumulated them.
 *
 * Now every active live tracker is checked against two signals, either of
 * which makes it a candidate:
 *   - no event in PRUNE_EVENT_DAYS (45) days, and
 *   - PRUNE_QUIET_RUNS (10) or more consecutive quiet nightly runs.
 *
 * "Last event" is the later of the newest daily partition
 * (data/events/YYYY-MM-DD.json — named for the event date, not the write
 * date) and the newest digest whose sectionsUpdated names the timeline or the
 * events. The second source matters: a third of the trackers archived in
 * E7-01 keep their events only in timeline.json, whose entries are dated
 * "2026" and cannot be ordered.
 *
 * Historical trackers are not judged: they cover a closed period and are not
 * expected to receive news.
 *
 * A candidate is frozen, not archived (owner decision 2026-12-15, O5;
 * scripts/lib/freezer.ts): the job used to file an "[Prune] Archive
 * candidate" issue per tracker and wait for a human. A frozen tracker stays
 * online and active, leaves the nightly and the heavy scan's act step, and
 * the light scan thaws it when new coverage appears. Trackers already frozen
 * are not judged, nor those thawed less than FREEZE_GRACE_DAYS ago, so a thaw
 * gets a month to prove itself before the next Sunday can undo it.
 * `archived` stays for what a human archives on purpose.
 */
import { freezeGraceBlock, PRUNE_FREEZE_REASON_PREFIX, type FrozenMarker } from './freezer.js';

export const PRUNE_EVENT_DAYS = 45;
export const PRUNE_QUIET_RUNS = 10;
const DAY_MS = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

export interface PruneInput {
  slug: string;
  name: string;
  status: string;
  temporal: string;
  startDate?: string;
  hasUpdatePolicy: boolean;
  /** File names under data/events/ (any; non-partition names are ignored). */
  eventFiles: string[];
  /** Parsed data/digests.json, or undefined when missing/unreadable. */
  digests: unknown;
  consecutiveQuietRuns: number;
  lastRun?: string;
  /** tracker.json `frozen.since`, when frozen. */
  frozenSince?: string;
  /** tracker.json `thawed.at`, when it was thawed. */
  thawedAt?: string;
}

export interface LastEvent {
  date: string | null;
  source: 'partition' | 'digest' | null;
}

export interface PruneVerdict {
  slug: string;
  name: string;
  candidate: boolean;
  /** Why the tracker was not judged at all (status, temporal). */
  skipped?: string;
  reasons: string[];
  lastEvent: LastEvent;
  daysSinceEvent: number | null;
  quietRuns: number;
  hasUpdatePolicy: boolean;
  lastRun?: string;
}

const day = (s: string): string | null => {
  const m = s.match(ISO_DATE);
  if (!m) return null;
  return Number.isNaN(Date.parse(`${m[0]}T00:00:00Z`)) ? null : m[0];
};

export function lastEventDate(eventFiles: string[], digests: unknown): LastEvent {
  let best: LastEvent = { date: null, source: null };
  for (const f of eventFiles) {
    const m = f.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
    const d = m ? day(m[1]) : null;
    if (d && (!best.date || d > best.date)) best = { date: d, source: 'partition' };
  }
  if (Array.isArray(digests)) {
    for (const e of digests) {
      if (!e || typeof e !== 'object') continue;
      const { date, sectionsUpdated } = e as { date?: unknown; sectionsUpdated?: unknown };
      if (typeof date !== 'string' || !Array.isArray(sectionsUpdated)) continue;
      if (!sectionsUpdated.some(s => s === 'timeline' || s === 'events')) continue;
      const d = day(date);
      // Ties go to the partition: it is the event's own date.
      if (d && (!best.date || d > best.date)) best = { date: d, source: 'digest' };
    }
  }
  return best;
}

const daysBetween = (from: string, now: Date): number =>
  Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

export interface PruneOptions {
  /** Also judge archived trackers (audit runs only; never used to file issues). */
  includeArchived?: boolean;
}

export function evaluateTracker(t: PruneInput, now: Date, opts: PruneOptions = {}): PruneVerdict {
  const lastEvent = lastEventDate(t.eventFiles, t.digests);
  const daysSinceEvent = lastEvent.date ? daysBetween(lastEvent.date, now) : null;
  const base: PruneVerdict = {
    slug: t.slug,
    name: t.name,
    candidate: false,
    reasons: [],
    lastEvent,
    daysSinceEvent,
    quietRuns: t.consecutiveQuietRuns,
    hasUpdatePolicy: t.hasUpdatePolicy,
    lastRun: t.lastRun,
  };

  const statusOk = t.status === 'active' || (opts.includeArchived && t.status === 'archived');
  if (!statusOk) return { ...base, skipped: `status ${t.status}` };
  if (t.temporal === 'historical') return { ...base, skipped: 'historical' };
  if (t.frozenSince) return { ...base, skipped: `frozen since ${t.frozenSince}` };
  const grace = t.thawedAt ? freezeGraceBlock({ thawed: { at: t.thawedAt, reason: '' } }, now) : null;
  if (grace) return { ...base, skipped: grace };

  const reasons: string[] = [];
  if (daysSinceEvent !== null && daysSinceEvent >= PRUNE_EVENT_DAYS) {
    reasons.push(`no event in ${daysSinceEvent} days (last ${lastEvent.date}, from ${lastEvent.source})`);
  } else if (daysSinceEvent === null) {
    // No dated event anywhere. Only meaningful once the tracker is old enough
    // to have had one: a tracker started last week may simply be new.
    const start = t.startDate ? day(t.startDate) : null;
    const age = start ? daysBetween(start, now) : null;
    if (age !== null && age >= PRUNE_EVENT_DAYS) {
      reasons.push(`no dated event on record (started ${start})`);
    }
  }
  if (t.consecutiveQuietRuns >= PRUNE_QUIET_RUNS) {
    reasons.push(`${t.consecutiveQuietRuns} consecutive quiet runs`);
  }
  return { ...base, candidate: reasons.length > 0, reasons };
}

/** Most dormant first: no-evidence, then oldest event, then most quiet runs. */
export function rankCandidates(verdicts: PruneVerdict[]): PruneVerdict[] {
  const key = (v: PruneVerdict) => (v.daysSinceEvent === null ? Number.MAX_SAFE_INTEGER : v.daysSinceEvent);
  return verdicts
    .filter(v => v.candidate)
    .sort((a, b) => key(b) - key(a) || b.quietRuns - a.quietRuns || a.slug.localeCompare(b.slug));
}

/** The marker Prune writes: dated today (UTC), with the evidence that made it a candidate. */
export function pruneFreezeMarker(v: PruneVerdict, now: Date): FrozenMarker {
  return {
    since: now.toISOString().slice(0, 10),
    reason: `${PRUNE_FREEZE_REASON_PREFIX} ${v.reasons.join('; ')}`,
  };
}
