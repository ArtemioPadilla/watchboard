/**
 * told-stories.ts — whether a headline of the light scan tells a fact one of
 * our topics already has, and which topic has it.
 *
 * Three uses (plan 7.1). An alert "not yet verified" is pointless about
 * something the same channel gave with its sources hours before: the four
 * tankers of Hormuz went out as an alert 15 hours after the update, Starlink
 * three and a half. An alert links the topic that has the story: the three
 * about the judge of the Beirut port blast went to the 2026 war, which has
 * nothing on it, while `lebanon` had nine events. And the alerts panel links
 * the event instead of showing it as news.
 *
 * Words are weighed by how rare they are among the headlines the scan saw
 * (src/lib/coverage/cluster.ts), read by hand on the 45 alerts of 19–24 Dec
 * 2026: tests/told-stories.test.ts keeps those pairs.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { similarity, urlKey, buildPool, isMultiStory, type Pool, type HeadlineInput } from '../../src/lib/coverage/cluster.js';
import { cleanHeadline, tokens } from '../../src/lib/coverage/text.js';
import { reportedDeaths } from './telegram-relevance.js';

export interface FiledEvent {
  tracker: string;
  id: string;
  /** Day it is filed under, YYYY-MM-DD. */
  date: string;
  title: string;
  detail?: string;
  urls: string[];
}

/** Events this many days old still say which topic a story lives in. */
export const HOME_DAYS = 5;
/** An event of today or the day before is a fact already told. */
export const TOLD_DAYS = 1;

/** The events of the last `days` of every active, unfrozen topic (daily files). */
export function loadFiledEvents(trackersDir: string, slugs: Iterable<string>, days = HOME_DAYS, now: Date = new Date()): FiledEvent[] {
  const from = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const out: FiledEvent[] = [];
  for (const tracker of slugs) {
    const dir = join(trackersDir, tracker, 'data', 'events');
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(f) || f.slice(0, 10) < from) continue;
      let day: unknown;
      try { day = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { continue; }
      if (!Array.isArray(day)) continue;
      for (const e of day as { id?: unknown; title?: unknown; detail?: unknown; sources?: { url?: unknown }[] }[]) {
        if (typeof e?.id !== 'string' || typeof e.title !== 'string') continue;
        out.push({
          tracker, id: e.id, date: f.slice(0, 10), title: e.title,
          ...(typeof e.detail === 'string' ? { detail: e.detail } : {}),
          urls: (Array.isArray(e.sources) ? e.sources : []).map((s) => s?.url).filter((u): u is string => typeof u === 'string'),
        });
      }
    }
  }
  return out;
}

export interface ToldMatch { event: FiledEvent; score: number }
interface Prepared { event: FiledEvent; title: string[]; all: string[]; urls: Set<string>; deaths: number }

export interface ToldIndex {
  /** The filed event that tells the headline's fact, the `prefer`red topic's first. */
  match(cand: { title: string; url: string }, opts?: { now?: Date; days?: number; prefer?: string | null }): ToldMatch | null;
}

const daysApart = (day: string, now: Date) => Math.round((Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);

/**
 * How alike a headline and an event are, or 0 when they are not the same
 * fact. A headline against the event's title, or a post of two or three
 * sentences against the title and the text, where the share of words in
 * common is lower and their number says it.
 */
function likeness(head: string[], e: Prepared, pool: Pick<Pool, 'idf' | 'distinctiveIdf'>): number {
  const t = similarity(head, e.title, pool);
  if (t.score >= 0.6 && t.common >= 4 && (t.distinctive >= 1 || t.common >= 6)) return t.score;
  const a = similarity(head, e.all, pool);
  if (a.common >= 9 && a.distinctive >= 2 && a.score >= 0.4) return a.score;
  return 0;
}

export function buildToldIndex(events: readonly FiledEvent[], headlines: readonly { title: string; url: string }[]): ToldIndex {
  const seenAt = '2000-01-01T00:00:00Z';
  const pool = buildPool(headlines.map((h): HeadlineInput => ({ title: h.title, url: h.url, seenAt, trackers: [] })));
  const prepared: Prepared[] = events.map((event) => ({
    event,
    title: tokens(event.title),
    all: tokens(`${event.title} ${event.detail ?? ''}`),
    urls: new Set(event.urls.map((u) => urlKey(u)).filter((u): u is string => !!u)),
    deaths: reportedDeaths(event.title),
  }));
  return {
    match(cand, { now = new Date(), days = HOME_DAYS, prefer = null } = {}) {
      const live = isMultiStory(cand);
      const url = live ? null : urlKey(cand.url);
      const head = tokens(cleanHeadline(cand.title));
      const deaths = reportedDeaths(cand.title);
      let best: (ToldMatch & { own: boolean }) | null = null;
      for (const e of prepared) {
        const age = daysApart(e.event.date, now);
        if (age < -1 || age > days) continue;
        // A higher toll is news about a fact we have, not the fact again.
        const score = deaths > e.deaths && e.deaths > 0 ? 0 : url && e.urls.has(url) ? 1 : likeness(head, e, pool);
        if (!score) continue;
        const own = e.event.tracker === prefer;
        if (!best || (own !== best.own ? own : score > best.score)) best = { event: e.event, score, own };
      }
      return best && { event: best.event, score: best.score };
    },
  };
}
