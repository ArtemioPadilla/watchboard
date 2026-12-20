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
