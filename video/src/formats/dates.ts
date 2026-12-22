/** Date helpers shared by the judge (Node) and the compositions (browser): no imports. */
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const SHORT_ES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];

/** "2026-12-14" → "DEC 14", in Spanish "14 DIC". */
export function shortDate(iso: string, lang: 'en' | 'es' = 'en'): string {
  const m = iso.match(/^\d{4}-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const [month, day] = [Number(m[1]) - 1, Number(m[2])];
  return lang === 'es' ? `${day} ${SHORT_ES[month]}` : `${MONTHS[month].slice(0, 3).toUpperCase()} ${day}`;
}

/** Days since the Unix epoch of a YYYY-MM-DD date (UTC). */
export const dayNumber = (iso: string) => Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / 86400000;

/** Day number → "DEC 14". */
export const fmtDay = (d: number, lang: 'en' | 'es' = 'en') => shortDate(new Date(Math.round(d) * 86400000).toISOString(), lang);
