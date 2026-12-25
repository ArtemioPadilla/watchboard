/**
 * stories.ts — the storylines the edition's session names or brings up to date
 * (plan 5.2). A rule finds them and adds their events every morning
 * (scripts/ontology/build-threads.ts); nobody sees one until it has a title
 * and one sentence saying what it is about, and that sentence is written again
 * when the story moves. The session proposes, the edition's rules decide: every
 * name, figure and count has to be in the story's own events.
 *
 * Pure: no I/O.
 */
import { houseSpanish } from '../lib/house-style.js';
import { storyText } from '../../src/lib/edition.js';
import { isNamed, isOpen, MIN_STEPS, threadSlug, threadSteps, type ThreadEvent, type ThreadRecord } from '../../src/lib/ontology/threads.js';
import { checkSpanishSummary } from '../lib/spanish-channels.js';
import { englishProblem, spanishProblem } from './judge.js';

/** Storylines one session is asked about: the new ones first, then those that moved. */
export const STORIES_MAX = 3;
/** Events of one storyline the session reads, the latest ones. */
export const STORY_EVENTS_MAX = 24;
export const STORY_TITLE = { min: 12, max: 60 };
export const STORY_INTRO = { min: 60, max: 240 };
const STORY_TITLE_ES = { min: 12, max: 70 };
const STORY_INTRO_ES = { min: 60, max: 270 };

export interface OfferedStory {
  id: string;
  /** Absent when nobody has named it yet. */
  title?: string;
  intro?: string;
  /** Events since its sentence was written, which the session may take out. */
  events: { n: number; key: string; day: string; topic: string; title: string; text: string; new?: true }[];
}

type Events = ReadonlyMap<string, ThreadEvent>;
type Dated = ThreadEvent & { date: string };
const dated = (keys: readonly string[], events: Events): (Dated & { key: string })[] =>
  keys.flatMap((key) => { const e = events.get(key); return e?.date ? [{ ...e, date: e.date, key }] : []; });
const asOf = (t: ThreadRecord): string => t.introAsOf ?? t.namedOn ?? t.foundOn;
const publishable = (list: readonly Dated[]): boolean => new Set(list.map((e) => e.tracker)).size > 1 && threadSteps(list).length >= MIN_STEPS;

/** What the session is asked about today. */
export function storiesToName(threads: readonly ThreadRecord[], events: Events, today: string, topicName: (slug: string) => string): OfferedStory[] {
  const open = threads.filter((t) => !t.dropped && isOpen(t, today));
  const fresh = open.filter((t) => !isNamed(t) && publishable(dated(t.events, events)));
  const moved = open.filter((t) => isNamed(t) && t.end > asOf(t));
  return [...fresh, ...moved].slice(0, STORIES_MAX).map((t) => ({
    id: t.id,
    ...(isNamed(t) ? { title: t.title.en, intro: t.intro.en } : {}),
    events: dated(t.events, events).slice(-STORY_EVENTS_MAX).map((e, i) => ({
      n: i + 1, key: e.key, day: e.date, topic: topicName(e.tracker), title: e.title, text: storyText(e.detail ?? ''),
      ...(!isNamed(t) || e.date > asOf(t) ? { new: true as const } : {}),
    })),
  }));
}

export interface RawStoryline { id?: unknown; titleEn?: unknown; titleEs?: unknown; introEn?: unknown; introEs?: unknown; notPart?: unknown; notAStory?: unknown }

const clean = (s: unknown): string => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "4 December 2026": the edition's judge does not count the digits of an ISO date. */
const spelled = (day: string): string => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

/** The registry with what of the session's proposal holds, and why the rest does not. */
export function applyStories(
  threads: readonly ThreadRecord[],
  offered: readonly OfferedStory[],
  raw: unknown,
  events: Events,
  today: string,
): { threads: ThreadRecord[]; done: string[]; refused: { where: string; reason: string }[] } {
  const proposals = raw && typeof raw === 'object' && Array.isArray((raw as { storylines?: unknown }).storylines) ? ((raw as { storylines: unknown[] }).storylines.filter((x) => x && typeof x === 'object') as RawStoryline[]) : [];
  const refused: { where: string; reason: string }[] = [];
  const done: string[] = [];
  const ids = new Set(threads.map((t) => t.id));
  const out = threads.map((t): ThreadRecord => {
    const offer = offered.find((o) => o.id === t.id);
    if (!offer) return t;
    const where = `storyline ${t.id}`;
    const no = (reason: string): ThreadRecord => { refused.push({ where, reason }); return t; };
    const r = proposals.find((p) => p.id === t.id);
    if (!r) return no('the session wrote nothing for it');
    const reason = clean(r.notAStory).slice(0, 200);
    if (reason && !isNamed(t)) { done.push(`${t.id}: not one story (${reason})`); return { ...t, dropped: reason }; }

    const gone = new Set((Array.isArray(r.notPart) ? r.notPart : []).flatMap((n) => offer.events.find((e) => e.n === n && e.new)?.key ?? []));
    const list = dated(t.events, events).filter((e) => !gone.has(e.key));
    if (!publishable(list)) return no('fewer than three steps, or one topic, without the events it takes out');
    const corpus = list.map((e) => `${spelled(e.date)}. ${e.title} ${e.detail ?? ''}`).join('\n');
    const en = clean(r.introEn);
    const es = houseSpanish(clean(r.introEs), en);
    const title = isNamed(t) ? t.title : { en: clean(r.titleEn), es: houseSpanish(clean(r.titleEs), clean(r.titleEn)) };
    const spanish = checkSpanishSummary(es, en);
    const problem = (isNamed(t) ? null : englishProblem(title.en, corpus, STORY_TITLE) ?? spanishProblem(title.es, `${title.en} ${en}`, STORY_TITLE_ES))
      ?? englishProblem(en, corpus, STORY_INTRO)
      ?? spanishProblem(es, en, STORY_INTRO_ES)
      ?? (spanish.ok ? null : spanish.reason);
    if (problem) return no(problem);

    let id = t.id;
    if (!isNamed(t)) {
      id = threadSlug(title.en);
      if (ids.has(id) && id !== t.id) id = `${id}-${list[0].date.slice(0, 4)}`;
      if (!id || (ids.has(id) && id !== t.id)) return no(`another storyline already has the address ${id}`);
      ids.add(id);
    }
    done.push(isNamed(t) ? `${id}: brought up to date` : `${id}: named`);
    return {
      ...t, id, title, intro: { en, es },
      trackers: [...new Set(list.map((e) => e.tracker))].sort(), start: list[0].date, end: list[list.length - 1].date, events: list.map((e) => e.key),
      ...(gone.size || t.removed ? { removed: [...new Set([...(t.removed ?? []), ...gone])] } : {}),
      namedOn: t.namedOn ?? today, introAsOf: list[list.length - 1].date,
    };
  });
  return { threads: out, done, refused };
}
