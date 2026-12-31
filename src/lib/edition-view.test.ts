import { describe, expect, it } from 'vitest';
import type { Edition } from './edition';
import { archiveMonths, editionCardPath, editionHeading, editionMeta, editionPath, editionView, readingMinutes, shortDay, type EditionDeps } from './edition-view';
import { editionFeedItem } from './edition-feed';
import { daysLate, publishTime, staleNote } from './edition-stale';
import { editionCardText } from './edition-card';

const story = (n: number, over: Partial<Edition['stories'][number]> = {}): Edition['stories'][number] => ({
  tracker: `topic-${n}`, eventId: `ev-${n}`, day: '2026-12-21', kind: 'other', conflict: false,
  title: { en: `Headline number ${n} & more`, es: `Titular número ${n}` }, text: { en: `Text ${n}.`, es: `Texto ${n}.` },
  sources: [{ name: 'Reuters', url: 'https://reuters.com/a?b=1&c=2', tier: 2 }], outlets: 4, ...over,
});
const edition = (date = '2026-12-22', over: Partial<Edition> = {}): Edition => ({
  version: 1, date, generatedAt: `${date}T12:01:00Z`, considered: 181,
  stories: [story(1, { why: { en: 'Because.', es: 'Porque sí.' }, alsoIn: [{ tracker: 'topic-9', eventId: 'ev-9', day: '2026-12-21' }] }), story(2), story(3)],
  next: [{ day: '2026-12-24', tracker: 'topic-2', eventId: 'ev-2', eventDay: '2026-12-21', text: { en: 'A truce starts.', es: 'Empieza una tregua.' } }],
  provenance: { method: 'llm', generatedAt: `${date}T12:01:00Z`, pipeline: 'edition' }, ...over,
});
const deps = (over: Partial<EditionDeps> = {}): EditionDeps => ({
  basePath: '/', editions: [{ date: '2026-12-22' }, { date: '2026-12-21' }, { date: '2026-12-18' }],
  tracker: (slug) => ({ name: slug.toUpperCase() }), event: (_t, id) => (id === 'ev-3' ? null : { day: '2026-12-21' }), ...over,
});

