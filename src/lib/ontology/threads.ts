/**
 * ontology/threads.ts — stories: one matter that several topics follow, told
 * once (plan 5.2 "Hilos"; the ontology plan's `partOf` and `follows`: an
 * event is part of a story, and each step follows the one before it).
 *
 * What makes a story is a name nobody was using: "Reko Diq", "Abu Dhabi
 * talks", "holiday ceasefires", "Flydubai". A phrase becomes the anchor of a
 * story when, in WINDOW_DAYS,
 *  - at least MIN_FACTS facts (events sharing a happening count once) of
 *    MIN_TRACKERS topics on MIN_DAYS days use it, MIN_TITLE_SHARE of them in
 *    the title;
 *  - the rest of the corpus hardly does (MAX_PAST_SHARE);
 *  - each event is tied to another of them beyond the phrase itself: it shares
 *    a name with it and part of what its title says (`tied`). "Passes bill" and
 *    "raises policy rate" are frequent, and tie nothing together.
 * Phrases that name the same events are one story, and so is a smaller one of
 * the same topics that shares a word and an event with a larger one. A phrase
 * that is a topic's own name ("Ceuta") is no story: that topic tells it.
 *
 * The arcs (arcs.ts) link an event to the one before it, by a relation or by
 * two rare title words in one topic. Asked for three steps and a checked
 * relation they gave two stories in the month to 2026-12-22; this gives the
 * stories a reader would name.
 *
 * A story keeps what it had: `followThreads` carries the known ones forward,
 * adds what is new about them and starts the ones found today. It is shown
 * once it has a name, which a person or the edition's session gives it
 * (scripts/edition/), saying at the same time whether it is one story at all.
 *
 * Pure: no I/O.
 */
import { z } from 'zod';
import { eventKey } from './relations';

export const WINDOW_DAYS = 30;
export const MIN_FACTS = 3;
export const MIN_DAYS = 2;
export const MIN_TRACKERS = 2;
export const MIN_TITLE_SHARE = 0.4;
/** Earlier uses of the phrase, against the uses in the window. */
export const MAX_PAST_SHARE = 0.34;
/** Two events are tied when they share a name and one's text tells this much of the other's title, beyond the anchor… */
export const MIN_TIE = 0.2;
/** …this much when the event only mentions the anchor in its text… */
export const MIN_TIE_MENTION = 0.35;
/** …and a story holds when on average the best tie of its events is this strong. */
export const MIN_COHESION = 0.36;
/** A story with nothing new for this long has ended: later events start another one. */
export const OPEN_DAYS = 14;
/** A word written with a capital this many times more often than without one is a name. */
export const NAME_RATIO = 4;
/** The anchor grows to the words beside it that this share of its uses have in common ("Reko" → "Reko Diq attack"). */
export const PHRASE_SHARE = 0.6;
export const PHRASE_MAX_WORDS = 4;
/** Two phrases sharing this much of the smaller one's events name one story. */
export const SAME_STORY = 0.5;

export interface ThreadEvent {
  tracker: string;
  id: string;
  /** YYYY-MM-DD; an undated event only counts as an earlier use. */
  date: string | null;
  title: string;
  detail?: string;
  happening?: string;
}

export interface Thread {
  /** The anchor, as a slug: stable while the story grows. */
  id: string;
  /** The anchor as the events write it. */
  phrase: string;
  /** Its stems, one or two, in order. */
  anchor: string[];
  trackers: string[];
  start: string;
  end: string;
  /** Event keys (`tracker/event`), oldest first. */
  events: string[];
  cohesion: number;
}

