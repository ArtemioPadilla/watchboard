/**
 * Text helpers for the daily briefing pages (`src/pages/briefing/[date].astro`),
 * kept here so the type gate and vitest reach them.
 */

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "3 events across 2 trackers on Friday, May 8, 2026." — never "1 events". */
export function briefingDescription(totalEvents: number, trackerCount: number, displayDate: string): string {
  return `${plural(totalEvents, 'event', 'events')} across ${plural(trackerCount, 'tracker', 'trackers')} on ${displayDate}. Cross-tracker intelligence summary.`;
}

export interface BriefingDay { date: string; text: string; events: number }
/** A year by months, or, further back, several years: the days there are, newest first. */
export interface BriefingGroup { label: string; days: number; rows: { label: string; days: BriefingDay[] }[] }

/** The years that get a group each; before, one per decade, and one for all that came before 1900. */
const YEARS_FROM = 2000;
const DECADES_FROM = 1900;

const say = (date: string, o: Intl.DateTimeFormatOptions): string => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });

/** Every day with a page, by year and month: the index linked the last 90 of 1,872. */
export function briefingArchive(days: ReadonlyMap<string, number>): BriefingGroup[] {
  const groups = new Map<string, Map<string, BriefingDay[]>>();
  for (const [date, events] of [...days].sort(([a], [b]) => b.localeCompare(a))) {
    const year = Number(date.slice(0, 4));
    const own = year >= YEARS_FROM;
    const decade = Math.floor(year / 10) * 10;
    const label = own ? String(year) : year >= DECADES_FROM ? `${decade}–${decade + 9}` : `Before ${DECADES_FROM}`;
    const row = own ? say(date, { month: 'long' }) : String(year);
    const group = groups.get(label) ?? groups.set(label, new Map()).get(label)!;
    const text = say(date, own ? { day: 'numeric' } : { month: 'short', day: 'numeric' });
    (group.get(row) ?? group.set(row, []).get(row)!).push({ date, text, events });
  }
  return [...groups].map(([label, rows]) => ({
    label,
    days: [...rows.values()].reduce((n, r) => n + r.length, 0),
    rows: [...rows].map(([l, d]) => ({ label: l, days: d })),
  }));
}
