/**
 * big-stories.ts — the news that cannot wait for the next heavy scan: the same
 * thing told by BIG_MIN_OUTLETS major outlets within BIG_WINDOW_HOURS. Pure, no
 * model.
 *
 * Why: on 1 Jan 2027 the US and Israel struck Iran again. The alert went out at
 * 23:46 UTC; the six heavy scans of the day were spent, and the next one was
 * due at 04:46. Replayed over 21 Dec – 2 Jan this finds twelve stories in
 * twelve days (Cuba, Iran, the missile over Finland, Nigeria); in the two
 * weeks before, one.
 *
 * Two headlines are one story when coverage/cluster.ts says so, or when the
 * same topic has them, both tell a thing that happened, with the same verb, and
 * share BIG_COMMON words: no two outlets worded the strikes on Iran alike. Read
 * around one headline, never in a chain (see wide-stories.ts).
 */
import type { Candidate, TriageLogEntry } from '../hourly-types';
import { buildPool, passes, similarity } from '../../src/lib/coverage/cluster.js';
import { cleanHeadline, tokens } from '../../src/lib/coverage/text.js';
import { alertWorthiness } from './alert-worthiness.js';
import { publisherOf } from './alert-format.js';

export const BIG_MIN_OUTLETS = 5;
export const BIG_WINDOW_HOURS = 3;
export const BIG_MAX_TIER = 2;
const BIG_COMMON = 3;
/** Share of the headlines that must name one topic, and share that must tell something that happened. */
const BIG_SHARE = 0.6;

export interface BigStory {
  tracker: string;
  outlets: number;
  /** The headline the others were read around, then the rest, newest first. */
  items: Candidate[];
}

interface Item { c: Candidate; t: number; outlet: string; tokens: string[]; worthy: boolean; verbs: string[] }

export function bigStories(log: readonly TriageLogEntry[], now: Date, minOutlets = BIG_MIN_OUTLETS, windowHours = BIG_WINDOW_HOURS): BigStory[] {
  const seen = new Set<string>();
  const light = log.filter((e) => {
    if (e.scanType !== 'light' || !e.candidate?.title || seen.has(e.candidate.url)) return false;
    seen.add(e.candidate.url);
    return true;
  });
  const from = now.getTime() - windowHours * 3_600_000;
  const items: Item[] = [];
  for (const { candidate: c, timestamp } of light) {
    const t = Date.parse(timestamp);
    if (!(t > from && t <= now.getTime()) || !c.matchedTracker) continue;
    const p = publisherOf(c);
    if (p.outletTier > BIG_MAX_TIER) continue;
    const w = alertWorthiness({ title: c.title, tracker: { slug: c.matchedTracker }, sources: minOutlets });
    items.push({ c, t, outlet: p.key, tokens: tokens(cleanHeadline(c.title)), worthy: w.worthy, verbs: w.worthy ? w.signals.eventWords.map((v) => v.slice(0, 5)) : [] });
  }
  if (new Set(items.map((i) => i.outlet)).size < minOutlets) return [];

  const pool = buildPool(light.map((e) => ({ title: e.candidate.title, url: e.candidate.url, seenAt: e.timestamp, trackers: [], source: e.candidate.source })) as Parameters<typeof buildPool>[0]);
  const same = (a: Item, b: Item): boolean => {
    const s = similarity(a.tokens, b.tokens, pool);
    return passes(s, true) || (a.c.matchedTracker === b.c.matchedTracker && s.common >= BIG_COMMON && a.verbs.some((v) => b.verbs.includes(v)));
  };
  const groups = items
    .map((a) => [a, ...items.filter((b) => b !== a && same(a, b)).sort((x, y) => y.t - x.t)])
    .map((g) => ({ g, outlets: new Set(g.map((i) => i.outlet)).size }))
    .filter(({ outlets }) => outlets >= minOutlets)
    .sort((a, b) => b.outlets - a.outlets);

  const used = new Set<Item>();
  const out: BigStory[] = [];
  for (const { g, outlets } of groups) {
    if (g.some((i) => used.has(i))) continue;
    const by = new Map<string, number>();
    for (const i of g) by.set(i.c.matchedTracker!, (by.get(i.c.matchedTracker!) ?? 0) + 1);
    const [tracker, n] = [...by].sort((a, b) => b[1] - a[1])[0];
    // A California ruling reached a topic on Spain by one word of one headline (1 Jan 2027).
    if (n < g.length * BIG_SHARE || g.filter((i) => i.worthy).length < g.length * BIG_SHARE) continue;
    for (const i of g) used.add(i);
    out.push({ tracker, outlets, items: g.map((i) => i.c) });
  }
  return out;
}

/**
 * Whether the heavy scan already has the story: it updated a topic with one of
 * these headlines, or judged half of them.
 */
export function alreadyHandled(story: BigStory, heavy: readonly TriageLogEntry[]): boolean {
  const said = new Map(heavy.filter((e) => e.scanType === 'heavy').map((e) => [e.candidate?.url, e.decision]));
  const decided = story.items.filter((c) => said.has(c.url));
  return decided.some((c) => said.get(c.url) === 'update') || decided.length * 2 >= story.items.length;
}
