/**
 * newest-first.ts — in the page of a country that is still followed, today
 * before its ancient history. Egypt opened "Who is who" with Narmer and had
 * its president 13th of 23, behind "Show 17 more"; "What is disputed" began
 * with the pyramids and "Human toll" with the battle of Qadesh.
 *
 * Pure. The year is read out of what each row says of itself.
 */
const NOW = 9999;
const ANCIENT = /\b\d[\d,]*\s*(?:BCE|BC\b|a\. ?C\.|av\. J)/;
/** "(2014–present)", "(2017–)", "since Oct 2024": still so. */
const STILL = /\d{4}\s*[–-]\s*(?:presente?|présent|hoy|hoje|today|\))|\b(?:since|desde|depuis) (?:[A-Z][a-z]+ )?\d{4}\b|\bongoing\b/i;

/** The last year a text speaks of; undefined when it names none. */
export function latestYear(text: string): number | undefined {
  if (STILL.test(text)) return NOW;
  const modern = text.replace(/~?\d[\d,.]*(?:\s*[–-]\s*\d[\d,.]*)?\s*(?:BCE|BC\b|a\. ?C\.|av\. J)/g, ' ');
  const years = [...modern.matchAll(/(?<![\d,.$€£])([1-9]\d{3})(?![\d%]|[,.]\d)/g)].map((m) => Number(m[1])).filter((y) => y >= 1000 && y <= 2100);
  const early = [...modern.matchAll(/(?<![\d,.])(\d{3})(?=\s*(?:CE|AD)\b)/g)].map((m) => Number(m[1]));
  if (years.length + early.length) return Math.max(...years, ...early);
  return ANCIENT.test(text) ? -1 : undefined;
}

/** Newest first; rows with no year keep their order, after the dated ones of the last thousand years. */
function byYear<T>(rows: readonly T[], year: (row: T) => number | undefined): T[] {
  return rows.map((row, i) => ({ row, i, y: year(row) ?? 1000 })).sort((a, b) => b.y - a.y || a.i - b.i).map(({ row }) => row);
}

export const peopleNewestFirst = <T extends { role: string }>(rows: readonly T[]): T[] => byYear(rows, (r) => latestYear(r.role));
export const tollNewestFirst = <T extends { category: string }>(rows: readonly T[]): T[] => byYear(rows, (r) => latestYear(r.category));
/** By the year in the question; without one, an answer that argues about years BCE is about them. */
export const claimsNewestFirst = <T extends { question: string; sideA: { text: string }; sideB: { text: string }; resolution: string }>(rows: readonly T[]): T[] =>
  byYear(rows, (r) => latestYear(r.question) ?? (ANCIENT.test(`${r.sideA.text} ${r.sideB.text} ${r.resolution}`) ? -1 : latestYear(r.resolution)));
