/** Date helpers shared by the judge (Node) and the compositions (browser): no imports. */
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-12-14" → "DEC 14". */
export function shortDate(iso: string): string {
  const m = iso.match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `${MONTHS[Number(m[1]) - 1].slice(0, 3).toUpperCase()} ${Number(m[2])}` : iso;
}

/** Days since the Unix epoch of a YYYY-MM-DD date (UTC). */
export const dayNumber = (iso: string) => Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / 86400000;

/** Day number → "DEC 14". */
export const fmtDay = (d: number) => new Date(Math.round(d) * 86400000).toLocaleDateString('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'}).toUpperCase();
