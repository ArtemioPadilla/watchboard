/** Small layout rules of the brief: the "also this week" card's timing, a KPI's source line. Pure, so the tests read it without the composition's fonts. */

/** Seconds between its rows, and what one row needs on screen to be read. */
export const ALSO_STEP = 1.4;
export const ALSO_READ = 3;

/** When the card arrives (after the push-in) and how many rows there is time to read; null when not even one. */
export function elsewhereTiming(n: number, secondAt: number, end: number): { t0: number; rows: number } | null {
  const t0 = secondAt + 1.2;
  const rows = Math.min(n, 1 + Math.floor((end - 0.55 - t0 - ALSO_READ) / ALSO_STEP));
  return rows >= 1 ? { t0, rows } : null;
}

/** Width of one character of the 22 px mono line under a KPI's label. */
const MONO_22 = 13.3;

/**
 * A KPI's source and date on the one line there is room for: the source
 * without its parentheses, else only the date. Two lines pushed the story's
 * own source under the apps' buttons (every brief with a KPI until 2026-12-22).
 */
export function kpiMeta(source: string | undefined, asOf: string | undefined, width: number): string {
  const short = source?.replace(/\s*\([^)]*\)/g, '').trim();
  const fits = (x: string) => x.length * MONO_22 <= width;
  const both = [short, asOf].filter(Boolean).join(' · ');
  return fits(both) ? both : asOf ?? (short && fits(short) ? short : '');
}

/** How much the row above a headline shrinks to stay on one line: 28 px JetBrains Mono is 16.8 px a character plus 2 of spacing. */
export const kickerScale = (left: string, right: string | undefined, width: number): number =>
  Math.max(0.65, Math.min(1, (width - 14 - (right ? 48 : 16)) / ((left.length + (right?.length ?? 0)) * 18.8)));
