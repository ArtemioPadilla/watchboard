/**
 * telegram-stories.ts — one message per story in the public channels.
 *
 * The owner's question of 25 Dec 2026: "maybe one message we keep editing, or
 * fewer by raising the bar, with no hard cap". Both. A story has one message;
 * what we learn later is written into that message, which alerts nobody (a
 * channel's bot can edit its own posts whatever their age, and only a new
 * message reaches a phone). A new message about a story already told goes out
 * only when the story turned:
 *
 *   - the reported deaths at least doubled, by ten or more, or there were none
 *     and now there are;
 *   - something of another kind happened: an arrest or a sentence, somebody
 *     took or left an office, a truce was agreed;
 *   - or it only resembles the story and is big in its own right
 *     (OWN_MESSAGE_SCORE), so that an edit never hides a large event.
 *
 * And a turn needs the bar of any other message (telegram-relevance.ts).
 *
 * The state is the sent log: each message that opens a story carries a
 * StoryPost, with the parts of its text, so a later run can write it again
 * with what is new. Pure: no I/O.
 */
import { similarity, type Pool } from '../../src/lib/coverage/cluster.js';
import { tokens } from '../../src/lib/coverage/text.js';
import { clipAtWord } from './breaking-digest.js';
import { deathsOfTheStory } from './telegram-relevance.js';

/** A story with nothing new for this long is over: the next news of it is a message. */
export const STORY_QUIET_HOURS = 36;
/** Nobody scrolls back further than this: past it a message is not edited any more. */
export const STORY_MAX_HOURS = 72;
/** Lines of news a message shows, newest first; older ones make room. */
export const STORY_MAX_UPDATES = 3;
export const UPDATE_LINE_LIMIT = 180;
/** Visible characters of a photo caption, the tighter of Telegram's two limits. */
export const STORY_TEXT_LIMIT = 1024;
/** The same fact told again, by another tracker or another run. */
export const SAME_FACT = 0.7;
/** The same story, whichever tracker tells it… */
export const SAME_STORY = 0.55;
/** …and one that goes on, in the same tracker. */
export const SAME_STORY_OWN_TRACKER = 0.44;
export const STORY_MIN_COMMON = 4;
/** An update with this share of its words already in the message adds nothing. */
export const KNOWN_SHARE = 0.6;
/** What only resembles a story and reaches this has its own message. */
export const OWN_MESSAGE_SCORE = 80;

export interface StoryLine { at: string; text: string }

/** What a message that opened a story keeps, in its sent-log entry. */
export interface StoryPost {
  tracker: string;
  eventIds: string[];
  /** Headlines told in it, the first one first: what a later update is compared with. */
  titles: string[];
  /** English texts told in it, to tell news from the same thing in other words. */
  said: string[];
  /** The toll the last message announced (an edit does not raise it: nobody was told). */
  deaths: number;
  kinds: StoryKind[];
  /** The message in parts: head and foot are HTML, text is plain. */
  head: string;
  text: string;
  foot: string;
  viaPhoto: boolean;
  /** Page it links, without tracking: the event's, or the topic's while that is not deployed. */
  url?: string;
  /** Newest first. */
  updates: StoryLine[];
  /** Last time it was posted or edited. */
  touchedAt: string;
  /** Why it can no longer be edited, once Telegram refused. */
  closed?: string;
}

export type StoryKind = 'deaths' | 'justice' | 'office' | 'truce';

const KIND_WORDS: Readonly<Record<Exclude<StoryKind, 'deaths'>, RegExp>> = {
  justice: /\b(?:arrest(?:s|ed)?|detain(?:s|ed)?|captured?|convicted|sentence[sd]?|indicted|charged|extradited)\b/i,
  office: /\b(?:resign(?:s|ed)?|ousted|impeached|sworn in|steps down|elected|removed from office)\b/i,
  truce: /\b(?:ceasefire|truce|peace (?:deal|agreement)|hostages? (?:freed|released))\b/i,
};

