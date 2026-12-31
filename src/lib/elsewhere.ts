/**
 * elsewhere.ts — what other topics say of the name a topic is about. Israel's
 * own topic had 12 news items of a month in which 108 of other topics had
 * Israel in the headline, and its page said nothing of them (Dec 2026).
 *
 * Three rules keep it from flooding: only what has the name in its headline,
 * or is of the last days and of a topic about that country's public life;
 * a fact told by several topics, or by this one too, once; and each row says
 * whose it is. Pure; elsewhere-node.ts reads the corpus.
 */
import { sameStory, titleWords } from './latest-events';

export const ELSEWHERE_DAYS = 60;
/** Mexico's page was a week old while its own topics told of the day before without saying "Mexico" (30 Dec 2026). */
export const HOME_DAYS = 7;
export const ELSEWHERE_MAX = 20;
export const ELSEWHERE_SHOWN = 5;

export interface ElsewhereEvent {
  tracker: string;
  id: string;
  date: string | null;
  title: string;
  titleEs?: string;
  urls?: string[];
  tier: number | null;
  unverified?: boolean;
  happening?: string;
}
export interface ElsewhereRow { event: ElsewhereEvent; /** Every topic that tells it, the one of `event` first. */ topics: string[] }

/** Days between a topic's own last update and what other topics tell of it from which the page says so at the top. */
export const FRESHER_BY_DAYS = 2;
/** The day of the newest thing told elsewhere, when the topic itself is behind: Mexico read "updated 8 days ago" over news of the day before (31 Dec 2026). */
export function fresherElsewhere(rows: readonly ElsewhereRow[], lastUpdated: string | undefined): string | undefined {
  const newest = rows.map((r) => r.event.date ?? '').sort().at(-1);
  const own = lastUpdated?.slice(0, 10);
  return newest && own && Date.parse(newest) - Date.parse(own) >= FRESHER_BY_DAYS * 864e5 ? newest : undefined;
}

/** Names of three letters or fewer count as written: "US" is a country, "us" is not. */
export function namesIt(names: readonly string[]): (title: string) => boolean {
  const usable = [...new Set(names)].filter((n) => n.length >= 2 && /^\p{Lu}/u.test(n)).sort((a, b) => b.length - a.length);
  if (!usable.length) return () => false;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${usable.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'u');
  return (title) => re.test(title);
}

const near = (a: string, b: string): boolean => Math.abs(Date.parse(a) - Date.parse(b)) <= 864e5;

/**
 * The rows, newest first. `others` are the events of other topics that name
 * the entity; `own` the topic's. `home`: the topics of the same country's
 * public life, whose last days (`homeSince`) are its news whatever they name.
 */
export function elsewhere({ own, others, named, since, until, home, homeSince = '9999' }: { home?: ReadonlySet<string>; homeSince?: string; own: readonly ElsewhereEvent[]; others: readonly ElsewhereEvent[]; named: (title: string) => boolean; since: string; until: string }): ElsewhereRow[] {
  const inside = (e: ElsewhereEvent): e is ElsewhereEvent & { date: string } => !!e.date && e.date.length === 10 && e.date >= since && e.date <= until;
  type Known = { words: Set<string>; date: string; happening?: string; urls: string[]; row?: ElsewhereRow };
  const known: Known[] = own.filter(inside).map((e) => ({ words: titleWords(e.title), date: e.date, happening: e.happening, urls: e.urls ?? [] }));
  const rows: ElsewhereRow[] = [];
  // The best sourced telling speaks for the others.
  const list = others.filter((e) => inside(e) && !e.unverified && (named(e.title) || (home?.has(e.tracker) && e.date! >= homeSince))) as Array<ElsewhereEvent & { date: string }>;
  list.sort((a, b) => (a.tier ?? 9) - (b.tier ?? 9) || b.date.localeCompare(a.date) || a.tracker.localeCompare(b.tracker) || a.id.localeCompare(b.id));
  for (const event of list) {
    const words = titleWords(event.title);
    const had = known.find((k) => (event.happening && k.happening === event.happening) || (near(k.date, event.date) && (k.urls.some((u) => event.urls?.includes(u)) || sameStory(k.words, words))));
    if (had) {
      if (had.row && !had.row.topics.includes(event.tracker)) had.row.topics.push(event.tracker);
      continue;
    }
    const row = { event, topics: [event.tracker] };
    rows.push(row);
    known.push({ words, date: event.date, happening: event.happening, urls: event.urls ?? [], row });
  }
  return rows.sort((a, b) => b.event.date!.localeCompare(a.event.date!) || (a.event.tier ?? 9) - (b.event.tier ?? 9)).slice(0, ELSEWHERE_MAX);
}
