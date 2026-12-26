import { describe, expect, it } from 'vitest';
import { buildPool } from '../../src/lib/coverage/cluster';
import {
  composeStory, isOpen, stamp, storyKinds, storyOf, storyStep, withUpdate, STORY_MAX_HOURS, STORY_MAX_UPDATES, STORY_QUIET_HOURS, STORY_TEXT_LIMIT,
  type OpenStory, type StoryFacts, type StoryPost,
} from './telegram-stories';

const NOW = new Date('2026-12-25T18:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

// Headlines of 23-25 December 2026 give the words their weight.
const TITLES = [
  'Landslide buries bus on Andean highway in Peru, killing at least 18', 'Iran says four more oil tankers hit sea mines in the Strait of Hormuz',
  'Drones intercepted over Riyadh as Houthis claim attack', 'Russia launches missile attack on Kyiv overnight', 'Finland shoots down suspected drone near border',
  'Blast heard in Damascus near Mezzeh airbase', 'SpaceX launches Starlink batch from Vandenberg', 'Pope delivers Christmas message in Rome',
  'Ecuador declares emergency over El Niño floods', 'Turkey denies its jets bombed Somali forces', 'Brazil police raid homes over plot against Lula',
  'South Korea stock market stabilisation fund activated', 'Kyiv power grid damaged after missile attack', 'Congress of Peru debates pension reform',
];
const pool = buildPool(TITLES.map((title, i) => ({ title, url: `https://e.com/${i}`, seenAt: '2026-12-25', trackers: ['x'] })));

const facts = (over: Partial<StoryFacts> = {}): StoryFacts => ({ tracker: 'peru', title: TITLES[0], summary: over.title ?? TITLES[0], urls: [], ...over });
const post = (over: Partial<StoryPost> = {}): StoryPost => ({
  tracker: 'peru', eventIds: ['bus'], titles: [TITLES[0]], said: [TITLES[0]], deaths: 18, kinds: ['deaths'],
  head: '🌎 <b>Peru</b>', text: TITLES[0], foot: '<a href="https://watchboard.dev/peru/">More</a>', viaPhoto: true, updates: [], touchedAt: hoursAgo(2), ...over,
});
const story = (over: Partial<StoryPost> = {}, more: Partial<OpenStory> = {}): OpenStory => ({ key: 'hourly::peru::1', messageId: 7, sentAt: hoursAgo(2), urls: [], post: post(over), ...more });
const step = (f: StoryFacts, s: OpenStory, relevance = 60) => storyStep(f, storyOf(f, [s], pool)!, relevance, 55);

describe('storyOf: which message an update belongs to', () => {
  it('the same event, an article both cite, or the same headline from another topic', () => {
    expect(storyOf(facts({ eventId: 'bus', title: 'Something else entirely' }), [story()], pool)?.how).toBe('event');
    expect(storyOf(facts({ tracker: 'latam', title: 'Other words', urls: ['https://a.com/1'] }), [story({}, { urls: ['https://a.com/1'] })], pool)?.how).toBe('article');
    expect(storyOf(facts({ tracker: 'latam', title: 'Landslide buries bus on Andean highway in Peru, at least 18 killed' }), [story()], pool)?.how).toBe('same fact');
  });

  it('not another story of the same topic, nor an attack with a lower toll in like words', () => {
    expect(storyOf(facts({ title: 'Congress of Peru debates pension reform' }), [story()], pool)).toBeNull();
    const kyiv = story({ tracker: 'ukraine', titles: ['Russian missile attack on Kyiv kills 16 in apartment block'], deaths: 16 });
    expect(storyOf(facts({ tracker: 'ukraine', title: 'Russian missile attack on Kyiv market kills 12' }), [kyiv], pool)).toBeNull();
  });

  it('an old or refused message takes no more news', () => {
    expect(isOpen(story(), NOW)).toBe(true);
    expect(isOpen(story({ touchedAt: hoursAgo(STORY_QUIET_HOURS + 1) }), NOW)).toBe(false);
    expect(isOpen(story({ touchedAt: hoursAgo(1) }, { sentAt: hoursAgo(STORY_MAX_HOURS + 1) }), NOW)).toBe(false);
    expect(isOpen(story({ closed: 'edit refused' }), NOW)).toBe(false);
  });
});

describe('storyStep: repeat, edit or a new message', () => {
  it('the same thing again is nothing; what it adds is an edit', () => {
    expect(step(facts({ eventId: 'bus' }), story()).step).toBe('repeat');
    expect(step(facts({ eventId: 'bus', summary: 'Rescuers with dogs searched overnight for nine missing passengers, the interior ministry said.' }), story()).step).toBe('edit');
    expect(step(facts({ eventId: 'bus', title: TITLES[0].replace('18', '23') }), story()).step).toBe('edit');
  });

  it('a toll that doubles by ten or more is a new message, if it reaches the bar', () => {
    const f = facts({ eventId: 'bus', title: TITLES[0].replace('18', '41') });
    expect(step(f, story())).toMatchObject({ step: 'message', why: 'toll from 18 to 41' });
    expect(step(f, story(), 54).step).toBe('edit');
    // Doubled, but by a few.
    expect(step(facts({ eventId: 'bus', title: TITLES[0].replace('18', '8') }), story({ titles: [TITLES[0].replace('18', '3')], deaths: 3 })).step).toBe('edit');
  });

  it("a war's running total is not a toll that doubled (Gaza, 20 Dec 2026)", () => {
    const gaza = story({ tracker: 'gaza-war', titles: ['Israeli forces kill 11 in Gaza as winter cold-related death toll rises'], deaths: 11 });
    const f = facts({ tracker: 'gaza-war', eventId: 'bus', title: gaza.post.titles[0], summary: "Gaza's death toll rose to 74,944 with 176,651 injured since October 2023, according to WAFA." });
    expect(step(f, gaza).step).toBe('edit');
  });

  it('first deaths and an arrest are turns; a second arrest is not', () => {
    const quiet = story({ titles: ['Blast heard in Damascus near Mezzeh airbase'], deaths: 0, kinds: [] });
    expect(step(facts({ eventId: 'bus', title: 'Damascus blast kills five' }), quiet)).toMatchObject({ step: 'message', why: 'first deaths (5)' });
    const arrest = facts({ eventId: 'bus', title: 'Bus company owner arrested after landslide' });
    expect(step(arrest, story())).toMatchObject({ step: 'message', why: 'turn: justice' });
    expect(step(arrest, story({ kinds: ['deaths', 'justice'] })).step).toBe('edit');
  });

  it('something big that only resembles the story keeps its own message', () => {
    const f = facts({ tracker: 'ukraine', title: 'Russia hits Kyiv thermal plant, cutting heat to 4,000 buildings' });
    const m = { story: story({ tracker: 'ukraine', titles: [TITLES[3]], deaths: 0, kinds: [] }), how: 'same story' as const, score: 0.6 };
    expect(storyStep(f, m, 85, 55).step).toBe('message');
    expect(storyStep(f, m, 60, 55).step).toBe('edit');
  });

  it('an edit does not raise the toll already announced', () => {
    const after = withUpdate(post(), facts({ title: TITLES[0].replace('18', '30') }), { at: hoursAgo(0), text: 'x' });
    expect(after.deaths).toBe(18);
    expect(step(facts({ eventId: 'bus', title: TITLES[0].replace('18', '37') }), story(after)).step).toBe('message');
  });
});

describe('storyKinds', () => {
  it('reads what kind of thing happened', () => {
    expect(storyKinds('Court sentences ex-minister over blast that killed 20')).toEqual(['deaths', 'justice']);
    expect(storyKinds('Prime minister resigns')).toEqual(['office']);
    expect(storyKinds('Israel and Hezbollah agree ceasefire')).toEqual(['truce']);
    expect(storyKinds('Talks continue')).toEqual([]);
  });
});

describe('composeStory', () => {
  const visible = (html: string) => [...html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, '_')].length;

  it('opens as any message and puts what is new on top, newest first', () => {
    const p = post();
    expect(composeStory(p)).toBe(`${p.head}\n\n${p.text}\n\n${p.foot}`);
    const two = composeStory({ ...p, updates: [{ at: '2026-12-25T14:05:00Z', text: 'Toll <rises> & more' }, { at: '2026-12-25T10:00:00Z', text: 'Search begins' }] });
    expect(two).toContain('<b>Peru</b> · updated');
    expect(two).toContain('🔄 <b>Dec 25, 14:05 UTC</b>: Toll &lt;rises&gt; &amp; more');
    expect(two.indexOf('Toll')).toBeLessThan(two.indexOf('Search begins'));
    expect(two.indexOf('Search begins')).toBeLessThan(two.indexOf(p.text));
    expect(two.endsWith(p.foot)).toBe(true);
    expect(composeStory({ ...p, updates: [{ at: '2026-12-25T14:05:00Z', text: 'Sube la cifra' }] }, 'es')).toMatch(/· actualizado[\s\S]*25 dic, 14:05 UTC/);
  });

  it('never passes the caption limit, and never cuts the head or the foot', () => {
    const long = 'palabra & cosa '.repeat(80);
    const p = post({ text: long, foot: `${'fuente · '.repeat(25)}<a href="https://watchboard.dev/peru/">More</a>` });
    const html = composeStory({ ...p, updates: Array.from({ length: 6 }, (_, i) => ({ at: hoursAgo(i), text: long })) });
    expect(visible(html)).toBeLessThanOrEqual(STORY_TEXT_LIMIT);
    expect(html.startsWith(p.head)).toBe(true);
    expect(html.endsWith(p.foot)).toBe(true);
    expect(html.match(/🔄/g)!.length).toBeLessThanOrEqual(STORY_MAX_UPDATES);
  });

  it('stamps the day in each language', () => {
    expect(stamp('2026-01-03T04:09:00Z', 'en')).toBe('Jan 3, 04:09 UTC');
    expect(stamp('2026-01-03T04:09:00Z', 'es')).toBe('3 ene, 04:09 UTC');
  });
});
