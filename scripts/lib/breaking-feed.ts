/**
 * breaking-feed.ts — which alerts the home page and /today/ show under "Last
 * hours" (src/lib/breaking-live.ts draws them). Pure. Stricter than the alert
 * list: a major outlet's own headline of something that happened, in English or
 * Spanish, one per topic, the stories most outlets tell first. Spanish pages get
 * a Spanish headline when the topic has one.
 */
import type { AlertEntry } from '../../src/lib/alerts-file';
import { severityRank } from '../../src/lib/alert-severity.js';
import { BREAKING_HOURS, BREAKING_MAX, type BreakingFeed, type BreakingItem } from '../../src/lib/breaking-live.js';
import { headlineLang, publisherOf } from './alert-format.js';
import { refersBack } from './alert-worthiness.js';
import { tokens } from '../../src/lib/coverage/text.js';

/** A report on it, not the news: "CNN's Patrick Oppmann takes an up-close look at…", "When Russia launched…". */
const PIECE = /^(?:when|why|how|what|inside|watch|cómo|por qué|cuándo|qué)\s|^\S+['’]s \p{Lu}\p{L}+ \p{Lu}\p{L}+ \p{Ll}|\b(?:up-close|close-up) look\b/iu;
/** Words two headlines share to be one news told in two topics (Gaza, Israel-Palestine). */
const SAME_NEWS = 4;

/** A post of several sentences: the first one. */
const firstSentence = (title: string): string => (title.length <= 140 ? title : title.split(/(?<=[\p{Ll}\d"”)][.!?])\s+(?=\p{Lu})/u)[0]);

export function breakingFeed(
  entries: readonly AlertEntry[],
  bigUrls: ReadonlySet<string>,
  name: (slug: string) => Record<string, string> | undefined,
  now: Date,
): BreakingFeed {
  const from = now.getTime() - BREAKING_HOURS * 3_600_000;
  const rows = entries.flatMap((e) => {
    if (!e.tracker || !(Date.parse(e.timestamp) > from) || severityRank(e.severity) > severityRank('high') || refersBack(e.title) || PIECE.test(e.title)) return [];
    const p = publisherOf({ title: e.title, url: e.url, source: e.source, sourceTier: e.sourceTier ?? undefined } as Parameters<typeof publisherOf>[0]);
    const lang = headlineLang({ title: e.title, source: e.source });
    const topic = name(e.tracker);
    if (p.tier > 2 || !lang || !topic) return [];
    const item: BreakingItem = { title: firstSentence(e.title), lang, url: e.url, source: p.name, at: e.timestamp, tracker: e.tracker, topic, ...(e.eventPath ? { eventPath: e.eventPath } : {}) };
    return [{ item, big: bigUrls.has(e.url) }];
  });
  rows.sort((a, b) => Number(b.big) - Number(a.big) || b.item.at.localeCompare(a.item.at));
  const words = new Map(rows.map((r) => [r, new Set(tokens(r.item.title))]));
  const sameNews = (a: (typeof rows)[number], b: (typeof rows)[number]): boolean =>
    Boolean(a.item.eventPath && a.item.eventPath === b.item.eventPath) || [...words.get(a)!].filter((w) => words.get(b)!.has(w)).length >= SAME_NEWS;
  const pick = (list: typeof rows): BreakingItem[] => {
    const kept: typeof rows = [];
    for (const r of list) {
      if (kept.length >= BREAKING_MAX) break;
      const taken = new Set(kept.map((k) => k.item.tracker));
      if (!taken.has(r.item.tracker) && !rows.some((x) => taken.has(x.item.tracker) && sameNews(x, r))) kept.push(r);
    }
    return kept.map((r) => r.item);
  };
  const en = pick(rows.filter((r) => r.item.lang === 'en'));
  const es = pick(rows).map((i) => (i.lang === 'es' ? i : rows.find((r) => r.item.tracker === i.tracker && r.item.lang === 'es')?.item ?? i));
  return { en, es };
}
