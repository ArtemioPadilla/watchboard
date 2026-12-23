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

const MON = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?';
const DATE = new RegExp(`\\b(?:(\\d{4})-(\\d{2})(?:-(\\d{2}))?|${MON}\\s+(\\d{1,2})(?!\\d)(?:,?\\s+(\\d{4}))?|(\\d{1,2})\\s+${MON}(?:\\s+(\\d{4}))?|${MON}\\s+(\\d{4}))`, 'g');
const LEADS = /\b(?:through|as of|until|to|at)\s+$/i;

/**
 * The day (or month) a KPI's figure is of, when its source line says so: the
 * date after "through", "as of" or "to", else the newest date it names. Null
 * when it names none, or only later ones than the day it was checked. The
 * record's `lastUpdated` is the day somebody verified it, not this: on
 * 2026-12-23 "17,994+ … as of DEC 21" stood under a UN count through October.
 */
export function dataDate(source: string | undefined, checked?: string): string | null {
  const year = checked?.slice(0, 4) ?? '';
  const found: { iso: string; led: boolean }[] = [];
  for (const m of (source ?? '').matchAll(DATE)) {
    const mon = m[4] ?? m[8] ?? m[10];
    const y = m[1] ?? m[6] ?? m[9] ?? m[11] ?? year;
    const month = m[2] ?? String(MONTHS.findIndex((x) => x.startsWith(mon)) + 1).padStart(2, '0');
    const day = m[3] ?? m[5] ?? m[7];
    if (!/^\d{4}$/.test(y) || Number(month) < 1 || Number(month) > 12 || Number(day ?? 1) < 1 || Number(day ?? 1) > 31) continue;
    const iso = `${y}-${month}${day ? `-${day.padStart(2, '0')}` : ''}`;
    if (checked && iso > checked.slice(0, 10)) continue;
    found.push({ iso, led: LEADS.test(source!.slice(0, m.index)) });
  }
  const best = found.some((f) => f.led) ? found.filter((f) => f.led) : found;
  return best.length ? best.map((f) => f.iso).sort().at(-1)! : null;
}

/** A data date as shown beside its figure: "DEC 20"; "OCT 2026" for a month, or for a day of another year than `now`. */
export function dataDay(iso: string, now: string): string {
  if (iso.length > 7 && iso.slice(0, 4) === now.slice(0, 4)) return shortDate(iso);
  return `${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3).toUpperCase()} ${iso.slice(0, 4)}`;
}
