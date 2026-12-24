/**
 * date-conflicts.ts — the same fact told with another date in another topic
 * (plan 1.5). In December 2026 of the pairs this finds one in four was a
 * mistake: a reader who opened two topics got two days for one coup.
 *
 * Offline, by words: two titles that say the same (`titleSimilarity`: at least
 * MIN_SHARED words in common, MIN_OVERLAP of the shorter title, no figure that
 * disagrees), at least one of those words rare in the corpus, and dates that
 * cannot be the same day. Two facts can look alike (this year's summit and
 * last year's, two strikes on one city), so a pair is a warning until a person
 * reads it; `date-pairs-read.json` keeps the ones that tell two facts.
 *
 * Pure. `scripts/validate-tracker-data.ts` reports them.
 */
import { dateBounds } from '../../src/lib/chapters';
import { titleSimilarity, titleTokens } from './event-lint';

export interface DatedEvent { tracker: string; id: string; year: string; title: string }
export interface DateConflict { a: DatedEvent; b: DatedEvent; days: number }

export const MIN_SHARED = 3;
export const MIN_OVERLAP = 0.5;
export const MIN_AGREEMENT = 0.42;
/** A word in more titles than this is no sign of one fact ("president", "attack"). */
export const RARE_MAX = 40;
/** Dates further apart are another year's edition, not a slip. */
export const MAX_DAYS = 400;

const dayNumber = (n: number): number => {
  const y = Math.floor(n / 10000);
  const at = new Date(0);
  at.setUTCFullYear(y, (Math.floor(n / 100) % 100) - 1, n % 100);
  return Math.round(at.getTime() / 86_400_000);
};

/** Days between two dates that cannot be the same; 0 when they can (or one is no date). */
export function daysApart(a: string, b: string): number {
  const [x, y] = [dateBounds(a), dateBounds(b)];
  if (!x || !y || x.from < 10_000_000 || y.from < 10_000_000 || (x.from <= y.to && y.from <= x.to)) return 0;
  return x.from > y.to ? dayNumber(x.from) - dayNumber(y.to) : dayNumber(y.from) - dayNumber(x.to);
}

export const pairKey = (a: Pick<DatedEvent, 'tracker' | 'id'>, b: Pick<DatedEvent, 'tracker' | 'id'>): string =>
  [`${a.tracker}/${a.id}`, `${b.tracker}/${b.id}`].sort().join('|');

export function dateConflicts(events: readonly DatedEvent[], read: ReadonlySet<string> = new Set()): DateConflict[] {
  const byWord = new Map<string, number[]>();
  events.forEach((e, i) => {
    for (const w of titleTokens(e.title)) if (!/^\d/.test(w)) { const l = byWord.get(w); if (l) l.push(i); else byWord.set(w, [i]); }
  });
  /** Share of what the two titles say that they both say, a rare word weighing more than a common one. */
  const agreement = (a: string, b: string): number => {
    const [ta, tb] = [titleTokens(a), titleTokens(b)];
    let both = 0;
    let all = 0;
    for (const w of new Set([...ta, ...tb])) {
      if (/^\d/.test(w)) continue;
      const weight = Math.log(events.length / (byWord.get(w)?.length ?? 1));
      all += weight;
      if (ta.has(w) && tb.has(w)) both += weight;
    }
    return all ? both / all : 0;
  };
  const seen = new Set<string>();
  const out: DateConflict[] = [];
  for (const list of byWord.values()) {
    if (list.length > RARE_MAX) continue;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const [a, b] = [events[list[i]], events[list[j]]];
      if (a.tracker === b.tracker) continue;
      const key = pairKey(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      // A day each way is the time zone of whoever told it.
      const days = daysApart(a.year, b.year);
      if (days <= 1 || days > MAX_DAYS || read.has(key)) continue;
      const s = titleSimilarity(a.title, b.title);
      if (s.conflictingQuantities || s.shared < MIN_SHARED || s.overlap < MIN_OVERLAP) continue;
      if (agreement(a.title, b.title) < MIN_AGREEMENT) continue;
      out.push({ a, b, days });
    }
  }
  return out.sort((p, q) => q.days - p.days || pairKey(p.a, p.b).localeCompare(pairKey(q.a, q.b)));
}