describe('editionView', () => {
  it('a Spanish story goes without its "why it matters" when nobody wrote it in Spanish', () => {
    const e = { ...edition(), stories: [story(1, { why: { en: 'Because.' } })] };
    expect(editionView(e, 'en', deps()).stories[0].why?.text).toBe('Because.');
    expect(editionView(e, 'es', deps()).stories[0].why).toBeUndefined();
  });
  it('English headlines open the event, Spanish ones the topic in Spanish with the event beside it', () => {
    const en = editionView(edition(), 'en', deps());
    const es = editionView(edition(), 'es', deps());
    expect(en.stories[0].href).toBe('/topic-1/events/2026-12-21-ev-1/');
    expect(en.stories[0].eventHref).toBeUndefined();
    expect(es.stories[0].href).toBe('/es/topic-1/');
    expect(es.stories[0].eventHref).toBe('/topic-1/events/2026-12-21-ev-1/');
    expect(es.stories[0].alsoIn).toEqual([{ name: 'TOPIC-9', href: '/es/topic-9/' }]);
  });

  it('a Spanish headline opens the event once its page exists in Spanish', () => {
    const event: EditionDeps['event'] = (_t, id) => (id === 'ev-3' ? null : { day: '2026-12-21', ...(id === 'ev-2' ? {} : { es: true as const }) });
    const es = editionView(edition(), 'es', deps({ event }));
    expect(es.stories[0]).toMatchObject({ href: '/es/topic-1/events/2026-12-21-ev-1/', alsoIn: [{ name: 'TOPIC-9', href: '/es/topic-9/events/2026-12-21-ev-9/' }] });
    expect(es.stories[0].eventHref).toBeUndefined();
    expect(es.stories[1]).toMatchObject({ href: '/es/topic-2/', eventHref: '/topic-2/events/2026-12-21-ev-2/' });
    expect(es.next[0].href).toBe('/es/topic-2/');
  });

  it('an event that no longer exists sends the reader to its topic, never to a 404', () => {
    expect(editionView(edition(), 'en', deps()).stories[2].href).toBe('/topic-3/');
    expect(editionView(edition(), 'es', deps()).stories[2].eventHref).toBeUndefined();
  });

  it('a story without Spanish keeps title and text in English together, and says so', () => {
    const e = edition('2026-12-22', { stories: [story(1, { title: { en: 'Only English title', es: 'Solo el título' }, text: { en: 'Only English.' } }), story(2), story(3)] });
    const [s] = editionView(e, 'es', deps()).stories;
    expect(s.title).toEqual({ text: 'Only English title', lang: 'en' });
    expect(s.text).toEqual({ text: 'Only English.', lang: 'en' });
    expect(editionView(e, 'en', deps()).stories[0].title.lang).toBeUndefined();
  });

  it('takes the picture of the event, or of the same fact in another tracker', () => {
    const only9 = deps({ event: (_t, id) => ({ day: '2026-12-21', ...(id === 'ev-9' ? { image: { src: 'https://x/y.jpg', credit: 'AFP' } } : {}) }) });
    const v = editionView(edition(), 'en', only9);
    expect(v.stories[0].image?.src).toBe('https://x/y.jpg');
    expect(v.stories[1].image).toBeUndefined();
  });

  it('links the storyline of a story, whichever topic of it is a step', () => {
    const line = { title: 'The mine attack', href: '/storylines/mine-attack/', steps: 5 };
    const v = editionView(edition(), 'en', deps({ storyline: (_t, id) => (id === 'ev-9' || id === 'ev-3' ? line : undefined) }));
    expect(v.stories.map((s) => s.storyline)).toEqual([line, undefined, line]);
    expect(editionView(edition(), 'en', deps()).stories[0].storyline).toBeUndefined();
  });

  it('links the editions before and after it, and never calls one "yesterday\'s"', () => {
    const v = editionView(edition(), 'es', deps());
    expect(v.previous).toMatchObject({ href: '/es/hoy/2026-12-21/', label: 'La edición anterior, 21 de diciembre' });
    expect(v.newer).toBeUndefined();
    const old = editionView(edition('2026-12-21'), 'en', deps());
    expect(old.previous?.label).toBe('Previous edition, December 18');
    expect(old.newer).toMatchObject({ href: '/today/2026-12-22/', label: 'Next edition, December 22' });
  });

  it('says how many stories, how long and out of how many', () => {
    expect(editionView(edition(), 'en', deps()).lede).toBe('Three stories, one minute. Chosen from 181 events of the last three days.');
    expect(editionView(edition(), 'es', deps()).lede).toBe('Tres historias, un minuto. Elegidas entre 181 hechos de los últimos tres días.');
    expect(readingMinutes([Array(500).fill('w').join(' ')])).toBe(2);
  });
});

