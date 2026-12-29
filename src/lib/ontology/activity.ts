/**
 * ontology/activity.ts — how much each name of the network is in the news,
 * day by day: what the explorer draws when it looks at a few days instead of
 * at everything (WholeGraph.tsx, GraphTime.tsx).
 *
 * The build writes one file a month (`graph/explorer/activity/{YYYY-MM}.json`)
 * with the names each news item of each day carries, and one headline a day
 * for what grew the most. The browser fetches the months its window needs and
 * counts there, so a region or a single name has its own film.
 *
 * Sizes are shares of the window, never counts against another month: the
 * archive holds more news of some months than of others, and that is ours,
 * not the world's.
 *
 * Pure, and nothing at runtime but time-window.ts, so the island can import it.
 */
import { addDays, daysBetween } from '../time-window';
import type { ExplorerEvent } from './explorer';

/** The site's first day; what is older was filed later and thinly. */
export const ACTIVITY_START = '2026-03-01';

export interface ActivityMonth {
  /** What the numbers of `days` index: `e:Q30`, `t:iran-conflict`. */
  names: string[];
  /** For each day of the month, from the 1st: the names of each news item. */
  days: number[][][];
  /** Day of the month → the news that says why the name that grew the most did. */
  heads: Record<string, ExplorerEvent>;
}

export const SPANS = ['7d', '30d', 'all'] as const;
export type Span = (typeof SPANS)[number];
export const SPAN_DAYS: Record<Exclude<Span, 'all'>, number> = { '7d': 7, '30d': 30 };
/** What a window is compared with to say what grew. */
export const BASE_DAYS = 28;

/** Every day → the names of each of its news items. */
export type ActivityDays = ReadonlyMap<string, readonly string[][]>;

export const monthOf = (day: string): string => day.slice(0, 7);

export function readActivityMonth(month: string, file: ActivityMonth): Array<[day: string, items: string[][]]> {
  return file.days.map((items, i) => [`${month}-${String(i + 1).padStart(2, '0')}`, items.map((it) => it.map((n) => file.names[n]))]);
}

/** The months a window ending on `day` needs, with what it is compared against. */
export function monthsFor(day: string, span: Exclude<Span, 'all'>): string[] {
  const out: string[] = [];
  const first = addDays(day, -(SPAN_DAYS[span] + BASE_DAYS - 1));
  for (let d = first < ACTIVITY_START ? ACTIVITY_START : first; monthOf(d) <= monthOf(day); d = addDays(`${monthOf(d)}-28`, 4).slice(0, 8) + '01') out.push(monthOf(d));
  return out;
}

/** Every month from the first to the one of `day`. */
export function monthsUntil(day: string): string[] {
  const out: string[] = [];
  for (let d = ACTIVITY_START; monthOf(d) <= monthOf(day); d = `${addDays(`${monthOf(d)}-28`, 4).slice(0, 8)}01`) out.push(monthOf(d));
  return out;
}

export interface ActivityTie { a: string; b: string; n: number; s: number }
export interface Activity {
  /** News of the window that name each. */
  count: Map<string, number>;
  /** Everything counted, what a share is a share of. */
  total: number;
  ties: ActivityTie[];
}

/** A list with more names than this ties everybody to everybody and says nothing. */
const MAX_TIED = 12;

/** What the news of the window say: of all names, or only the news that name `only`; its ties are then its own, or `across` them too. */
export function windowActivity(days: ActivityDays, end: string, length: number, only?: string, across = false): Activity {
  const count = new Map<string, number>();
  const pairs = new Map<string, number>();
  let total = 0;
  for (let i = 0; i < length; i++) {
    for (const names of days.get(addDays(end, -i)) ?? []) {
      if (only && !names.includes(only)) continue;
      names.forEach((a, x) => {
        count.set(a, (count.get(a) ?? 0) + 1);
        total++;
        if (names.length > MAX_TIED && !only) return;
        for (const b of names.slice(x + 1)) {
          if (only && !across && a !== only && b !== only) continue;
          const key = a < b ? `${a}|${b}` : `${b}|${a}`;
          pairs.set(key, (pairs.get(key) ?? 0) + 1);
        }
      });
    }
  }
  const ties: ActivityTie[] = [];
  for (const [key, n] of pairs) {
    if (n < 2 && !only) continue;
    const [a, b] = key.split('|');
    ties.push({ a, b, n, s: n / Math.sqrt(count.get(a)! * count.get(b)!) });
  }
  return { count, total, ties: ties.sort((x, y) => y.n * y.s - x.n * x.s) };
}

