import { describe, expect, it } from 'vitest';
import { findThreads, followThreads, indexEvents, isOpen, OPEN_DAYS, phrasesOf, threadSlug, threadSteps, UNNAMED_DAYS, type ThreadEvent, type ThreadRecord } from './threads';

const ev = (tracker: string, id: string, date: string, title: string, detail = '', happening?: string): ThreadEvent => ({ tracker, id, date, title, detail, ...(happening ? { happening } : {}) });
/** News of other things, so that a word's rarity means something. */
const noise: ThreadEvent[] = Array.from({ length: 120 }, (_, i) =>
  ev(`topic-${i % 9}`, `n${i}`, `2026-${String(1 + (i % 11)).padStart(2, '0')}-${String(1 + (i % 27)).padStart(2, '0')}`, `Senate committee ${i} debates budget item ${i * 7}`, `The committee in Region${i} debated the item ${i * 7} on Monday.`));
const mine: ThreadEvent[] = [
  ev('pakistan', 'a', '2026-12-04', 'Militants attack Reko Diq camp', 'Gunmen stormed the Reko Diq project in Balochistan, Barrick said.'),
  ev('india-pakistan', 'b', '2026-12-10', 'Barrick suspends Reko Diq work after militants attack', 'The miner Barrick halted Reko Diq in Balochistan after militants entered the camp.'),
  ev('pakistan', 'c', '2026-12-15', 'Militants behind Reko Diq camp raid named', 'An inquiry into Reko Diq in Balochistan named the militants who entered the Barrick camp.'),
];
const at = '2026-12-16';
const find = (events: ThreadEvent[], day = at) => findThreads(indexEvents([...noise, ...events]), day);

describe('findThreads', () => {
  it('finds the name several topics start to use at once', () => {
    const [t, ...rest] = find(mine);
    expect(rest).toEqual([]);
    expect(t).toMatchObject({ trackers: ['india-pakistan', 'pakistan'], start: '2026-12-04', end: '2026-12-15', events: ['pakistan/a', 'india-pakistan/b', 'pakistan/c'] });
    expect(t.phrase).toContain('Reko Diq');
  });

  it('asks for two topics, three facts and events that share more than the name', () => {
    expect(find(mine.map((e) => ({ ...e, tracker: 'pakistan' })))).toEqual([]);
    expect(find(mine.slice(0, 2))).toEqual([]);
    expect(find(mine.map((e) => ({ ...e, happening: 'hp-1' })))).toEqual([]);
    const apart = ['Reko Diq gold price', 'Reko Diq football final', 'Reko Diq weather alert'].map((title, i) => ev(`t${i}`, `x${i}`, `2026-12-0${i + 1}`, title, `Something about Place${i} happened.`));
    expect(find(apart)).toEqual([]);
  });

  it('a name used for months is a subject, not a story', () => {
    const before = Array.from({ length: 8 }, (_, i) => ev('pakistan', `old${i}`, `2026-0${i + 1}-10`, `Reko Diq financing talks, round ${i}`, `Barrick and Balochistan talked about Reko Diq financing in 2026.`));
    expect(find([...before, ...mine])).toEqual([]);
  });

  it("a topic's own name is no story", () => {
    expect(find(mine.map((e) => (e.tracker === 'pakistan' ? { ...e, tracker: 'reko-diq' } : e))).filter((t) => t.anchor.join(' ') === 'reko diq')).toEqual([]);
  });
});

describe('phrasesOf', () => {
  it('takes pairs from the headline, and names from the prose', () => {
    const p = phrasesOf('Militants attack the Reko Diq camp', "He said Eisenkot's government fell.");
    expect(p.has('reko diq')).toBe(true);
    expect(p.get('eisenkot')).toBe('Eisenkot');
    expect([...p.keys()].some((k) => /\bthe\b/.test(k))).toBe(false);
  });
});

describe('threadSteps', () => {
  it('events of one happening, or that say the same a day apart, are one step', () => {
    const steps = threadSteps([
      ev('b', '2', '2026-12-05', 'Barrick suspends Reko Diq work after attack'),
      ev('a', '1', '2026-12-04', 'Militants attack Reko Diq camp, eight killed'),
      ev('c', '3', '2026-12-05', 'Reko Diq work suspended: Barrick suspends project'),
      ev('d', '4', '2026-12-20', 'Pakistan blames India', '', 'hp'),
      ev('e', '5', '2026-12-22', 'New Delhi accused over the mine', '', 'hp'),
    ].map((e) => ({ ...e, date: e.date! })));
    expect(steps.map((s) => s.map((e) => e.id))).toEqual([['1'], ['2', '3'], ['4', '5']]);
  });

  it('the same words a week apart are two steps', () => {
    expect(threadSteps(['2026-12-01', '2026-12-08', '2026-12-15'].map((date, i) => ({ date, title: 'Talks resume in Abu Dhabi', id: i }))).length).toBe(3);
  });
});