describe('dates, addresses and texts around it', () => {
  it('writes dates as each language does', () => {
    expect(editionHeading('2026-12-22', 'en')).toBe('Tuesday, December 22');
    expect(editionHeading('2026-12-22', 'es')).toBe('Martes 22 de diciembre');
    expect(shortDay('2026-12-24', 'en')).toBe('Thu, Dec 24');
    expect(shortDay('2026-12-24', 'es')).toBe('jue 24 dic');
  });
  it('addresses', () => {
    expect([editionPath('en', '/'), editionPath('es', '/', '2026-12-22'), editionCardPath('es', '/', '2026-12-22')]).toEqual(['/today/', '/es/hoy/2026-12-22/', '/og/hoy/2026-12-22.png']);
  });
  it('title and description name the day and the lead story', () => {
    expect(editionMeta(edition(), 'es', true).title).toBe('Hoy: Martes 22 de diciembre de 2026');
    expect(editionMeta(edition(), 'en').title).toBe('Edition of Tuesday, December 22, 2026');
    expect(editionMeta(edition(), 'es')).toEqual({ title: 'Edición del martes 22 de diciembre de 2026', description: 'Titular número 1, y dos historias más, con sus fuentes.' });
  });
  it('a Spanish description uses a Spanish headline when the lead is still English', () => {
    const e = edition('2026-12-22', { stories: [story(1, { title: { en: 'English lead' }, text: { en: 'English text.' } }), story(2), story(3)] });
    expect(editionMeta(e, 'es').description).toBe('Titular número 2, y dos historias más, con sus fuentes.');
  });
  it('the archive goes by month, newest first', () => {
    const m = archiveMonths([edition('2026-11-30'), edition('2026-12-22'), edition('2026-12-21')], 'en');
    expect(m.map((x) => [x.label, x.editions.map((e) => e.date)])).toEqual([['December 2026', ['2026-12-22', '2026-12-21']], ['November 2026', ['2026-11-30']]]);
  });
  it('the feed item carries the whole edition, escaped, and the AI label', () => {
    const it_ = editionFeedItem(editionView(edition(), 'en', deps()), 'en', '2026-12-22T12:01:00Z', 'https://watchboard.dev/', '/');
    expect(it_.link).toBe('https://watchboard.dev/today/2026-12-22/');
    expect(it_.content).toContain('Headline number 1 &amp; more');
    expect(it_.content).toContain('https://reuters.com/a?b=1&amp;c=2');
    expect(it_.content).toContain('A truce starts.');
    expect(it_.description).toContain('AI-generated');
  });
  it('the card shows three headlines and counts the rest', () => {
    const five = edition('2026-12-22', { stories: [1, 2, 3, 4, 5].map((n) => story(n)) });
    expect(editionCardText(five, 'es')).toMatchObject({ kicker: 'Hoy', headlines: ['Titular número 1', 'Titular número 2', 'Titular número 3'], more: 'y 2 más' });
  });
});

describe('the note that the edition is not of today', () => {
  it('goes by the reader\'s calendar', () => {
    expect(daysLate('2026-12-22', new Date(2026, 11, 22, 8))).toBe(0);
    expect(daysLate('2026-12-22', new Date(2026, 11, 21, 23))).toBe(0);
    expect(daysLate('2026-12-22', new Date(2026, 11, 23, 0, 5))).toBe(1);
  });
  it('says how many days once it is more than one', () => {
    const words = { soon: 'sale a las {time}', late: 'todavía no sale', since: 'desde el 22 de diciembre (hace {n} días)' };
    const at = (now: Date) => staleNote('2026-12-22', '11:43', words, now, 'es');
    expect(at(new Date(2026, 11, 22, 20))).toBeNull();
    expect(at(new Date('2026-12-23T23:00:00Z'))).toBe('todavía no sale');
    expect(at(new Date(2026, 11, 30, 8))).toBe('desde el 22 de diciembre (hace 8 días)');
    expect(at(new Date(2027, 0, 21, 8))).toBe('desde el 22 de diciembre (hace 30 días)');
  });
  it('gives an hour only while it is ahead', () => {
    expect(publishTime('11:43', new Date('2026-12-23T08:00:00Z'))?.toISOString()).toBe('2026-12-23T12:10:00.000Z');
    expect(publishTime('11:43', new Date('2026-12-23T15:00:00Z'))).toBeNull();
    // The reader's day, not UTC's: six in the evening in Mexico is already tomorrow there.
    const zone = process.env.TZ;
    process.env.TZ = 'America/Mexico_City';
    try {
      expect(publishTime('11:43', new Date('2027-01-01T00:14:00Z'))).toBeNull();
      expect(publishTime('11:43', new Date('2027-01-01T10:00:00Z'))?.toISOString()).toBe('2027-01-01T12:10:00.000Z');
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });
});
