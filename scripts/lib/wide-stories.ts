/**
 * wide-stories.ts — a big story that is about none of our topics still
 * reaches the triage. Pure, no model.
 *
 * The light scan routes a headline by the words and names of the topics it
 * already has, so news about anything else scored 0 and was dropped: 19
 * headlines on Kering's boss calling clients cows, 11 on Google's stolen
 * model code, every one on Clint Eastwood's death (21–30 Dec 2026). Here the
 * dropped headlines of WINDOW_HOURS are read together and one of them is
 * queued when
 *
 *   wide    WIDE_MAJOR listed outlets, or WIDE_ANY outlets, tell one story;
 *   names   a listed outlet's headline names two people or organisations of
 *           the graph ("SpaceX covertly used Anthropic AI to train Grok").
 *
 * One story = headlines that share a name that had hardly been in the news
 * (the same in every language: "Kering", "Yaoundé"), or most of their rare
 * words. A story of which any headline was routed or queued before is left
 * alone. What is worth publishing is the triage's decision, not this one's.
 */
import type { Candidate, TriageLogEntry } from '../hourly-types';
import { publisherOf } from './alert-format.js';
import { fold as unaccent } from './entity-anchors.js';

const fold = (s: string): string => unaccent(s).toLowerCase();

export const WINDOW_HOURS = 36;
export const WIDE_MAJOR = 3;
export const WIDE_ANY = 5;
/** Over the moderate threshold and under the strong one: triaged in turn, never urgent, expires. */
export const WIDE_SCORE = 0.6;
/** Opens the log entry's reason. */
export const WIDE_REASON = 'wide story';
/** A name in more than this share of the log's headlines says nothing about a story (Trump). */
export const COMMON_NAME_SHARE = 0.01;
/** Headlines of the log's days before the window a name may be in and still be new. */
export const NEW_NAME_MAX_BEFORE = 2;
/** Queued per scan. A flood guard: ten days of replay never reached it. */
export const MAX_PER_SCAN = 4;

export interface NamedEntity { id: string; kind: string }
export interface WideStory { candidate: Candidate; why: string }

interface Item { c: Candidate; ts: number; words: Set<string>; names: Set<string>; outlet: string; tier: number; taken: boolean }

const STOP = new Set(('the and for are was with from after over says say said his her its that this have has had will not who what how why when new ' +
  'los las del que por con una para como más sin pero les des dans pour qui sur aux est une avec par dos das com uma não ' +
  'breaking news live watch video reuters exclusive update urgent just first more than into about they their would could may two three year years day days week people man woman').split(' '));

