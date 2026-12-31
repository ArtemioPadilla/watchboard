/**
 * match.ts — does what a reader typed name this topic, person or place, and
 * how well? One rule for the filter of /topics/, the list of the map, the
 * search page and the 404 page, which had one each: "México" found 3 topics
 * in one and 8 in another, and "ICE" found every "dice".
 *
 * A word matches from its start ("migra" finds "migración"), accents and case
 * do not count, plurals do not either, and words like "de" are not looked for.
 * Pure.
 */

/** What can be found: its names in every language, words people call it by, and what it is about. */
export interface Doc {
  names: readonly string[];
  /** Words a reader uses for it that are in none of its names ("fútbol", "migra"). */
  also?: string;
  /** Subjects, places, chapters: they find it, after the ones named so. */
  about?: string;
}

const STOP = new Set(('a al ao aos as at au aux by con d da das de del der des do dos du e el em en es et for from i in is l la las le les lo los na nas no nos o of on or os ou para pela pelo por pour que sur the to um uma un una une y').split(' '));

/** Lower case, no accents: "Líbano" → "libano". */
export function fold(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[’']/g, ' ').trim();
}

export function words(text: string): string[] {
  return fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** The words of a query that say something, as they were written. "la de" → la, de, for want of others. */
export function said(query: string): string[] {
  const all = query.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const full = all.filter((w) => !STOP.has(fold(w)));
  return full.length ? full : all;
}

export const queryWords = (query: string): string[] => said(query).map(fold);

/** "guerras" → "guerra", "volcanes" → "volcan": what a word starts with in singular and plural. */
function stem(word: string): string {
  if (word.length >= 6 && word.endsWith('es')) return word.slice(0, -2);
  return word.length >= 4 && word.endsWith('s') ? word.slice(0, -1) : word;
}

const has = (list: readonly string[], word: string): boolean => list.some((w) => w.startsWith(stem(word)));

/** Said with exactly these words: "fútbol" is the World Cup before it is a federation. */
const SAID = 72;
/** The whole name and nothing else. */
export const WHOLE = 100;
const NAMED = 40;
export const CALLED = 30;
const ABOUT = 10;

/**
 * How well a query fits: 0 when a word of it is nowhere. `CALLED` or more
 * means every word is in one of its names or in what people call it.
 */
export function score(doc: Doc, query: string): number {
  const q = queryWords(query);
  if (!q.length) return 0;
  const whole = q.join(' ');
  let best = 0;
  for (const name of doc.names) {
    const n = queryWords(name);
    if (!n.length || !q.every((w) => has(n, w))) continue;
    const own = n.join(' ');
    // The whole name, then the ones that begin so, then the shortest: "Israel" before "Israel and Palestine".
    best = Math.max(best, own === whole ? WHOLE : NAMED + (own.startsWith(whole) ? 20 : 0) + Math.round((10 * q.length) / Math.max(q.length, n.length)));
  }
  if (best > SAID) return best;
  const named = doc.names.flatMap(queryWords);
  const also = words(doc.also ?? '');
  // Of two said with them, the one people think of first: September 11 is 2001 before it is Chile in 1973.
  if (q.every((w) => also.includes(w))) return SAID + (queryWords(doc.also ?? '').join(' ').startsWith(whole) ? 1 : 0);
  const about = words(doc.about ?? '');
  if (best) return best;
  let least = NAMED;
  for (const w of q) {
    const s = has(also, w) ? CALLED : has(named, w) ? CALLED : has(about, w) ? ABOUT : 0;
    if (!s) return 0;
    least = Math.min(least, s);
  }
  return least;
}

/** The ones that fit, best first; equals keep the order they came in. */
export function rank<T>(items: readonly T[], query: string, doc: (item: T) => Doc): { item: T; score: number }[] {
  return items.map((item) => ({ item, score: score(doc(item), query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
}

/** Letters to change, add, remove or swap to turn one word into the other; `max + 1` when there are more. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let [older, old] = [[] as number[], Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const swap = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? older[j - 2] + 1 : Infinity;
      row.push(Math.min(old[j] + 1, row[j - 1] + 1, old[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), swap));
    }
    [older, old] = [old, row];
  }
  return old[b.length];
}

/**
 * The word the reader may have meant, as it is written: "Netanyaho" →
 * "Netanyahu". One letter off in a short word, two in a long one; the first
 * letter is the one people get right.
 */
export function nearest(word: string, vocabulary: Iterable<string>): string | undefined {
  const w = fold(word);
  const max = w.length < 4 ? 0 : w.length < 8 ? 1 : 2;
  let found: string | undefined;
  let least = max + 1;
  if (max) for (const v of vocabulary) {
    const f = fold(v);
    if (f === w || f[0] !== w[0]) continue;
    const d = distance(w, f, max);
    if (d < least) [found, least] = [v, d];
  }
  return found;
}

/** The query with each word nobody uses changed for the nearest one, or undefined when one has none. */
export function meant(query: string, unknown: readonly string[], vocabulary: readonly string[]): string | undefined {
  let changed = false;
  const better = (query.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map((w) => {
    if (!unknown.includes(fold(w))) return w;
    const near = nearest(w, vocabulary);
    if (near) changed = true;
    return near ?? '';
  }).filter(Boolean);
  return changed && better.length ? better.join(' ') : undefined;
}
