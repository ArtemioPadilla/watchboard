/**
 * site-status.ts — what /metrics/ says happened, day by day.
 *
 * A run leaves its record at its end, so the ones that die on the way left
 * none and did not count: the page read "100 %" and "122 runs, all passed" on
 * 23 December, the day the daily update ran out of time. A finished day
 * without the record of its daily update is a failed one, and an open problem
 * of the watchdog is a problem here too. Pure.
 */
export interface RunRecord { timestamp: string; status: string; pipeline?: string }
export interface StatusDay { date: string; runs: number; state: 'ok' | 'failed' | 'missing' | 'none' }

const day = (iso: string): string => iso.slice(0, 10);
const DAY_MS = 86_400_000;
/** The daily update starts at 14:00 UTC and never ran past this hour. */
const DAILY_DONE_BY_UTC = 18;

/** Finished days with runs recorded, but not the daily update's. */
export function missingDailyUpdates(entries: readonly RunRecord[], now: Date): string[] {
  const nightly = new Set(entries.filter((e) => e.pipeline === 'nightly').map((e) => day(e.timestamp)));
  const first = [...nightly].sort()[0];
  if (!first) return [];
  const today = day(now.toISOString());
  const all = new Set(entries.map((e) => day(e.timestamp)));
  return [...all].filter((d) => d >= first && !nightly.has(d) && (d < today || (d === today && now.getUTCHours() >= DAILY_DONE_BY_UTC))).sort();
}

export function statusDays(entries: readonly RunRecord[], now: Date, days = 30): StatusDay[] {
  const missing = new Set(missingDailyUpdates(entries, now));
  return Array.from({ length: days }, (_, i) => {
    const date = day(new Date(now.getTime() - (days - 1 - i) * DAY_MS).toISOString());
    const runs = entries.filter((e) => day(e.timestamp) === date);
    const state = !runs.length ? 'none' : missing.has(date) ? 'missing' : runs.some((e) => e.status === 'failure') ? 'failed' : 'ok';
    return { date, runs: runs.length, state };
  });
}

export interface StatusSummary { total: number; ok: number; rate: string; failing: boolean }

/** `problems`: how many the watchdog has open now. */
export function statusSummary(entries: readonly RunRecord[], now: Date, problems = 0): StatusSummary {
  const missing = missingDailyUpdates(entries, now);
  const total = entries.length + missing.length;
  const ok = entries.filter((e) => e.status === 'success').length;
  const last = entries.filter((e) => e.pipeline === 'nightly').sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0];
  const lastMissing = missing.at(-1);
  // Never rounded up: 100 % is only for no failure at all.
  const rate = !total ? '—' : ok === total ? '100%' : `${(Math.floor((ok / total) * 1000) / 10).toFixed(1)}%`;
  return { total, ok, rate, failing: problems > 0 || last?.status === 'failure' || Boolean(lastMissing && (!last || lastMissing > day(last.timestamp))) };
}

interface HistoryDay { date: string; visits: number; automated?: Partial<Record<string, number>> | number }

/** Visits of the last `days` closed days, with the ones that look automated apart. */
export function peopleVisits(history: { days: readonly HistoryDay[] } | null, days: number): { people: number; automated: number } | null {
  const last = history?.days.slice(-days) ?? [];
  if (!last.length) return null;
  let visits = 0, automated = 0;
  for (const d of last) {
    visits += d.visits;
    automated += typeof d.automated === 'number' ? d.automated : Object.values(d.automated ?? {}).reduce<number>((s, n) => s + (n ?? 0), 0);
  }
  return { people: visits - automated, automated };
}
