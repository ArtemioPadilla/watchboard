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
 * expected to receive news. A candidate is only a proposal — the issue asks a
 * human, it never archives anything.
 */

export const PRUNE_EVENT_DAYS = 45;
export const PRUNE_QUIET_RUNS = 10;
/** First run after the fix finds ~20; spread them instead of filing all at once. */
export const PRUNE_MAX_ISSUES_PER_RUN = 10;
/** A candidate a human closed recently is not re-proposed until this has passed. */
export const PRUNE_RECENTLY_CLOSED_DAYS = 90;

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

export function archiveIssueTitle(slug: string): string {
  return `[Prune] Archive candidate: ${slug}`;
}

export interface ExistingIssue {
  number: number;
  title: string;
  state: string;
  closedAt?: string | null;
}

/**
 * Why a candidate should not get a new issue, or null when it should.
 * An open issue is never duplicated; a closed one means a human answered, and
 * the answer stands for PRUNE_RECENTLY_CLOSED_DAYS.
 */
export function existingIssueBlock(issues: ExistingIssue[], slug: string, now: Date): string | null {
  const title = archiveIssueTitle(slug);
  for (const i of issues) {
    if (i.title !== title) continue;
    if (i.state.toUpperCase() === 'OPEN') return `open issue #${i.number}`;
    if (i.closedAt) {
      const ageDays = (now.getTime() - Date.parse(i.closedAt)) / DAY_MS;
      if (ageDays < PRUNE_RECENTLY_CLOSED_DAYS) return `#${i.number} closed ${Math.floor(ageDays)} days ago`;
    }
  }
  return null;
}

export function buildArchiveIssueBody(v: PruneVerdict, footer: string): string {
  const lines = [
    `## Archive candidate: ${v.name}`,
    '',
    `\`${v.slug}\` looks dormant: ${v.reasons.join('; ')}.`,
    '',
    '| Field | Value |',
    '|-------|-------|',
    `| Slug | \`${v.slug}\` |`,
    `| Last event | ${v.lastEvent.date ?? 'none on record'}${v.lastEvent.source ? ` (${v.lastEvent.source})` : ''} |`,
    `| Days since last event | ${v.daysSinceEvent ?? 'n/a'} (threshold ${PRUNE_EVENT_DAYS}) |`,
    `| Consecutive quiet runs | ${v.quietRuns} (threshold ${PRUNE_QUIET_RUNS}) |`,
    `| Update policy | ${v.hasUpdatePolicy ? 'yes' : 'none (runs at updateIntervalDays forever)'} |`,
    `| Last run | ${v.lastRun ?? 'unknown'} |`,
    '',
    '**Recommendation:** set `"status": "archived"` in `trackers/' + v.slug + '/tracker.json`.',
    'The dashboard stays online read-only and the nightly and hourly updates stop spending turns on it.',
    '',
    'If the story is still alive, close this issue as not planned: Prune will not propose it again',
    `for ${PRUNE_RECENTLY_CLOSED_DAYS} days. If it moves slowly rather than not at all, consider adding or`,
    'lengthening `ai.updatePolicy.escalation` instead.',
  ];
  return lines.join('\n') + footer;
}
