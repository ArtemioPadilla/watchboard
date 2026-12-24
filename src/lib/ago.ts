/**
 * ago.ts — how long ago, the way a person says it: "yesterday" is the day
 * before on the reader's calendar, not "24 to 47 hours" (a topic updated on
 * Wednesday evening said "yesterday" on Friday morning). Never "just now": the
 * time beside a topic is its last update, not that of the story it shows.
 */
export type Ago =
  | { unit: 'minutes' | 'hours' | 'days'; n: number }
  | { unit: 'yesterday' };

const HOUR = 3_600_000;
/** Something of last night is still "8 hours ago" the next morning. */
const HOURS_ACROSS_MIDNIGHT = 12;

/** Midnights between two moments on the reader's calendar. */
export function calendarDays(then: number, now: number): number {
  const day = (ms: number): number => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  return Math.round((day(now) - day(then)) / 86_400_000);
}

export function ago(then: number, now: number): Ago {
  const diff = Math.max(0, now - then);
  if (diff < HOUR) return { unit: 'minutes', n: Math.max(1, Math.floor(diff / 60_000)) };
  const days = calendarDays(then, now);
  if (days === 0 || diff < HOURS_ACROSS_MIDNIGHT * HOUR) return { unit: 'hours', n: Math.floor(diff / HOUR) };
  return days === 1 ? { unit: 'yesterday' } : { unit: 'days', n: days };
}

/**
 * Hours after which a topic is said to be outdated: twice what it usually
 * takes to be reviewed, and never before three days. A topic reviewed every
 * seven days is not late after thirty hours.
 */
export function overdueHours(intervalDays = 1): number {
  return Math.max(3, 2 * intervalDays) * 24;
}