export function storyKinds(title: string): StoryKind[] {
  const out: StoryKind[] = deathsOfTheStory(title) > 0 ? ['deaths'] : [];
  for (const [k, re] of Object.entries(KIND_WORDS)) if (re.test(title)) out.push(k as StoryKind);
  return out;
}

/** What a new update says, as the story rules need it. */
export interface StoryFacts {
  tracker: string;
  eventId?: string;
  title: string;
  /** The update in a sentence, in English: what is news when its event is already told. */
  summary: string;
  /** Article URLs of its event (normalised, no live blogs). */
  urls: readonly string[];
}

export interface OpenStory {
  key: string;
  messageId: number;
  sentAt: string;
  urls: readonly string[];
  post: StoryPost;
}

export interface StoryMatch { story: OpenStory; how: 'event' | 'article' | 'same fact' | 'same story'; score: number }

const hoursBetween = (from: string, to: Date) => (to.getTime() - Date.parse(from)) / 3_600_000;

/** Whether the message can still take news. */
export function isOpen(s: Pick<OpenStory, 'sentAt' | 'post'>, now: Date): boolean {
  return !s.post.closed && hoursBetween(s.post.touchedAt, now) <= STORY_QUIET_HOURS && hoursBetween(s.sentAt, now) <= STORY_MAX_HOURS;
}

/**
 * The open story an update belongs to: the same event, an article both cite,
 * or headlines with enough rare words in common (weighed by `pool`, as the
 * story coverage does). The closest one; the newest among equals.
 */
export function storyOf(f: StoryFacts, open: readonly OpenStory[], pool: Pick<Pool, 'idf' | 'distinctiveIdf'>): StoryMatch | null {
  const own = tokens(f.title);
  const deaths = deathsOfTheStory(f.title);
  let best: StoryMatch | null = null;
  for (const story of open) {
    let m: Omit<StoryMatch, 'story'> | null = null;
    if (f.eventId && story.post.tracker === f.tracker && story.post.eventIds.includes(f.eventId)) m = { how: 'event', score: 2 };
    else if (f.urls.some((u) => story.urls.includes(u))) m = { how: 'article', score: 1.5 };
    else {
      for (const title of story.post.titles) {
        const s = similarity(own, tokens(title), pool);
        if (s.common < STORY_MIN_COMMON) continue;
        const near = s.score >= SAME_STORY || (story.post.tracker === f.tracker && s.score >= SAME_STORY_OWN_TRACKER && (s.distinctive >= 1 || s.common > STORY_MIN_COMMON));
        // A lower toll in like words is another attack, not the same one: "kills 12" after "kills 16".
        const told = deathsOfTheStory(title);
        if (!near || (s.score < SAME_FACT && deaths > 0 && told > deaths)) continue;
        if (!m || s.score > m.score) m = { how: s.score >= SAME_FACT ? 'same fact' : 'same story', score: s.score };
      }
    }
    if (m && (!best || m.score > best.score || (m.score === best.score && story.sentAt > best.story.sentAt))) best = { story, ...m };
  }
  return best;
}

export type StoryStep =
  /** Says nothing the message does not say. */
  | { step: 'repeat' }
  /** Written into the message; nobody is alerted. */
  | { step: 'edit' }
  /** The story turned: a new message, answering the first. */
  | { step: 'message'; why: string };