describe('followThreads', () => {
  const ix = indexEvents([...noise, ...mine, ev('afghanistan', 'd', '2026-12-20', 'Kabul denies sheltering Reko Diq militants', 'Kabul denied a role in Reko Diq, in Balochistan, to Barrick.')]);
  const [found] = followThreads(ix, [], at);
  const named: ThreadRecord = { ...found, id: 'reko-diq-mine-attack', title: { en: 'The Reko Diq mine attack', es: 'El ataque a la mina de Reko Diq' }, intro: { en: 'x', es: 'x' } };

  it('adds what comes later to a story it knows, under the address it has', () => {
    const [t, ...rest] = followThreads(ix, [named], '2026-12-21');
    expect(rest).toEqual([]);
    expect(t).toMatchObject({ id: 'reko-diq-mine-attack', end: '2026-12-20', trackers: ['afghanistan', 'india-pakistan', 'pakistan'] });
  });

  it('does not bring back an event somebody took out, nor a story somebody turned down', () => {
    expect(followThreads(ix, [{ ...named, events: ['pakistan/a', 'pakistan/c'], removed: ['india-pakistan/b'] }], at)[0].events).toEqual(['pakistan/a', 'pakistan/c']);
    const [dropped, ...rest] = followThreads(ix, [{ ...found, dropped: 'two stories' }], '2026-12-21');
    expect(rest).toEqual([]);
    expect(dropped.events).toEqual(found.events);
  });

  it('forgets one nobody named, and keeps the named ones for good', () => {
    const later = new Date(Date.parse('2026-12-15') + (UNNAMED_DAYS + 1) * 864e5).toISOString().slice(0, 10);
    expect(followThreads(ix, [{ ...found, events: ['pakistan/a', 'pakistan/c'] }], later)).toEqual([]);
    expect(followThreads(ix, [named], later).map((t) => t.id)).toEqual(['reko-diq-mine-attack']);
    expect(isOpen({ end: '2026-12-01' }, `2026-12-${1 + OPEN_DAYS}`)).toBe(true);
    expect(isOpen({ end: '2026-12-01' }, `2026-12-${2 + OPEN_DAYS}`)).toBe(false);
  });

  it('one matter under two names is one story, and the newer address leads to it (audit h3b 23)', () => {
    const war = [
      ev('ukraine-war', 'p', '2026-12-11', 'Trump says Putin agreed to holiday ceasefires'), ev('ukraine', 'q', '2026-12-14', 'Russia confirms three holiday ceasefires'),
      ev('ukraine-war', 'r', '2026-12-23', 'Christmas truce begins across the front'), ev('ukraine', 's', '2026-12-24', 'Zelensky asks to extend the Christmas truce'),
    ];
    const two = indexEvents([...noise, ...war]);
    const story = (id: string, anchor: string[], events: string[], foundOn: string): ThreadRecord => ({ id, anchor, phrase: anchor.join(' '), title: { en: id, es: id }, intro: { en: 'x', es: 'x' }, trackers: ['ukraine', 'ukraine-war'], start: '2026-12-11', end: '2026-12-24', events, foundOn });
    const out = followThreads(two, [
      story('christmas-truce', ['christma', 'truce'], ['ukraine-war/r', 'ukraine/s'], '2026-12-24'),
      story('holiday-ceasefires', ['holiday', 'ceasefire'], ['ukraine-war/p', 'ukraine/q', 'ukraine/s'], '2026-12-15'),
    ], '2026-12-24');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'holiday-ceasefires', aliases: ['christmas-truce'], events: ['ukraine-war/p', 'ukraine/q', 'ukraine-war/r', 'ukraine/s'] });
  });

  it('an event that no longer exists leaves the story', () => {
    expect(followThreads(ix, [{ ...named, events: [...named.events, 'pakistan/gone'] }], at)[0].events).toEqual(found.events);
  });
});

it('an address comes from the title', () => {
  expect(threadSlug('The Reko Diq mine attack')).toBe('reko-diq-mine-attack');
  expect(threadSlug("Hezbollah’s protests in Beirut")).toBe('hezbollahs-protests-in-beirut');
  expect(threadSlug('Arrest of Ángel Aguirre')).toBe('arrest-of-angel-aguirre');
});

it('two steps of one day: the answer comes after what it answers, whatever the topic is called', () => {
  const steps = threadSteps([
    { date: '2026-12-10', title: 'US congratulates new Israeli PM Eisenkot, urges progress on Gaza peace plan' },
    { date: '2026-12-10', title: "Knesset approves Eisenkot's government 58-50, ending Netanyahu's tenure" },
  ]);
  expect(steps.map((s) => s[0].title.split(' ')[0])).toEqual(['Knesset', 'US']);
});
