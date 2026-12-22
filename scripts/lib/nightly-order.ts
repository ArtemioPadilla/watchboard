/**
 * nightly-order.ts — which cadence-due trackers a night takes when there are
 * more than NIGHTLY_MAX_TRACKERS, and in what order (pure; CLI in
 * scripts/nightly-order.ts, called by update-data.yml's resolve).
 *
 * The cap used to sort by the exact overdue ratio and break ties by slug.
 * Every tracker that is merely due sits at ratio ≈ 1.0 (25 h of a 24 h
 * interval, 169 h of 168 h), so on a night with more due than the cap the
 * cut fell through that group in alphabetical order: on 2026-12-20 the
 * simulation deferred ukraine, saudi-arabia, yemen-conflict, north-korea and
 * sheinbaum-presidency (all in the news) and ran quiet trackers earlier in
 * the alphabet (round-3 data audit, finding 1).
 *
 * Order now:
 *   1. whole intervals overdue (`overdueTier`), most first: a tracker that
 *      missed several visits still goes before one that is merely due, and a
 *      tracker that never ran goes first of all;
 *   2. inside a tier, activity: events filed in the last ACTIVITY_WINDOW_DAYS
 *      (by the nightly or the heavy scan; the nightly is the only one that
 *      re-verifies KPIs and rewrites the hero, so the busiest tracker is the
 *      one whose page is most behind its own events);
 *   3. then the visits that read it (quiet trackers often tie at 0 to 2
 *      events), the longest since its last nightly, the exact ratio and
 *      the slug, so the order is total and deterministic.
 * The activity pulse's pulls are added after this cut and never count
 * against the cap.
 */

/** The cadence cap when the repo variable NIGHTLY_MAX_TRACKERS is unset or invalid. */
export const NIGHTLY_MAX_TRACKERS_DEFAULT = 45;
export const ACTIVITY_WINDOW_DAYS = 7;
/** The resolve step's value for a tracker with no nightly on record. */
export const NEVER_RAN = 999_999;

export interface DueTracker {
  slug: string;
  /** Elapsed time over the interval, in thousandths (1000 = exactly one interval). */
  overdue: number;
}

export interface DueActivity {
  /** Events in the tracker's partitions of the last ACTIVITY_WINDOW_DAYS. */
  events?: number;
  /** Visits that read the tracker in 30 days (topic-readers.ts). */
  readers?: number;
  /** Days since the nightly last ran on it (nightly clock); undefined = never. */
  daysSinceNightly?: number;
}

/** Whole intervals overdue; a tracker due only through the slack counts as one. */
export function overdueTier(overdue: number): number {
  return Math.max(1, Math.floor(overdue / 1000));
}

export function orderDue(due: readonly DueTracker[], activity: Readonly<Record<string, DueActivity>> = {}): DueTracker[] {
  const ev = (s: string) => activity[s]?.events ?? 0;
  const rd = (s: string) => activity[s]?.readers ?? 0;
  const days = (s: string) => activity[s]?.daysSinceNightly ?? Number.POSITIVE_INFINITY;
  const cmpDays = (a: string, b: string) => (days(a) === days(b) ? 0 : days(b) > days(a) ? 1 : -1);
  return [...due].sort(
    (a, b) =>
      overdueTier(b.overdue) - overdueTier(a.overdue) ||
      ev(b.slug) - ev(a.slug) ||
      rd(b.slug) - rd(a.slug) ||
      cmpDays(a.slug, b.slug) ||
      b.overdue - a.overdue ||
      a.slug.localeCompare(b.slug),
  );
}

export interface NightlyCut {
  run: string[];
  deferred: string[];
}

export function capDue(due: readonly DueTracker[], activity: Readonly<Record<string, DueActivity>>, cap: number): NightlyCut {
  const max = Number.isInteger(cap) && cap > 0 ? cap : NIGHTLY_MAX_TRACKERS_DEFAULT;
  const ordered = orderDue(due, activity).map((d) => d.slug);
  return { run: ordered.slice(0, max), deferred: ordered.slice(max) };
}

/** The resolve step's `OVERDUE SLUG` lines (blank and malformed lines dropped, a repeated slug kept once). */
export function parseDueList(text: string): DueTracker[] {
  const out = new Map<string, DueTracker>();
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+([a-z0-9][a-z0-9-]{0,79})$/);
    if (m && !out.has(m[2])) out.set(m[2], { slug: m[2], overdue: Number(m[1]) });
  }
  return [...out.values()];
}
