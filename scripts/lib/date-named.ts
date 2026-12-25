/** date-named.ts — does a text name this day (or month)? For the dates ahead (scripts/settle-upcoming.ts) and for old pages (scripts/settle-published.ts). */
const MONTHS: Record<number, string> = {
  1: 'jan(?:uary)?|enero|janvier|janeiro|gennaio|januar', 2: 'feb(?:ruary)?|febrero|février|fevereiro|febbraio|februar',
  3: 'mar(?:ch)?|marzo|mars|março|märz', 4: 'apr(?:il)?|abril|avril|aprile', 5: 'may|mayo|mai|maio|maggio',
  6: 'june?|junio|juin|junho|giugno|juni', 7: 'july?|julio|juillet|julho|luglio|juli', 8: 'aug(?:ust)?|agosto|août',
  9: 'sept?(?:ember)?|septiembre|septembre|setembro|settembre', 10: 'oct(?:ober)?|octubre|octobre|outubro|ottobre|oktober',
  11: 'nov(?:ember)?|noviembre|novembre|novembro', 12: 'dec(?:ember)?|diciembre|décembre|dezembro|dicembre|dezember',
};

/** `date` is YYYY-MM-DD or YYYY-MM. A bare month counts only with its year: "in May" says nothing about which. */
export function namesDate(text: string, date: string): boolean {
  const [y, m, d] = date.split('-').map(Number);
  const month = `(?:${MONTHS[m]})\\.?`;
  const B = '(?<![\\p{L}\\p{N}])';
  const E = '(?![\\p{L}\\p{N}])';
  const has = (re: string): boolean => new RegExp(re, 'iu').test(text);
  if (!d) return has(`${B}${month},?\\s+(?:de\\s+)?${y}${E}`);
  const day = `0?${d}(?:st|nd|rd|th|er|º|\\.)?`;
  // "24–26 December", "Dec 24-26": both ends of a range are named.
  const from = `(?:\\d{1,2}(?:st|nd|rd|th)?\\s*(?:-|–|—|to|and|al|y|a|au|et|e)\\s*)?`;
  const to = `(?:\\s*(?:-|–|—|to|and|al|y|a|au|et|e|,)\\s*\\d{1,2}(?:st|nd|rd|th)?)*`;
  return has(`${B}${month}\\s+(?:the\\s+)?${from}${day}${E}`)
    || has(`${B}${day}${to}\\s+(?:de\\s+|of\\s+)?${month}${E}`)
    || has(`(?<!\\d)${y}-0?${m}-0?${d}(?!\\d)`)
    || has(`(?<!\\d)0?${d}[./]0?${m}[./]${y}(?!\\d)`)
    || has(`(?<!\\d)0?${m}/0?${d}/${y}(?!\\d)`);
}

/**
 * Did a page that came out on `published` announce `date`? With the year in the
 * same sentence, or without it when the next such day after the page is this one:
 * "on May 11" in a page of May 12, 2025 is not May 11, 2026.
 */
export function announces(text: string, date: string, published: string): boolean {
  const days = (Date.parse(date) - Date.parse(published)) / 86_400_000;
  if (days <= 0) return false;
  const year = date.slice(0, 4);
  return text.split(/(?<=[.!?])\s+|\n/).some((s) => {
    const years: string[] = s.match(/\b(?:19|20)\d{2}\b/g) ?? [];
    return (years.includes(year) || (!years.length && days <= 300)) && namesDate(s, date);
  });
}
