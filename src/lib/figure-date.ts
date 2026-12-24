/**
 * figure-date.ts — which day a figure is of, out of the text of its source.
 *
 * `lastUpdated` is the day somebody checked it: "Kenya, food insecure: 3.3M"
 * checked in October is a count of January. The two dates are shown apart.
 *
 * Pure, no imports: the videos (video/src/formats/dates.ts) use it in the browser.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MON = `(${MONTHS.join('|')})[a-z]*\\.?`;
const DATE = new RegExp(`\\b(?:(\\d{4})-(\\d{2})(?:-(\\d{2}))?|${MON}\\s+(\\d{1,2})(?!\\d)(?:,?\\s+(\\d{4}))?|(\\d{1,2})\\s+${MON}(?:\\s+(\\d{4}))?|${MON}\\s+(\\d{4}))`, 'g');
const LEADS = /\b(?:through|as of|until|to|at)\s+$/i;

interface Named { iso: string; /** After "through", "as of"…: the day the count ends. */ led: boolean; /** The text says the year. */ year: boolean }

function namedDates(text: string, year: string): Named[] {
  const found: Named[] = [];
  for (const m of text.matchAll(DATE)) {
    const mon = m[4] ?? m[8] ?? m[10];
    const own = m[1] ?? m[6] ?? m[9] ?? m[11];
    const y = own ?? year;
    const month = m[2] ?? String(MONTHS.indexOf(mon) + 1).padStart(2, '0');
    const day = m[3] ?? m[5] ?? m[7];
    if (!/^\d{4}$/.test(y) || Number(month) < 1 || Number(month) > 12 || Number(day ?? 1) < 1 || Number(day ?? 1) > 31) continue;
    found.push({ iso: `${y}-${month}${day ? `-${day.padStart(2, '0')}` : ''}`, led: LEADS.test(text.slice(0, m.index)), year: !!own });
  }
  return found;
}

/**
 * The day (or month) a KPI's figure is of, when its source line says so: the
 * date after "through", "as of" or "to", else the newest date it names. Null
 * when it names none, or only later ones than the day it was checked. The
 * record's `lastUpdated` is the day somebody verified it, not this: on
 * 2026-12-23 "17,994+ … as of DEC 21" stood under a UN count through October.
 */
export function dataDate(source: string | undefined, checked?: string): string | null {
  const found = namedDates(source ?? '', checked?.slice(0, 4) ?? '').filter((f) => !checked || f.iso <= checked.slice(0, 10));
  const best = found.some((f) => f.led) ? found.filter((f) => f.led) : found;
  return best.length ? best.map((f) => f.iso).sort().at(-1)! : null;
}

/** The newest whole day `text` names up to `today`. `anyYear`: a day without its year is one of this year's. */
export function newestDay(text: string, today: string, anyYear = false): string | null {
  return namedDates(text, today.slice(0, 4)).filter((f) => f.iso.length === 10 && f.iso <= today && (f.year || anyYear)).map((f) => f.iso).sort().at(-1) ?? null;
}

/**
 * Rows whose day of check is not earlier than the page they cite: a figure
 * taken from a page of Sep 25 was not last checked on Sep 21.
 */
export function withCheckedDay<T extends { source: string; lastUpdated?: string }>(rows: readonly T[], today: string): T[] {
  return rows.map((r) => {
    const cited = r.lastUpdated ? newestDay(r.source, today) : null;
    return cited && cited > r.lastUpdated!.slice(0, 10) ? { ...r, lastUpdated: cited } : r;
  });
}