export const clean = (title: string): string =>
  title.replace(/https?:\/\/\S+|\b\S+\.[a-z]{2,4}\/\S+/gi, ' ').replace(/&#?\w+;/g, ' ').replace(/ [-–|] [^-–|]{2,45}$/, '').replace(/\s+/g, ' ').trim();

export const wordsOf = (title: string): Set<string> =>
  new Set((fold(clean(title)).match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !STOP.has(w)));

/** Capitalised words, folded. None from a headline in title case, where every word is one. */
export function namesOf(title: string): Set<string> {
  const text = clean(title);
  const all = text.match(/\p{L}[\p{L}'’]{2,}/gu) ?? [];
  const caps = all.filter((w) => /^\p{Lu}\p{Ll}/u.test(w));
  if (all.length < 4 || caps.length / all.length > 0.6) return new Set();
  return new Set(caps.map((w) => fold(w.replace(/['’]s?$/u, ''))).filter((w) => w.length >= 4 && !STOP.has(w)));
}

/** The better the outlet and the more direct its link, the better it stands for the story. */
const standing = (i: Item): number => i.tier * 10 + (/news\.google\./.test(i.c.url) ? 5 : 0);

/** The headlines of the last `windowHours`, and what reads around one of them. */
function readWindow(log: readonly TriageLogEntry[], now: Date, windowHours: number): { items: Item[]; near: (i: number) => Item[] } {
  const sent = new Set(log.flatMap((e) => e.candidate?.wide?.urls ?? []));
  const from = now.getTime() - windowHours * 3_600_000;
  const seen = new Map<string, Item>();
  const before = { n: 0, words: new Map<string, number>() };
  for (const e of log) {
    if (e.scanType !== 'light' || !e.candidate?.title) continue;
    const ts = Date.parse(e.timestamp);
    if (!(ts <= now.getTime())) continue;
    const words = wordsOf(e.candidate.title);
    const taken = e.decision !== 'discard' || sent.has(e.candidate.url);
    // What was queued stays in view twice as long, so its follow-ups are not queued again.
    if (ts < from && !(taken && ts >= from - windowHours * 3_600_000)) {
      before.n++;
      for (const w of words) before.words.set(w, (before.words.get(w) ?? 0) + 1);
      continue;
    }
    const known = seen.get(e.candidate.url);
    if (known) { known.taken ||= taken; continue; }
    const p = publisherOf(e.candidate);
    seen.set(e.candidate.url, { c: e.candidate, ts, words, names: namesOf(e.candidate.title), outlet: p.key, tier: p.outletTier, taken });
  }
  const items = [...seen.values()].sort((a, b) => a.ts - b.ts);
  const inWindow = new Map<string, number[]>();
  items.forEach((it, i) => { for (const w of it.words) (inWindow.get(w) ?? inWindow.set(w, []).get(w)!).push(i); });

  // A name of the news of these hours: capitalised by two outlets or more, and hardly there before.
  // Lower case anywhere ("storm", "Christmas" in Spanish) is a word and not a name.
  const capitalised = new Map<string, Set<string>>();
  const plain = new Set<string>();
  for (const it of items) {
    for (const n of it.names) (capitalised.get(n) ?? capitalised.set(n, new Set()).get(n)!).add(it.outlet);
    for (const w of clean(it.c.title).match(/(?<![\p{L}\p{N}@#_.])\p{Ll}[\p{L}]{3,}/gu) ?? []) plain.add(fold(w));
  }
  const isNew = (w: string): boolean => (capitalised.get(w)?.size ?? 0) >= 2 && !plain.has(w) && (before.words.get(w) ?? 0) <= NEW_NAME_MAX_BEFORE;

  const total = items.length + before.n;
  const weight = (w: string): number => Math.log(total / ((before.words.get(w) ?? 0) + (inWindow.get(w)?.length ?? 0)));
  const sum = (ws: Iterable<string>): number => { let s = 0; for (const w of ws) s += weight(w); return s; };
  // Read around one headline, never in a chain: A like B and B like C is how
  // a basketball game, a transfer and a contract became one story.
  const near = (i: number): Item[] => {
    const it = items[i];
    const mine = sum(it.words);
    const shared = new Map<number, string[]>();
    for (const w of it.words) for (const j of inWindow.get(w)!) (shared.get(j) ?? shared.set(j, []).get(j)!).push(w);
    return [...shared].filter(([j, both]) => {
      if (j === i) return true;
      const names = both.filter(isNew).length;
      if (names >= 2 || (names === 1 && it.names.size <= 3 && items[j].names.size <= 3)) return true;
      return both.length >= 3 && sum(both) >= 0.5 * Math.min(mine, sum(items[j].words));
    }).map(([j]) => items[j]);
  };
  return { items, near };
}

const outletsOf = (g: readonly Item[]): Set<string> => new Set(g.map((it) => it.outlet));

export function wideStories(
  log: readonly TriageLogEntry[],
  entities: (title: string) => readonly NamedEntity[],
  now: Date,
): WideStory[] {
  const { items, near } = readWindow(log, now, WINDOW_HOURS);
  const mentions = new Map<string, number>();

  // Who a headline names, less who is in every other one.
  const named = new Map<Item, string[]>();
  for (const it of items) {
    const ids = [...new Set(entities(it.c.title).filter((e) => ['person', 'organization', 'armed_group'].includes(e.kind)).map((e) => e.id))];
    named.set(it, ids);
    for (const id of ids) mentions.set(id, (mentions.get(id) ?? 0) + 1);
  }
  const common = (id: string): boolean => (mentions.get(id) ?? 0) > Math.max(5, COMMON_NAME_SHARE * items.length);

  const groups = items.map((it, i) => (it.taken ? [] : near(i))).filter((g) => g.length && !g.some((it) => it.taken));
  const used = new Set<Item>();
  const out: WideStory[] = [];
  for (const { g, any } of groups.map((g) => ({ g, any: outletsOf(g) })).sort((a, b) => b.any.size - a.any.size)) {
    if (g.some((it) => used.has(it))) continue;
    const major = outletsOf(g.filter((it) => it.tier <= 2));
    const wide = major.size >= WIDE_MAJOR || any.size >= WIDE_ANY;
    const pair = g.find((it) => it.tier <= 2 && named.get(it)!.filter((id) => !common(id)).length >= 2);
    if (!wide && !pair) continue;
    for (const it of g) used.add(it);
    const best = wide ? [...g].sort((a, b) => standing(a) - standing(b) || b.ts - a.ts)[0] : pair!;
    const rest = g.filter((it) => it !== best).sort((a, b) => standing(a) - standing(b));
    out.push({
      candidate: {
        ...best.c,
        matchedTracker: null,
        wide: { outlets: any.size, headlines: [...new Set(rest.map((it) => clean(it.c.title).slice(0, 160)))].slice(0, 4), urls: g.map((it) => it.c.url).slice(0, 40) },
      },
      why: wide ? `${any.size} outlets` : 'two known names',
    });
  }
  return out.slice(0, MAX_PER_SCAN);
}

/** A story no topic's words match, told by this many major outlets in these hours, is news for everybody. */
export const TALK_MAJOR = 5;
export const TALK_HOURS = 12;

export interface TalkStory {
  outlets: number;
  /** When the fifth outlet told it. */
  since: string;
  /** Newest first. */
  items: Candidate[];
}

/**
 * The news most outlets tell and our topics' words do not reach, for "Last
 * hours" and the express lane. The law that bans Chinese cars had Reuters, BBC,
 * NYT, AP, CNN and ten more on 31 Dec 2026, scored 0.26 for one shared word and
 * was never shown as an alert. Queued or not, it counts; told in a topic by most
 * of its headlines, it is big-stories.ts's. `worthy`: a headline that tells
 * something that happened, so a puppy at the Vatican is not. Read over a day, so
 * that `since` does not move while outlets keep telling it.
 */
export function talkOfTheDay(log: readonly TriageLogEntry[], now: Date, worthy: (title: string) => boolean): TalkStory[] {
  const { items, near } = readWindow(log, now, 24);
  const fifth = (g: readonly Item[]): number | undefined => {
    const byTime = [...g].sort((a, b) => a.ts - b.ts);
    return byTime.find((x) => outletsOf(byTime.filter((y) => y.ts <= x.ts && y.ts > x.ts - TALK_HOURS * 3_600_000)).size >= TALK_MAJOR)?.ts;
  };
  const groups = items
    .map((it, i) => (it.tier <= 2 && !it.c.matchedTracker ? near(i).filter((x) => x.tier <= 2) : []))
    .map((g) => ({ g, outlets: outletsOf(g).size }))
    .filter(({ g, outlets }) => outlets >= TALK_MAJOR && g.filter((x) => !x.c.matchedTracker).length * 2 > g.length && g.filter((x) => worthy(x.c.title)).length * 2 > g.length)
    .sort((a, b) => b.outlets - a.outlets);
  const used = new Set<Item>();
  const out: TalkStory[] = [];
  for (const { g, outlets } of groups) {
    const since = fifth(g);
    if (since === undefined || g.some((x) => used.has(x))) continue;
    for (const x of g) used.add(x);
    out.push({ outlets, since: new Date(since).toISOString(), items: [...g].sort((a, b) => b.ts - a.ts).map((x) => x.c) });
  }
  return out;
}