const STOP = new Set(
  ('the a an of in on to for and or by with from at as is are was were be been has have had it its that this their his her he she they who which after before over into amid ' +
    'says said say will would than more not no but also about against between under during per one two three four five six seven eight nine ten first second third new last next year years day days week weeks month months ' +
    'other including told tells reports report reported reportedly according while when where up out down off through since until around near least most some all any both each few many much such only own same so too very can may ' +
    'could should did does do if then there these those them we our you your i my me us what how why nearly almost another still again now amid without within across ' +
    'january february march april june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec eid al-adha al-fitr christmas easter ramadan monday tuesday wednesday thursday friday saturday sunday').split(' '),
);
/** What happened, never which story: a pair with one of these is no anchor, and no phrase grows into one. */
const VERBS = new Set(
  ('kill killed killing hit hitting wound wounded injure injured injuring launch launched destroy destroyed target targeted targeting capture captured seize seized condemn condemned reject rejected warn warned call called vow vowed ' +
    'announce announced claim claimed deny denied confirm confirmed accuse accused urge urged demand demanded back backed propose proposed protect pursue remain reach reached set make made take took get give gave hold held keep kept ' +
    'meet met raise raised cut open opened close closed end ended begin began start started resume resumed continue pass passed sign signed agree agreed approve approved order ordered arrest arrested charge charged face faced seek sought ' +
    'push show find found release released arrive arrived return returned leave left win won lose lost fall fell rise rose add added send sent bring move fire fired use used extend extended hail disarm intercept intercepted strike struck').split(' '),
);
/** Trades, sizes and weapons: too common to anchor a story, fine as the last word of a phrase ("Reko Diq attack"). */
const GENERIC = new Set(
  ('attack attacked attacking strike airstrike raid barrage missile drone missile-and-drone rocket cruise ballistic die dead death visit major massive large larger largest biggest big deadly deadliest high higher highest low joint final former senior key overnight daily ' +
    'local foreign national international federal official old least total record early late recent people person man woman child children civilian soldier troop force forces group member leader minister ministry president police officer ' +
    'prosecutor authority source toll casualty damage home house building area region city town village thing time part number case issue plan effort support role line side power long far fully priced cumulative').split(' '),
);
const WORD = /[A-Za-zÀ-ÿ0-9][\wÀ-ÿ’'-]*/g;
const SEGMENT = /[.!?:;—–(),"“”\n]+/;

export function stem(raw: string): string {
  const w = raw.toLowerCase().replace(/['’]s?$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
}
const usable = (w: string): boolean => w.length >= 3 && !STOP.has(w) && !/^\d/.test(w);

/** Anchor candidates of a text: adjacent word pairs, and in prose the names (capitalised, not opening a sentence). */
export function phrasesOf(title: string, detail = ''): Map<string, string> {
  const out = new Map<string, string>();
  const scan = (text: string, prose: boolean) => {
    for (const segment of text.split(SEGMENT)) {
      const words = segment.match(WORD) ?? [];
      const stems = words.map(stem);
      for (let i = 0; i < words.length; i++) {
        if (prose && i > 0 && /^\p{Lu}/u.test(words[i]) && words[i].length >= 4 && usable(stems[i]) && !out.has(stems[i])) out.set(stems[i], words[i].replace(/['’]s?$/, ''));
        if (i + 1 >= words.length || !usable(stems[i]) || !usable(stems[i + 1])) continue;
        const k = `${stems[i]} ${stems[i + 1]}`;
        if (!out.has(k) || prose) out.set(k, `${words[i]} ${words[i + 1].replace(/['’]s?$/, '')}`);
      }
    }
  };
  scan(title, false);
  scan(detail, true);
  return out;
}

const dayNum = (d: string): number => Math.round(Date.parse(`${d}T00:00:00Z`) / 864e5);
const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const contentWords = (text: string): Set<string> => new Set((text.match(WORD) ?? []).map(stem).filter(usable));

/** The corpus read once: what each event says, and how many events use each phrase and word. */
export interface ThreadIndex {
  events: ThreadEvent[];
  byKey: Map<string, number>;
  phrases: Map<string, string>[];
  uses: Map<string, number[]>;
  title: Set<string>[];
  text: Set<string>[];
  names: Set<string>[];
  /** Weight of a word: the rarer, the more it says. */
  weight(word: string): number;
}

export function indexEvents(events: ThreadEvent[]): ThreadIndex {
  const uses = new Map<string, number[]>();
  const df = new Map<string, number>();
  const phrases = events.map((e) => phrasesOf(e.title, e.detail));
  const title = events.map((e) => contentWords(e.title));
  const text = events.map((e) => contentWords(`${e.title} ${e.detail ?? ''}`));
  const byKey = new Map<string, number>();
  // A name is a word prose writes with a capital inside a sentence. Titles in
  // Title Case say nothing about it, so only details count.
  const caps = new Map<string, { up: number; low: number }>();
  for (const e of events) {
    for (const segment of (e.detail ?? '').split(SEGMENT)) {
      (segment.match(WORD) ?? []).forEach((w, i) => {
        const s = stem(w);
        if (i === 0 || !usable(s)) return;
        const c = caps.get(s) ?? { up: 0, low: 0 };
        if (/^\p{Lu}/u.test(w)) c.up++; else c.low++;
        caps.set(s, c);
      });
    }
  }
  const isName = (w: string): boolean => { const c = caps.get(w); return !!c && c.up > 0 && c.up >= c.low * NAME_RATIO; };
  const names = text.map((t) => new Set([...t].filter(isName)));
  events.forEach((e, i) => {
    byKey.set(eventKey(e), i);
    for (const k of phrases[i].keys()) { const l = uses.get(k); if (l) l.push(i); else uses.set(k, [i]); }
    for (const w of text[i]) df.set(w, (df.get(w) ?? 0) + 1);
  });
  return { events, byKey, phrases, uses, title, text, names, weight: (w) => Math.log(events.length / (df.get(w) ?? 1)) };
}

const NONE: ReadonlySet<string> = new Set();
const inTitle = (ix: ThreadIndex, i: number, anchor: Set<string>): boolean => [...anchor].every((w) => ix.title[i].has(w));

/** How strongly event `i` is tied to `j` beyond the anchor: the share of what its title says that `j` tells, 0 without a name in common. */
function tie(ix: ThreadIndex, i: number, j: number, anchor: ReadonlySet<string>): number {
  let shared = false;
  for (const n of ix.names[i]) if (!anchor.has(n) && ix.names[j].has(n)) { shared = true; break; }
  if (!shared) return 0;
  let all = 0;
  let told = 0;
  for (const w of ix.title[i]) {
    if (anchor.has(w)) continue;
    all += ix.weight(w);
    if (ix.text[j].has(w)) told += ix.weight(w);
  }
  return all === 0 ? 0 : told / all;
}

/**
 * The largest set of events tied to one another, with the mean of each one's
 * best tie. The events that carry the anchor in the title make the story; one
 * that only mentions it joins when it is told in one of those.
 */
function tiedGroup(ix: ThreadIndex, members: number[], anchor: Set<string>): { members: number[]; cohesion: number } {
  const core = members.filter((i) => inTitle(ix, i, anchor));
  const best = new Map<number, number>();
  const near = new Map<number, number[]>(core.map((i) => [i, []]));
  for (const i of core) {
    for (const j of core) {
      if (i === j) continue;
      const t = tie(ix, i, j, anchor);
      if (t < MIN_TIE) continue;
      near.get(i)!.push(j);
      near.get(j)!.push(i);
      best.set(i, Math.max(best.get(i) ?? 0, t));
      best.set(j, Math.max(best.get(j) ?? 0, tie(ix, j, i, anchor)));
    }
  }
  let largest: number[] = [];
  const seen = new Set<number>();
  for (const start of core) {
    if (seen.has(start)) continue;
    const group = [start];
    seen.add(start);
    for (const i of group) for (const j of near.get(i)!) if (!seen.has(j)) { seen.add(j); group.push(j); }
    if (group.length > largest.length) largest = group;
  }
  const mentions = members.filter((i) => !core.includes(i)).filter((i) => {
    // A title with part of the anchor ("Hezbollah holds mass rally") says so much for it.
    const t = Math.max(0, ...largest.map((j) => tie(ix, i, j, NONE)));
    if (t >= MIN_TIE_MENTION) best.set(i, t);
    return t >= MIN_TIE_MENTION;
  });
  const all = [...largest, ...mentions];
  return { members: all, cohesion: all.reduce((n, i) => n + (best.get(i) ?? 0), 0) / Math.max(all.length, 1) };
}

/** The anchor as the events write it, with the words beside it that most of them share. */
function phraseOf(ix: ThreadIndex, anchor: string[], members: number[]): string {
  const uses: { words: string[]; at: number }[] = [];
  for (const i of members) {
    const e = ix.events[i];
    for (const segment of `${e.title}\n${e.detail ?? ''}`.split(SEGMENT)) {
      const words = segment.match(WORD) ?? [];
      const at = words.findIndex((_, k) => anchor.every((a, n) => words[k + n] !== undefined && stem(words[k + n]) === a));
      if (at >= 0) { uses.push({ words, at }); break; }
    }
  }
  let kept = uses;
  let from = 0;
  let to = anchor.length;
  // One word more on a side when most uses have it there. A generic word may only close the phrase.
  const grow = (offset: number, last: boolean): boolean => {
    const count = new Map<string, number>();
    for (const u of kept) { const w = u.words[u.at + offset]; if (w && usable(stem(w)) && !VERBS.has(stem(w)) && (last || !GENERIC.has(stem(w)))) count.set(stem(w), (count.get(stem(w)) ?? 0) + 1); }
    const [word, n] = [...count].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0] ?? ['', 0];
    if (n < uses.length * PHRASE_SHARE) return false;
    kept = kept.filter((u) => u.words[u.at + offset] !== undefined && stem(u.words[u.at + offset]) === word);
    return true;
  };
  while (to - from < PHRASE_MAX_WORDS && grow(from - 1, false)) from--;
  while (to - from < PHRASE_MAX_WORDS && grow(to, true)) to++;
  const written = new Map<string, number>();
  for (const u of kept) {
    const text = u.words.slice(u.at + from, u.at + to).join(' ').replace(/['’]s?$/, '');
    written.set(text, (written.get(text) ?? 0) + 1);
  }
  // Prose beats a Title Case headline: "Eisenkot government" over "Eisenkot Government".
  const capitals = (t: string) => (t.match(/\p{Lu}/gu) ?? []).length;
  return [...written].sort((a, b) => b[1] - a[1] || capitals(a[0]) - capitals(b[0]) || a[0].localeCompare(b[0]))[0]?.[0] ?? anchor.join(' ');
}

export function findThreads(ix: ThreadIndex, asOf: string): Thread[] {
  const to = dayNum(asOf);
  const inWindow = (i: number): boolean => { const d = ix.events[i].date; return isDay(d) && dayNum(d) <= to && dayNum(d) > to - WINDOW_DAYS; };
  const later = (i: number): boolean => { const d = ix.events[i].date; return isDay(d) && dayNum(d) > to; };
  const factOf = (i: number): string => ix.events[i].happening ?? eventKey(ix.events[i]);
  const enough = (m: number[]): boolean =>
    new Set(m.map(factOf)).size >= MIN_FACTS && new Set(m.map((i) => ix.events[i].date)).size >= MIN_DAYS && new Set(m.map((i) => ix.events[i].tracker)).size >= MIN_TRACKERS;

  type Group = { anchor: string; members: number[]; titles: number; cohesion: number };
  const groups: Group[] = [];
  for (const [anchor, all] of ix.uses) {
    if (anchor.split(' ').some((w) => VERBS.has(w) || GENERIC.has(w))) continue;
    let members = all.filter(inWindow);
    if (!enough(members)) continue;
    const past = all.filter((i) => !inWindow(i) && !later(i)).length;
    if (past > Math.max(1, members.length * MAX_PAST_SHARE)) continue;
    const words = new Set(anchor.split(' '));
    const tied = tiedGroup(ix, members, words);
    members = tied.members;
    if (tied.cohesion < MIN_COHESION || !enough(members)) continue;
    const titles = members.filter((i) => inTitle(ix, i, words)).length;
    if (titles < Math.max(2, members.length * MIN_TITLE_SHARE)) continue;
    if (members.some((i) => { const slug = new Set(ix.events[i].tracker.split('-').map(stem)); return [...words].every((w) => slug.has(w)); })) continue;
    groups.push({ anchor, members, titles, cohesion: tied.cohesion });
  }
  groups.sort((a, b) => b.titles - a.titles || b.members.length - a.members.length || a.anchor.localeCompare(b.anchor));
  const stories: Group[] = [];
  const topics = (g: Group) => new Set(g.members.map((i) => ix.events[i].tracker));
  for (const g of groups) {
    const same = stories.find((s) => {
      const both = g.members.filter((i) => s.members.includes(i)).length;
      if (both >= Math.min(g.members.length, s.members.length) * SAME_STORY) return true;
      const wide = topics(s);
      return both > 0 && [...topics(g)].every((t) => wide.has(t)) && g.anchor.split(' ').some((w) => s.anchor.split(' ').includes(w));
    });
    if (same) same.members = [...new Set([...same.members, ...g.members])];
    else stories.push({ ...g });
  }
  return stories
    .map((s): Thread => {
      const ordered = s.members.map((i) => ix.events[i]).sort((a, b) => a.date!.localeCompare(b.date!) || eventKey(a).localeCompare(eventKey(b)));
      const phrase = phraseOf(ix, s.anchor.split(' '), s.members);
      return {
        id: phrase.split(' ').map(stem).join('-').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
        phrase,
        anchor: s.anchor.split(' '),
        trackers: [...new Set(ordered.map((e) => e.tracker))].sort(),
        start: ordered[0].date!,
        end: ordered[ordered.length - 1].date!,
        events: ordered.map(eventKey),
        cohesion: Math.round(s.cohesion * 100) / 100,
      };
    })
    .sort((a, b) => b.end.localeCompare(a.end) || b.events.length - a.events.length || a.id.localeCompare(b.id));
}

// ── Its steps ──

/** A story is shown from this many steps on. */
export const MIN_STEPS = 3;
/** Two events a day apart at most whose titles share this much of the shorter one tell one step. */
export const SAME_STEP = 0.55;

/**
 * The story's facts in order: the events of one happening are one step, and so
 * are two of the same day, or of the next, whose titles say the same. A word
 * most of the story's titles have ("G20", "Miami") says little about which.
 */
export function threadSteps<T extends { date: string; title: string; happening?: string }>(events: readonly T[]): T[][] {
  const words = new Map(events.map((e) => [e, contentWords(e.title)]));
  const df = new Map<string, number>();
  for (const w of words.values()) for (const x of w) df.set(x, (df.get(x) ?? 0) + 1);
  const weigh = (list: Iterable<string>): number => [...list].reduce((n, w) => n + Math.log(1 + events.length / df.get(w)!), 0);
  const alike = (a: T, b: T): boolean => {
    if (a.happening && a.happening === b.happening) return true;
    if (Math.abs(dayNum(a.date) - dayNum(b.date)) > 1) return false;
    const [x, y] = [words.get(a)!, words.get(b)!];
    return weigh([...x].filter((w) => y.has(w))) >= SAME_STEP * Math.min(weigh(x), weigh(y));
  };
  const steps: T[][] = [];
  for (const e of [...events].sort((a, b) => a.date.localeCompare(b.date))) {
    const step = steps.find((s) => s.some((x) => alike(x, e)));
    if (step) step.push(e); else steps.push([e]);
  }
  // Two steps that began the same day: an answer to something comes after it,
  // then the fact more topics tell, then the one that was over first. Events
  // carry a day, not an hour: without this the topic's name decided, and the US
  // congratulated a prime minister before the vote that made them one.
  const answers = (s: T[]): number => Number(s.every((e) => ANSWER.test(e.title)));
  return steps.sort((a, b) => a[0].date.localeCompare(b[0].date) || answers(a) - answers(b) || b.length - a.length || a.at(-1)!.date.localeCompare(b.at(-1)!.date));
}

/** A headline that answers something that already happened. */
const ANSWER = /\b(?:congratulat\w*|welcomes?|condemns?|reacts?|responds?|hails?|praises?|criticis\w*|criticiz\w*|denounc\w*|in response to|after|following)\b/i;

// ── The stories already known ──

/** A found story nobody has named, or that was turned down, is forgotten this long after its last event. */
export const UNNAMED_DAYS = 30;

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Bilingual = z.object({ en: z.string().min(1), es: z.string().min(1) });
export const ThreadRecordSchema = z.object({
  /** Its address: the anchor's slug until the story is named, then its title's. */
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  anchor: z.array(z.string().min(1)).min(1),
  phrase: z.string().min(1),
  title: Bilingual.optional(),
  /** One sentence saying what the story is about. */
  intro: Bilingual.optional(),
  trackers: z.array(z.string()).min(1),
  start: Day,
  end: Day,
  /** `tracker/event`, oldest first. */
  events: z.array(z.string()).min(1),
  /** Events whoever named it took out: they do not come back. */
  removed: z.array(z.string()).optional(),
  foundOn: Day,
  namedOn: Day.optional(),
  /** The last day its `intro` knows of: a later event asks for a new one. */
  introAsOf: Day.optional(),
  /** Addresses of stories that turned out to be this one: they lead here. */
  aliases: z.array(z.string()).optional(),
  /** Not one story, and why. Kept so it is not proposed again. */
  dropped: z.string().optional(),
});
export type ThreadRecord = z.infer<typeof ThreadRecordSchema>;
export const ThreadFileSchema = z.object({ version: z.literal(1), method: z.string(), dataAsOf: Day, threads: z.array(ThreadRecordSchema) });
export type ThreadFile = z.infer<typeof ThreadFileSchema>;

export const isNamed = (t: ThreadRecord): t is ThreadRecord & { title: { en: string; es: string }; intro: { en: string; es: string } } =>
  !t.dropped && !!t.title && !!t.intro;
/** The address of a story, from its English title: "The Reko Diq mine attack" → `reko-diq-mine-attack`. */
export const threadSlug = (title: string): string =>
  title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').replace(/^(?:the|a|an)-/, '');
/** Followed today: something was added to it in the last OPEN_DAYS. */
export const isOpen = (t: Pick<ThreadRecord, 'end'>, asOf: string): boolean => dayNum(asOf) - dayNum(t.end) <= OPEN_DAYS;

/** The record with these events, dates and topics recomputed; null when none of them exists any more. */
export function withEvents(ix: ThreadIndex, r: ThreadRecord, keys: Iterable<string>): ThreadRecord | null {
  const gone = new Set(r.removed ?? []);
  const events = [...new Set(keys)]
    .filter((k) => !gone.has(k))
    .flatMap((k) => { const e = ix.events[ix.byKey.get(k) ?? -1]; return e && isDay(e.date) ? [e] : []; })
    .sort((a, b) => a.date!.localeCompare(b.date!) || eventKey(a).localeCompare(eventKey(b)));
  if (events.length === 0) return null;
  return { ...r, trackers: [...new Set(events.map((e) => e.tracker))].sort(), start: events[0].date!, end: events[events.length - 1].date!, events: events.map(eventKey) };
}

/** The events of the window that use the anchor and are told in one of the story's own. */
function continuation(ix: ThreadIndex, r: ThreadRecord, asOf: string): string[] {
  const anchor = new Set(r.anchor);
  const own = r.events.flatMap((k) => ix.byKey.get(k) ?? []);
  const known = new Set([...r.events, ...(r.removed ?? [])]);
  return (ix.uses.get(r.anchor.join(' ')) ?? []).filter((i) => {
    const e = ix.events[i];
    if (!isDay(e.date) || e.date > asOf || dayNum(asOf) - dayNum(e.date) >= WINDOW_DAYS || known.has(eventKey(e))) return false;
    return inTitle(ix, i, anchor)
      ? own.some((j) => tie(ix, i, j, anchor) >= MIN_TIE)
      : own.some((j) => tie(ix, i, j, NONE) >= MIN_TIE_MENTION);
  }).map((i) => eventKey(ix.events[i]));
}

/** Two words for one thing: "the Christmas truce" and "the holiday ceasefires" were two stories of the same pause. */
const SAME_WORD: Record<string, string> = { truce: 'ceasefire', armistice: 'ceasefire', christma: 'holiday', blast: 'explosion', bombing: 'attack', strike: 'attack', quake: 'earthquake', vote: 'election', summit: 'meeting' };
const meaning = (anchor: readonly string[]): string => [...new Set(anchor.map((w) => SAME_WORD[w] ?? w))].sort().join(' ');

/** The stories with one name in other words, the same topics and overlapping dates are one: the first found keeps its address. */
function oneStoryEach(ix: ThreadIndex, records: ThreadRecord[]): ThreadRecord[] {
  const out: ThreadRecord[] = [];
  for (const r of [...records].sort((a, b) => a.foundOn.localeCompare(b.foundOn) || a.start.localeCompare(b.start))) {
    const at = r.dropped ? -1 : out.findIndex((o) => !o.dropped && meaning(o.anchor) === meaning(r.anchor)
      && r.trackers.every((t) => o.trackers.includes(t)) && r.start <= o.end && o.start <= r.end);
    if (at < 0) { out.push(r); continue; }
    const kept = { ...out[at], aliases: [...new Set([...(out[at].aliases ?? []), r.id, ...(r.aliases ?? [])])], ...(r.removed || out[at].removed ? { removed: (out[at].removed ?? []).filter((k) => !r.events.includes(k)) } : {}) };
    out[at] = withEvents(ix, kept, [...out[at].events, ...r.events]) ?? out[at];
  }
  return out;
}

export function followThreads(ix: ThreadIndex, known: ThreadRecord[], asOf: string, { forget = true }: { forget?: boolean } = {}): ThreadRecord[] {
  const records = known.flatMap((r) => {
    if (r.dropped) return [r];
    return withEvents(ix, r, isOpen(r, asOf) ? [...r.events, ...continuation(ix, r, asOf)] : r.events) ?? [];
  });
  const ids = new Set(records.map((r) => r.id));
  for (const t of findThreads(ix, asOf)) {
    const at = records.findIndex((r) => {
      const both = t.events.filter((k) => r.events.includes(k) || r.removed?.includes(k)).length;
      return both > 0 && (r.anchor.join(' ') === t.anchor.join(' ') || both >= Math.min(t.events.length, r.events.length) * SAME_STORY);
    });
    if (at >= 0) {
      if (!records[at].dropped) records[at] = withEvents(ix, records[at], [...records[at].events, ...t.events]) ?? records[at];
      continue;
    }
    let id = t.id;
    for (let n = 2; ids.has(id); n++) id = `${t.id}-${n}`;
    ids.add(id);
    records.push({ id, anchor: t.anchor, phrase: t.phrase, trackers: t.trackers, start: t.start, end: t.end, events: t.events, foundOn: asOf });
  }
  return oneStoryEach(ix, records)
    .filter((r) => !forget || isNamed(r) || dayNum(asOf) - dayNum(r.end) <= UNNAMED_DAYS)
    .sort((a, b) => b.end.localeCompare(a.end) || a.id.localeCompare(b.id));
}
