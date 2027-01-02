import { describe, expect, it } from 'vitest';
import { eventLink } from './event-link';
import { storylineCardText } from './storyline-card';
import { dayName, otherStorylines, stepText, storylineCardPath, storylineJsonLd, storylineMeta, storylinePath, storylineView, type Storyline, type StorylineDeps, type StorylineEvent } from './storylines';

const ev = (tracker: string, id: string, date: string, over: Partial<StorylineEvent> = {}): StorylineEvent =>
  ({ tracker, id, date, title: `Title ${id}`, detail: `Detail of ${id}. And more.`, outlets: [{ name: 'Reuters', tier: 2 }], ...over });
const story = (over: Partial<Storyline> = {}): Storyline => ({
  id: 'mine-attack', title: { en: 'The mine attack', es: 'El ataque a la mina' }, intro: { en: 'Militants stormed a mine.', es: 'Hombres armados asaltaron una mina.' },
  trackers: ['pakistan', 'india'], start: '2026-12-04', end: '2026-12-22', open: true,
  steps: [[ev('pakistan', 'a', '2026-12-04')], [ev('pakistan', 'b', '2026-12-21', { detail: 'Detail of b, told at more length. And more.' }), ev('india', 'b2', '2026-12-21', { outlets: [{ name: 'BBC', tier: 2 }] })], [ev('india', 'c', '2026-12-22', { unverified: true })]], ...over,
});
const es: Record<string, string> = { 'Title a': 'Título a', 'Detail of a. And more.': 'Detalle de a. Y más.', 'Title b2': 'Título b2' };
const deps: StorylineDeps = {
  basePath: '/', topic: (slug) => ({ name: slug.toUpperCase() }),
  link: (e) => eventLink({ tracker: e.tracker, id: e.id, day: e.date }, 'en', '/'), translate: (t) => es[t],
};

describe('storylineView', () => {
  it('tells each fact once, in order, and names the other topics that tell it', () => {
    const v = storylineView(story(), 'en', deps, '2026-12-22');
    expect(v.stepList.map((s) => [s.n, s.day, s.title.text])).toEqual([[1, '2026-12-04', 'Title a'], [2, '2026-12-21', 'Title b'], [3, '2026-12-22', 'Title c']]);
    expect(v.stepList[1].also).toEqual([{ name: 'INDIA', href: '/india/events/2026-12-21-b2/' }]);
    expect(v.stepList[2].unverified).toBe(true);
    expect(v.when).toBe('3 steps, last on December 22');
    expect(v.topicLinks[0]).toEqual({ name: 'PAKISTAN', href: '/pakistan/' });
  });

  it('dates a step by its first event when two topics file the fact a day apart', () => {
    const steps = [[ev('pakistan', 'a', '2026-12-04')], [ev('pakistan', 'b', '2026-12-21'), ev('india', 'b2', '2026-12-22', { detail: 'The fuller text of the two, which speaks for the step.' })], [ev('india', 'c', '2026-12-21')]];
    const v = storylineView(story({ steps }), 'en', deps, '2026-12-22');
    expect(v.stepList.map((s) => [s.day, s.title.text])).toEqual([['2026-12-04', 'Title a'], ['2026-12-21', 'Title b2'], ['2026-12-21', 'Title c']]);
  });

  it('in Spanish prefers the event that has Spanish, marks what stays in English and leaves out untranslated prose', () => {
    const v = storylineView(story(), 'es', deps, '2026-12-22');
    expect(v.stepList[0]).toMatchObject({ title: { text: 'Título a' }, text: 'Detalle de a. Y más.', when: '4 de diciembre' });
    expect(v.stepList[1]).toMatchObject({ title: { text: 'Título b2' }, topic: { name: 'INDIA', href: '/es/india/' } });
    expect(v.stepList[1].text).toBeUndefined();
    expect(v.stepList[2].title).toEqual({ text: 'Title c', lang: 'en' });
    expect(v.when).toBe('3 pasos; el último, el 22 de diciembre');
  });

  it('one that stopped says from when to when', () => {
    expect(storylineView(story({ open: false }), 'en', deps, '2026-12-22').when).toBe('3 steps, from December 4 to December 22');
    expect(storylineView(story({ open: false }), 'es', deps, '2027-02-01').when).toBe('3 pasos, del 4 de diciembre al 22 de diciembre de 2026');
    expect(storylineView(story({ open: false, end: '2027-01-02' }), 'en', deps, '2027-02-01').when).toBe('3 steps, from December 4, 2026 to January 2');
  });

  it('writes the year when the story is of another one, or crosses two', () => {
    expect(storylineView(story(), 'en', deps, '2027-02-01').when).toBe('3 steps, last on December 22, 2026');
    const two = story({ end: '2027-01-02', steps: [...story().steps.slice(0, 2), [ev('india', 'd', '2027-01-02')]] });
    expect(storylineView(two, 'en', deps, '2027-01-03').stepList.map((s) => s.when)).toEqual(['December 4, 2026', 'December 21, 2026', 'January 2, 2027']);
    expect(dayName('2026-12-04', 'es', '2026')).toBe('4 de diciembre');
  });
});

describe('stepText', () => {
  it('keeps whole sentences and stops before it is long', () => {
    expect(stepText('One. Two.')).toBe('One. Two.');
    expect(stepText(`A${'a'.repeat(200)}. B${'b'.repeat(200)}.`)).toBe(`A${'a'.repeat(200)}.`);
    expect(stepText(`${'word '.repeat(120)}.`).length).toBeLessThanOrEqual(340);
    expect(stepText('La cumbre la organiza el presidente de EE. UU. en Miami.')).toBe('La cumbre la organiza el presidente de EE. UU. en Miami.');
  });
});

describe('addresses and cards', () => {
  it('each language has its own', () => {
    expect(storylinePath('en', '/', 'x')).toBe('/storylines/x/');
    expect(storylinePath('es', '/', 'x')).toBe('/es/hilos/x/');
    expect(storylinePath('es', '/')).toBe('/es/hilos/');
    expect(storylineCardPath('es', '/', 'x')).toBe('/og/hilos/x.png');
    expect(storylineCardText(story(), 'es')).toMatchObject({ kicker: 'Hilo', title: 'El ataque a la mina', foot: '3 pasos; el último, el 22 de diciembre de 2026' });
    expect(storylineMeta(story(), 'en')).toEqual({ title: 'The mine attack: the story in order', description: 'Militants stormed a mine.' });
  });

  it('the structured data lists the steps', () => {
    const ld = storylineJsonLd(storylineView(story(), 'en', deps, '2026-12-22'), 'en', 'https://watchboard.dev/') as { url: string; dateModified: string; mainEntity: { numberOfItems: number; itemListElement: { url: string }[] } };
    expect(ld).toMatchObject({ url: 'https://watchboard.dev/storylines/mine-attack/', dateModified: '2026-12-22', mainEntity: { numberOfItems: 3 } });
    expect(ld.mainEntity.itemListElement[0].url).toBe('https://watchboard.dev/pakistan/events/2026-12-04-a/');
  });
});

it('the other stories are the ones that share topics', () => {
  const near = story({ id: 'near', trackers: ['india'] });
  expect(otherStorylines(story(), [story(), near, story({ id: 'far', trackers: ['brazil'] }), story({ id: 'both' })]).map((s) => s.id)).toEqual(['both', 'near']);
});
