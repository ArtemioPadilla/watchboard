/**
 * drawer-stories.ts — a story in the drawer for news without a topic
 * (other-news) that goes on: a proposal for the story queue, where the owner
 * decides, and a line to the private chat. No model, and nothing is created.
 *
 * A story goes on when one name (Kering, Yaoundé) is in the headlines of
 * STORY_DAYS different days, or of STORY_NEWS news, within WINDOW_DAYS. A
 * country is where things happen, not a story, and a name in a large part of
 * the drawer says nothing.
 *
 * The topic, once accepted, starts with those facts in its brief. Its first
 * events join the ones here as one happening (ingest-graph.ts), so the old
 * addresses stay and each page links the other.
 */
import { addDays } from '../../src/lib/time-window.js';
import { namesOf } from './wide-stories.js';
import type { Proposal } from './story-queue.js';

export const WINDOW_DAYS = 14;
export const STORY_DAYS = 3;
export const STORY_NEWS = 5;
export const MAX_SHARE = 0.4;

export interface DrawerEvent { id: string; date: string; title: string; tier12: number }

export function drawerStories(events: readonly DrawerEvent[], countries: ReadonlySet<string>, today: string): Proposal[] {
  const recent = events.filter((e) => e.date <= today && e.date > addDays(today, -WINDOW_DAYS)).sort((a, b) => b.date.localeCompare(a.date));
  const by = new Map<string, DrawerEvent[]>();
  for (const e of recent) for (const n of namesOf(e.title)) if (!countries.has(n)) (by.get(n) ?? by.set(n, []).get(n)!).push(e);
  const used = new Set<string>();
  const out: Proposal[] = [];
  for (const [name, news] of [...by].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
    const days = new Set(news.map((e) => e.date));
    if (days.size < STORY_DAYS && news.length < STORY_NEWS) continue;
    if (recent.length >= 10 && news.length / recent.length > MAX_SHARE) continue;
    if (news.some((e) => used.has(e.id))) continue;
    for (const e of news) used.add(e.id);
    // As the newest headline writes it.
    const said = news[0].title.match(/\p{Lu}[\p{L}'’-]+/gu)?.find((w) => namesOf(news[0].title).has(name) && w.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]s?$/, '') === name) ?? name;
    const label = said.replace(/['’]s?$/, '');
    out.push({
      slug: `${name.replace(/[^a-z0-9]+/g, '-')}-${news.at(-1)!.date.slice(0, 4)}`,
      name: label,
      topic: `${news.length} news items on ${days.size} days in Other News: ${news.slice(0, 5).map((e) => `${e.title} (${e.date})`).join('; ')}.`,
      startDate: news.at(-1)!.date,
      sighting: { at: `${news[0].date}T00:00:00Z`, source: 'drawer', ref: `drawer:${name}:${news.length}`, confidence: 0.8, tier12: news.filter((e) => e.tier12 > 0).length },
    });
  }
  return out;
}
