/**
 * breaking-feed.ts — which alerts the home page and /today/ show under "Last
 * hours" (src/lib/breaking-live.ts draws them). Pure. Stricter than the alert
 * list: a major outlet's own headline of something that happened, in English or
 * Spanish, one per topic, the stories most outlets tell first. Spanish pages get
 * a Spanish headline when the topic has one. `talk`: what five major outlets tell
 * and no topic's words match; it has no topic to name. `outletsOf`: how
 * many of them tell a headline's story, for the ones of big-stories.ts.
 */
import type { AlertEntry } from '../../src/lib/alerts-file';
import { severityRank } from '../../src/lib/alert-severity.js';
import { BREAKING_HOURS, BREAKING_MAX, type BreakingFeed, type BreakingItem } from '../../src/lib/breaking-live.js';
import { headlineLang, publisherOf } from './alert-format.js';
import type { Candidate } from '../hourly-types';
import type { TalkStory } from './wide-stories';
import { isPiece, refersBack } from './alert-worthiness.js';
import { cleanHeadline, tokens } from '../../src/lib/coverage/text.js';

/** Words two headlines share to be one news told in two topics (Gaza, Israel-Palestine). */
const SAME_NEWS = 4;

/** A post of several sentences: the first one. */
const firstSentence = (title: string): string => (title.length <= 140 ? title : title.split(/(?<=[\p{Ll}\d"”)][.!?])\s+(?=\p{Lu})/u)[0]);

export function breakingFeed(
  entries: readonly AlertEntry[],
  outletsOf: ReadonlyMap<string, number>,
  name: (slug: string) => Record<string, string> | undefined,
  now: Date,
  talk: readonly TalkStory[] = [],
  eventOf: (c: Candidate) => string | null = () => null,
): BreakingFeed {
  const from = now.getTime() - BREAKING_HOURS * 3_600_000;
  const rows = entries.flatMap((e) => {
    if (!e.tracker || !(Date.parse(e.timestamp) > from) || severityRank(e.severity) > severityRank('high') || refersBack(e.title) || isPiece(e.title)) return [];
    const p = publisherOf({ title: e.title, url: e.url, source: e.source, sourceTier: e.sourceTier ?? undefined } as Parameters<typeof publisherOf>[0]);
    const lang = headlineLang({ title: e.title, source: e.source });
    const topic = name(e.tracker);
    if (p.tier > 2 || !lang || !topic) return [];
    const item: BreakingItem = { title: firstSentence(e.title), lang, url: e.url, source: p.name, at: e.timestamp, tracker: e.tracker, topic, ...(e.eventPath ? { eventPath: e.eventPath } : {}) };
    return [{ item, outlets: outletsOf.get(e.url) ?? 0, group: e.tracker }];
  });
  for (const s of talk) {
    if (!(Date.parse(s.since) > from)) continue;
    const eventPath = s.items.map(eventOf).find(Boolean);
    const told = new Set<string>();
    for (const c of s.items) {
      const title = cleanHeadline(c.title);
      const lang = headlineLang(c);
      const p = publisherOf(c);
      if (!lang || told.has(lang) || p.tier > 2 || isPiece(title) || refersBack(title)) continue;
      told.add(lang);
      rows.push({ item: { title: firstSentence(title), lang, url: c.url, source: p.name, at: c.timestamp, ...(eventPath ? { eventPath } : {}) }, outlets: s.outlets, group: s.items[0].url });
    }
  }
  rows.sort((a, b) => b.outlets - a.outlets || b.item.at.localeCompare(a.item.at));
  const words = new Map(rows.map((r) => [r, new Set(tokens(r.item.title))]));
  const sameNews = (a: (typeof rows)[number], b: (typeof rows)[number]): boolean =>
    Boolean(a.item.eventPath && a.item.eventPath === b.item.eventPath) || [...words.get(a)!].filter((w) => words.get(b)!.has(w)).length >= SAME_NEWS;
  const pick = (list: typeof rows): typeof rows => {
    const kept: typeof rows = [];
    for (const r of list) {
      if (kept.length >= BREAKING_MAX) break;
      const taken = new Set(kept.map((k) => k.group));
      if (!taken.has(r.group) && !rows.some((x) => taken.has(x.group) && sameNews(x, r))) kept.push(r);
    }
    return kept;
  };
  const en = pick(rows.filter((r) => r.item.lang === 'en')).map((r) => r.item);
  const es = pick(rows).map((k) => (k.item.lang === 'es' ? k : rows.find((r) => r.group === k.group && r.item.lang === 'es') ?? k).item);
  return { en, es };
}
