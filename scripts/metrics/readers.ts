/**
 * readers.ts — who really read, and what (plan T6, #527). Pure.
 *
 * traffic.json counts sessions, and one in four of the last 30 days behaved
 * like a program (AUTOMATED_RULE in traffic-history-core.ts). What gets
 * translated, sourced and re-verified first follows what people read, so it
 * needs the other count: visits that did something — a second page, a click,
 * a scroll — and are not part of a crawler fleet. A person who read one screen
 * without touching the page is left out, so it is a floor.
 *
 * The block rides in traffic-history.json and is rebuilt on every run;
 * scripts/lib/topic-readers.ts is how the rest of the repo reads it.
 */
import { classifyPath } from './traffic-core';
import { isoDay, startOfDay, type Visit } from './traffic-history-core';

const DAY = 86_400_000;
export const READERS_DAYS = 30;
export const READ_RULE = 'a visit that opened a second page, clicked or scrolled, and is not likely automated. Somebody who read one screen without touching the page is not counted, so it is a floor.';

export interface TopicReaders { slug: string; visits: number; read: number }
/** Not used by any rule: it shows which countries send visits that read nothing (China and Singapore were a third of the sessions on 2026-12-22). */
export interface CountryReaders { country: string; visits: number; automated: number; read: number }
/** Of the people whose first visit fell in a 30-day window that closed `days` ago, how many were back on a later day within `days`. */
export interface Returning { days: number; people: number; back: number }

export interface ReadersBlock {
  from: string;
  /** Exclusive. */
  to: string;
  rule: string;
  visits: number;
  automated: number;
  read: number;
  returning: Returning[];
  /** The ten with most visits. */
  countries: CountryReaders[];
  /** Topics with a visit to any of their pages, the most read first. */
  topics: TopicReaders[];
}

export const didSomething = (v: Pick<Visit, 'pageviews' | 'clicks' | 'scroll'>): boolean => v.pageviews > 1 || v.clicks > 0 || v.scroll > 0;

export function returningPeople(visits: readonly Visit[], automated: ReadonlySet<Visit>, now: Date, days: number): Returning {
  const byPerson = new Map<string, string[]>();
  for (const v of visits) if (v.person && !automated.has(v)) byPerson.set(v.person, [...(byPerson.get(v.person) ?? []), v.day]);
  const until = startOfDay(now) - days * DAY;
  const [from, to] = [isoDay(until - READERS_DAYS * DAY), isoDay(until)];
  const out: Returning = { days, people: 0, back: 0 };
  for (const seen of byPerson.values()) {
    const first = seen.reduce((a, b) => (a < b ? a : b));
    if (first < from || first >= to) continue;
    out.people++;
    const limit = isoDay(Date.parse(first) + days * DAY);
    if (seen.some((d) => d > first && d <= limit)) out.back++;
  }
  return out;
}

export function readersBlock(visits: readonly Visit[], automated: ReadonlySet<Visit>, slugs: ReadonlySet<string>, now: Date): ReadersBlock {
  const to = isoDay(startOfDay(now));
  const from = isoDay(startOfDay(now) - READERS_DAYS * DAY);
  const recent = visits.filter((v) => v.day >= from && v.day < to);
  const topics = new Map<string, TopicReaders>();
  const countries = new Map<string, CountryReaders>();
  let read = 0;
  for (const v of recent) {
    const reads = !automated.has(v) && didSomething(v);
    if (reads) read++;
    const c = countries.get(v.country) ?? { country: v.country || 'unknown', visits: 0, automated: 0, read: 0 };
    c.visits++;
    if (automated.has(v)) c.automated++;
    if (reads) c.read++;
    countries.set(v.country, c);
    for (const slug of new Set(v.paths.map((p) => classifyPath(p, slugs).tracker))) {
      if (!slug) continue;
      const t = topics.get(slug) ?? { slug, visits: 0, read: 0 };
      t.visits++;
      if (reads) t.read++;
      topics.set(slug, t);
    }
  }
  return {
    from, to, rule: READ_RULE,
    visits: recent.length,
    automated: recent.filter((v) => automated.has(v)).length,
    read,
    returning: [7, 30].map((d) => returningPeople(visits, automated, now, d)),
    countries: [...countries.values()].sort((a, b) => b.visits - a.visits || a.country.localeCompare(b.country)).slice(0, 10),
    topics: [...topics.values()].sort((a, b) => b.read - a.read || b.visits - a.visits || a.slug.localeCompare(b.slug)),
  };
}

/** For the Monday note. */
export function readersLine(r: ReadersBlock | undefined): string {
  if (!r) return 'Readers: not collected yet.';
  const back = r.returning.map((x) => `${x.back} of ${x.people} within ${x.days} days`).join(', ');
  const top = r.topics.filter((t) => t.read > 0).slice(0, 5).map((t) => `${t.slug} ${t.read}`).join(', ');
  return `Readers, ${READERS_DAYS} days: ${r.read} of ${r.visits} visits did something (${r.automated} look automated). Came back: ${back}. Most read: ${top || 'none'}.`;
}
