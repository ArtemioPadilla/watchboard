import { describe, expect, it } from 'vitest';
import type { ThreadEvent, ThreadRecord } from '../../src/lib/ontology/threads';
import { editionPrompt } from './prompt';
import { applyStories, storiesToName, STORIES_MAX } from './stories';

const list: ThreadEvent[] = [
  { tracker: 'pakistan', id: 'a', date: '2026-12-04', title: 'Militants attack Reko Diq camp', detail: 'Militants stormed the Reko Diq mine in Balochistan. Eight people died.' },
  { tracker: 'pakistan', id: 'b', date: '2026-12-15', title: 'Pakistan blames India for the mine attack', detail: 'Islamabad said it had evidence.' },
  { tracker: 'india', id: 'c', date: '2026-12-22', title: 'India rejects the accusation as baseless', detail: 'New Delhi rejected it.' },
  { tracker: 'india', id: 'd', date: '2026-12-10', title: 'Cricket board names a new coach', detail: 'The board named a coach.' },
];
const events = new Map(list.map((e) => [`${e.tracker}/${e.id}`, e]));
const record = (over: Partial<ThreadRecord> = {}): ThreadRecord =>
  ({ id: 'reko-diq', anchor: ['reko', 'diq'], phrase: 'Reko Diq', trackers: ['india', 'pakistan'], start: '2026-12-04', end: '2026-12-22', events: ['pakistan/a', 'india/d', 'pakistan/b', 'india/c'], foundOn: '2026-12-22', ...over });
const today = '2026-12-22';
const offer = (threads: ThreadRecord[]) => storiesToName(threads, events, today, (s) => s.toUpperCase());
const named = record({
  id: 'reko-diq-mine-attack', title: { en: 'The Reko Diq mine attack', es: 'El ataque a la mina de Reko Diq' },
  intro: { en: 'Militants stormed the mine on 4 December and Pakistan blames India for it.', es: 'Hombres armados asaltaron la mina el 4 de diciembre y Pakistán culpa a la India.' }, namedOn: '2026-12-16', introAsOf: '2026-12-15',
});
const good = {
  id: 'reko-diq', titleEn: 'The Reko Diq mine attack', titleEs: 'El ataque a la mina de Reko Diq', notPart: [2],
  introEn: 'Militants stormed a mine in Balochistan on 4 December; Pakistan blames India, which calls that baseless.',
  introEs: 'Hombres armados asaltaron una mina de Baluchistán el 4 de diciembre; Pakistán culpa a la India, que lo rechaza por infundado.',
};
const apply = (raw: unknown, threads = [record()]) => applyStories(threads, offer(threads), raw, events, today);

describe('storiesToName', () => {
  it('offers the unnamed first, then the ones that moved since their sentence was written', () => {
    const old = record({ id: 'old', end: '2026-11-01' });
    const still = { ...named, id: 'still', introAsOf: '2026-12-22' };
    expect(offer([named, record(), old, still, record({ id: 'no', dropped: 'two stories' })]).map((o) => o.id)).toEqual(['reko-diq', 'reko-diq-mine-attack']);
    expect(offer(Array.from({ length: 5 }, (_, i) => record({ id: `s${i}` })))).toHaveLength(STORIES_MAX);
  });

  it('marks the events the session may take out: all of a new story, the later ones of a known one', () => {
    const [fresh, known] = offer([record(), named]);
    expect(fresh.title).toBeUndefined();
    expect(fresh.events.every((e) => e.new)).toBe(true);
    expect(known.title).toBe('The Reko Diq mine attack');
    expect(known.events.filter((e) => e.new).map((e) => e.key)).toEqual(['india/c']);
  });

  it('does not offer one that has fewer than three steps', () => {
    expect(offer([record({ events: ['pakistan/a', 'india/c'] })])).toEqual([]);
  });
});

describe('applyStories', () => {
  it('names a story, takes out what is not of it and gives it its address', () => {
    const { threads: [t], done, refused } = apply({ storylines: [good] });
    expect(refused).toEqual([]);
    expect(done).toEqual(['reko-diq-mine-attack: named']);
    expect(t).toMatchObject({ id: 'reko-diq-mine-attack', events: ['pakistan/a', 'pakistan/b', 'india/c'], removed: ['india/d'], namedOn: today, introAsOf: '2026-12-22', title: { es: 'El ataque a la mina de Reko Diq' } });
  });

  it.each([
    ['a figure nobody stated', { introEn: good.introEn.replace('a mine', 'a mine with 340 workers') }, /figures not in the data/],
    ['a name nobody mentioned', { introEn: good.introEn.replace('which', 'which through Jaishankar') }, /names not in the data/],
    ['a Spanish that is English', { introEs: good.introEn }, /./],
    ['no title', { titleEn: '' }, /missing/],
    ['a story left with one topic', { notPart: [2, 4] }, /fewer than three steps, or one topic/],
  ])('refuses %s and leaves the story as it was', (_, over, why) => {
    const { threads, refused } = apply({ storylines: [{ ...good, ...over }] });
    expect(threads).toEqual([record()]);
    expect(refused[0].reason).toMatch(why);
  });

  it('files the reason when it is not one story, and says so when the session wrote nothing', () => {
    expect(apply({ storylines: [{ id: 'reko-diq', notAStory: 'Two unrelated subjects.' }] }).threads[0]).toMatchObject({ id: 'reko-diq', dropped: 'Two unrelated subjects.' });
    for (const raw of [null, {}, { storylines: 'x' }, { storylines: [{ id: 'other' }] }]) expect(apply(raw)).toMatchObject({ threads: [record()], done: [], refused: [{ where: 'storyline reko-diq' }] });
  });

  it('rewrites the sentence of a known one and nothing else: not its title, nor its events of before', () => {
    const { threads: [t], done } = apply({ storylines: [{ ...good, id: named.id, titleEn: 'Another title for it', notPart: [1, 2, 3], notAStory: 'no' }] }, [named]);
    expect(done).toEqual(['reko-diq-mine-attack: brought up to date']);
    expect(t).toMatchObject({ id: named.id, title: named.title, intro: { en: good.introEn }, introAsOf: '2026-12-22', namedOn: '2026-12-16', events: named.events });
    expect(t.dropped).toBeUndefined();
  });

  it('two stories never share an address', () => {
    const { threads } = apply({ storylines: [good] }, [record(), { ...named, introAsOf: today }]);
    expect(threads.map((t) => t.id)).toEqual(['reko-diq-mine-attack-2026', 'reko-diq-mine-attack']);
  });
});

it('the prompt asks for storylines only on a day that has them', () => {
  expect(editionPrompt(5, 3)).not.toContain('storylines');
  const p = editionPrompt(5, 3, 2);
  expect(p).toContain('You write four things');
  expect(p).toContain('"notAStory"');
  expect(p.match(/"storylines"/g)!.length).toBeGreaterThanOrEqual(2);
});
