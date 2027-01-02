import type { FlatEvent } from './timeline-utils';

/**
 * Most events the topic page lists under "What changed" (topic-view.ts); all
 * of them are ~2 MB of HTML on /iran-conflict/ (review 2026-12 F-01).
 */
export const LATEST_EVENTS_LIMIT = 20;

export const titleWords = (title: string): Set<string> => new Set(title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z]{4,}|\d[\d,.]*/g) ?? []);

/** Two titles of one day or the next that tell the same: most words of the shorter one, and no figure that disagrees. */
export function sameStory(a: Set<string>, b: Set<string>): boolean {
  const figures = (s: Set<string>) => [...s].filter((w) => /^\d/.test(w));
  const [fa, fb] = [figures(a), figures(b)];
  if (fa.length && fb.length && !fa.some((f) => b.has(f))) return false;
  const shared = [...a].filter((w) => b.has(w)).length;
  return shared >= 3 && shared / Math.min(a.size, b.size) >= 0.6;
}

/**
 * The events without the ones told twice: an agent files a fact in the day's
 * file and again, shorter, in the topic's history. The day's stays (it comes
 * last in a topic's events and has the sources).
 */
export function withoutRepeats(events: readonly FlatEvent[]): FlatEvent[] {
  const kept = new Map<string, { ev: FlatEvent; words: Set<string> }[]>();
  const next = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const dropped = new Set<FlatEvent>();
  for (const ev of events) {
    const own = titleWords(ev.title);
    for (const day of [ev.resolvedDate, next(ev.resolvedDate, -1), next(ev.resolvedDate, 1)]) {
      const list = kept.get(day);
      const at = list?.findIndex((k) => sameStory(k.words, own)) ?? -1;
      if (at >= 0) { dropped.add(list![at].ev); list!.splice(at, 1); }
    }
    kept.set(ev.resolvedDate, [...(kept.get(ev.resolvedDate) ?? []), { ev, words: own }]);
  }
  return events.filter((ev) => !dropped.has(ev));
}

/**
 * The ids `withoutRepeats` keeps of the English events, for the pages in other
 * languages: read by their translated titles two tellings of a fact looked
 * different, each language listed another 20 and a story of last week came up
 * as new to whoever changed language (31 Dec 2026).
 */
export const keptOf = (english: readonly FlatEvent[]): Set<string> => new Set(withoutRepeats(english).map((e) => e.id));

/** The newest `limit` events, newest first (a stable sort, by `resolvedDate` descending). */
export function selectLatestEvents(events: readonly FlatEvent[], limit = LATEST_EVENTS_LIMIT, kept?: ReadonlySet<string>): FlatEvent[] {
  return (kept ? events.filter((e) => kept.has(e.id)) : withoutRepeats(events))
    .sort((a, b) => b.resolvedDate.localeCompare(a.resolvedDate))
    .slice(0, limit);
}