/** What an update of a story that is already in the channel deserves. */
export function storyStep(f: StoryFacts, m: StoryMatch, relevance: number, bar: number): StoryStep {
  const { post } = m.story;
  // For an event already told, the new toll is in the update's sentence before its title says it.
  const deaths = Math.max(deathsOfTheStory(f.title), m.how === 'event' ? deathsOfTheStory(f.summary) : 0);
  const told = Math.max(post.deaths, ...post.titles.map(deathsOfTheStory));
  if (relevance >= bar) {
    if (deaths > 0 && post.deaths === 0) return { step: 'message', why: `first deaths (${deaths})` };
    if (post.deaths > 0 && deaths >= Math.max(post.deaths * 2, post.deaths + 10)) return { step: 'message', why: `toll from ${post.deaths} to ${deaths}` };
    const turn = storyKinds(f.title).find((k) => k !== 'deaths' && !post.kinds.includes(k));
    if (turn) return { step: 'message', why: `turn: ${turn}` };
    if (m.how === 'same story' && relevance >= OWN_MESSAGE_SCORE) return { step: 'message', why: `relevance ${relevance} on its own` };
  }
  if (deaths > told) return { step: 'edit' };
  const said = new Set([...post.titles, ...post.said].flatMap((t) => tokens(t)));
  const known = (text: string) => { const w = tokens(text); return w.filter((x) => said.has(x)).length / Math.max(1, w.length); };
  // The event's title when it is new here; for an event already told, what the update adds.
  return known(post.titles.includes(f.title) ? f.summary : f.title) >= KNOWN_SHARE ? { step: 'repeat' } : { step: 'edit' };
}

/** Whether the news of the update is its sentence and not its event's title, already told. */
export const newsIsSummary = (f: StoryFacts, post: Pick<StoryPost, 'titles'>): boolean => post.titles.includes(f.title);

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const visible = (html: string) => [...html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, '_')].length;
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ES_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** "Dec 25, 14:05 UTC" / "25 dic, 14:05 UTC": a message can live three days, so always the day. */
export function stamp(iso: string, lang: 'en' | 'es'): string {
  const d = new Date(iso);
  const day = d.getUTCDate();
  const time = d.toISOString().slice(11, 16);
  return lang === 'es' ? `${day} ${ES_MONTHS[d.getUTCMonth()]}, ${time} UTC` : `${EN_MONTHS[d.getUTCMonth()]} ${day}, ${time} UTC`;
}

/**
 * The whole message: head, what is new (newest first), the text it opened
 * with, foot. When it does not fit a caption the oldest news goes first, then
 * the opening text is cut; the head, the sources and the AI label never are.
 */
export function composeStory(p: Pick<StoryPost, 'head' | 'text' | 'foot' | 'updates'>, lang: 'en' | 'es' = 'en'): string {
  const plain = [p.head, '', escapeHtml(p.text), '', p.foot].join('\n');
  if (!p.updates.length) return plain;
  const build = (n: number, textLimit: number, lineLimit: number) => [
    `${p.head} · ${lang === 'es' ? 'actualizado' : 'updated'}`,
    '',
    ...p.updates.slice(0, n).map((u) => `🔄 <b>${stamp(u.at, lang)}</b>: ${escapeHtml(clipAtWord(u.text, lineLimit))}`),
    '',
    escapeHtml(clipAtWord(p.text, textLimit)),
    '',
    p.foot,
  ].join('\n');
  for (const [text, line] of [[400, UPDATE_LINE_LIMIT], [200, 140]] as const) {
    for (let n = Math.min(STORY_MAX_UPDATES, p.updates.length); n >= 1; n--) {
      const html = build(n, text, line);
      if (visible(html) <= STORY_TEXT_LIMIT) return html;
    }
  }
  return build(1, 120, 120);
}

/** The post with one more piece of news in it. */
export function withUpdate(post: StoryPost, f: StoryFacts, line: StoryLine): StoryPost {
  return {
    ...post,
    eventIds: f.eventId && f.tracker === post.tracker && !post.eventIds.includes(f.eventId) ? [...post.eventIds, f.eventId] : post.eventIds,
    titles: post.titles.includes(f.title) ? post.titles : [...post.titles, f.title].slice(-8),
    said: [...post.said, f.summary.slice(0, 300)].slice(-8),
    updates: [line, ...post.updates].slice(0, 6),
    touchedAt: line.at,
  };
}
