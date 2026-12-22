/**
 * traffic-history-health.ts — the self-heal watchdog's rule over
 * public/_metrics/traffic-history.json. No imports: the watchdog runs with
 * `npx tsx` and no `npm ci` (self-heal.yml).
 */

/** A closed day PostHog now reports with this share fewer visits (and at least LOST_MIN) is lost data, not noise. */
export const LOST_SHARE = 0.1;
export const LOST_MIN = 3;
/** The newest day must be yesterday; the daily run gets until the next one before this fires. */
export const MAX_LAG_DAYS = 2;

export interface LostDay { date: string; had: number; now: number }
export interface VisitsHealthInput {
  updatedAt: string;
  days: { date: string; visits: number }[];
  /** Closed days the last run found shrunk; the archive kept its own count. */
  lost?: LostDay[];
}

export function lostDays(prev: readonly { date: string; visits: number }[], fresh: readonly { date: string; visits: number }[]): LostDay[] {
  const had = new Map(prev.map((d) => [d.date, d.visits]));
  return fresh.flatMap((d) => {
    const old = had.get(d.date) ?? 0;
    return old - d.visits >= Math.max(LOST_MIN, old * LOST_SHARE) ? [{ date: d.date, had: old, now: d.visits }] : [];
  });
}

export function evaluateVisits(file: VisitsHealthInput | null, nowIso: string): { status: 'ok' | 'fail' | 'unknown'; detail: string } {
  const last = file?.days?.at(-1);
  if (!file || !last) return { status: 'unknown', detail: 'public/_metrics/traffic-history.json not readable' };
  const lag = Math.floor((Date.parse(`${nowIso.slice(0, 10)}T00:00:00Z`) - Date.parse(`${last.date}T00:00:00Z`)) / 86_400_000);
  if (!(lag <= MAX_LAG_DAYS)) return { status: 'fail', detail: `the visits history stops at ${last.date}, ${lag} days ago` };
  if (file.lost?.length) return { status: 'fail', detail: `PostHog lost visits of ${file.lost.length} closed day(s): ${file.lost.slice(0, 3).map((d) => `${d.date} ${d.had} → ${d.now}`).join(', ')} (the archive kept its count)` };
  return { status: 'ok', detail: `visits up to ${last.date}` };
}
