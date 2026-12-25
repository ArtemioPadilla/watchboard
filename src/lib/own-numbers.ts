/**
 * own-numbers.ts — the numbers of a text already in the reader's language.
 *
 * French separates the thousands with a space, and a common one lets the line
 * end inside the figure: "près de 13" / "000 nomades" (6 of 26 figures of
 * /fr/sahel-insurgency/ on a phone, 24 Dec 2026). The narrow no-break space
 * (U+202F) is the one French typography asks for, also before a % sign.
 *
 * Pure.
 */
const GROUPS = /(?<![\d.,])\d{1,3}(?: \d{3})+(?!\d)/g;

export function ownNumbers(text: string, locale: string): string {
  if (locale !== 'fr' || !/\d /.test(text)) return text;
  return text.replace(GROUPS, (m) => m.replace(/ /g, '\u202f')).replace(/(?<=\d) (?=%)/g, '\u202f');
}

/** The same, on every string of a translated data file. */
export function withOwnNumbers<T>(data: T, locale: string): T {
  if (locale !== 'fr') return data;
  const walk = (v: unknown): unknown => typeof v === 'string' ? ownNumbers(v, locale)
    : Array.isArray(v) ? v.map(walk)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v;
  return walk(data) as T;
}