/** News a name needs in the window to have grown, and how many times its usual share. */
export const RISE_MIN_NEWS = 5;
export const RISE_MIN_TIMES = 1.6;

/**
 * What grew the most: the names whose share of the news is well over the one
 * they had the four weeks before. Nothing while there are not two weeks to
 * compare with. A countries' list would always open with the United States;
 * against its own usual share it shows only when something happened.
 */
export function rising(days: ActivityDays, end: string, length: number, inside?: (ref: string) => boolean, limit = 5): string[] {
  const start = addDays(end, 1 - length);
  if (daysBetween(ACTIVITY_START, start) < 14) return [];
  const now = windowActivity(days, end, length);
  const before = windowActivity(days, addDays(start, -1), BASE_DAYS);
  if (!before.total) return [];
  const score = new Map<string, number>();
  for (const [ref, n] of now.count) {
    if (n < RISE_MIN_NEWS || (inside && !inside(ref))) continue;
    const times = n / now.total / (((before.count.get(ref) ?? 0) + 2) / (before.total + 20));
    if (times >= RISE_MIN_TIMES) score.set(ref, Math.min(times, 6) * n ** 0.6);
  }
  return [...score].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([ref]) => ref);
}

// ── Build ──

export interface ActivityInput {
  /** The news with a day, any order. */
  events: Array<{ event: ExplorerEvent; names: string[] }>;
  labels: (ref: string) => string[];
  asOf: string;
}

/** News a day from ACTIVITY_START to `asOf`: the bars under the drawing. */
export function dailyNews(events: ActivityInput['events'], asOf: string): number[] {
  const out = new Array<number>(daysBetween(ACTIVITY_START, asOf) + 1).fill(0);
  for (const { event: { d } } of events) if (d?.length === 10 && d >= ACTIVITY_START && d <= asOf) out[daysBetween(ACTIVITY_START, d)]++;
  return out;
}

export function buildActivity({ events, labels, asOf }: ActivityInput): Array<{ month: string; file: ActivityMonth }> {
  const days = new Map<string, string[][]>();
  const news = new Map<string, ActivityInput['events']>();
  for (const e of events) {
    const { d } = e.event;
    if (d?.length !== 10 || d < ACTIVITY_START || d > asOf || !e.names.length) continue;
    days.set(d, [...(days.get(d) ?? []), [...e.names].sort()]);
    news.set(d, [...(news.get(d) ?? []), e]);
  }

  const headline = (end: string): ExplorerEvent | undefined => {
    for (const ref of rising(days, end, 7).slice(0, 3)) {
      const said = labels(ref);
      let best: { score: number; event: ExplorerEvent } | undefined;
      for (let i = 0; i < 7; i++) for (const { event, names } of news.get(addDays(end, -i)) ?? []) {
        // One that names it: any other leaves the reader asking what it has to do with it.
        if (event.u || !event.p || (event.tier ?? 4) > 3 || !names.includes(ref) || !said.some((l) => event.ti.includes(l) || event.te?.includes(l))) continue;
        const score = Math.min(names.length, 6) * 0.2 + (event.te ? 1.5 : 0) + (event.h ? 1 : 0) - i * 0.05;
        if (!best || score > best.score) best = { score, event };
      }
      if (best) return best.event;
    }
    return undefined;
  };

  return monthsUntil(asOf).map((month) => {
    const names: string[] = [];
    const at = new Map<string, number>();
    const file: ActivityMonth = { names, days: [], heads: {} };
    for (let d = `${month}-01`; monthOf(d) === month && d <= asOf; d = addDays(d, 1)) {
      file.days.push((days.get(d) ?? []).map((item) => item.map((ref) => {
        if (!at.has(ref)) at.set(ref, names.push(ref) - 1);
        return at.get(ref)!;
      })));
      const head = headline(d);
      if (head) file.heads[String(Number(d.slice(8)))] = head;
    }
    return { month, file };
  });
}
