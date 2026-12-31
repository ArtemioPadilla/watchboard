import { describe, expect, it } from 'vitest';
import type { Source, TimelineEra } from '../../src/lib/schemas';
import { HISTORY_PER_RUN, batches, checkFact, historyProgress, judgeHistory, pickHistory, unlinkedFacts, withPage, writeSources, type Fact } from './history';

const fact = (over: Partial<Fact> = {}): Fact => ({ tracker: 'mencho-cjng', id: 'nacho', year: 'Jul 29, 2010', title: 'Nacho Coronel Killed — Sinaloa Loses Jalisco Foothold', detail: 'The army killed Ignacio "Nacho" Coronel in Zapopan.', sources: [{ name: 'Reuters', tier: 2 }], ...over });
const PAGE = 'On July 29, 2010 soldiers killed drug lord Ignacio "Nacho" Coronel in a raid in Zapopan. The Sinaloa cartel lost its man in Jalisco.';
const PHRASE = 'soldiers killed drug lord Ignacio "Nacho" Coronel in a raid in Zapopan';

describe('checkFact', () => {
  it('keeps a page that tells it, in another language too when it names the day', () => {
    expect(checkFact(fact(), PHRASE, PAGE)).toEqual({ ok: true });
    const es = 'El Ejército mató a Nacho Coronel en Zapopan el 29 de julio de 2010, informó la Sedena.';
    expect(checkFact(fact(), 'El Ejército mató a Nacho Coronel en Zapopan', es)).toEqual({ ok: true });
    expect(checkFact(fact(), 'El Ejército mató a Nacho Coronel en Zapopan', es.replace('29 de julio', 'verano')).ok).toBe(false);
  });
  it('refuses an invented sentence, another year, other figures and a sentence about something else', () => {
    expect(checkFact(fact(), 'the army shot Coronel at dawn in his house', PAGE)).toMatchObject({ reason: 'the page does not print the sentence' });
    expect(checkFact(fact({ year: 'Jul 29, 2011' }), PHRASE, PAGE)).toMatchObject({ reason: 'the page does not name 2011' });
    expect(checkFact(fact({ title: 'Nacho Coronel Killed With 35 Others' }), PHRASE, PAGE)).toMatchObject({ reason: expect.stringContaining('figures') });
    expect(checkFact(fact(), 'sign up here for our daily newsletter', `${PAGE} Sign up here for our daily newsletter.`)).toMatchObject({ reason: 'the sentence is about something else' });
  });
});

describe('pickHistory', () => {
  const now = new Date('2026-12-24T04:40:00Z');
  const many = (slug: string, n: number) => Array.from({ length: n }, (_, i) => fact({ tracker: slug, id: `${slug}-${i}`, title: i === n - 1 ? 'Bombing of a theatre' : 'A law is signed' }));
  it('goes by what is read, the gravest first, and no topic takes the night', () => {
    const topics = new Map([['quiet', many('quiet', 140)], ['read', many('read', 40)]]);
    const picked = pickHistory(topics, {}, new Map([['read', 9]]), now);
    expect(picked[0]).toEqual({ tracker: 'read', id: 'read-39' });
    expect(picked.filter((p) => p.tracker === 'read')).toHaveLength(15);
    expect(batches(picked).map((b) => b.length)).toEqual([15, 15]);
    expect(pickHistory(topics, {}, new Map(), now, { only: 'quiet' })).toHaveLength(HISTORY_PER_RUN);
  });
  it('waits 45 days for one that was not found', () => {
    const topics = new Map([['t', many('t', 2)]]);
    expect(pickHistory(topics, { t: { 't-0': '2026-12-01', 't-1': '2026-11-01' } }, new Map(), now).map((p) => p.id)).toEqual(['t-1']);
  });
});

describe('the link in the file', () => {
  it('goes to the source it is of, else is one more', () => {
    const url = 'https://www.reuters.com/article/idUS1';
    expect(withPage([{ name: 'SEDENA', tier: 1 }, { name: 'Reuters', tier: 1 }], url, 'Reuters')).toEqual([{ name: 'SEDENA', tier: 1 }, { name: 'Reuters', tier: 2, url }]);
    expect(withPage([{ name: 'SEDENA', tier: 1 }], url, 'x')).toEqual([{ name: 'SEDENA', tier: 1 }, { name: 'Reuters', tier: 2, url }]);
    expect(withPage([], 'https://insightcrime.org/news/a', 'The White House')).toEqual([{ name: 'insightcrime.org', tier: 3, url: 'https://insightcrime.org/news/a' }]);
  });
  it('changes those sources and no other byte, in either layout', () => {
    const eras = [{ era: 'A', events: [{ id: 'a', year: '2010', title: 't', type: 'x', detail: 'd', sources: [{ name: 'AP', tier: 2 }] }, { id: 'b', year: '2011', title: 't', type: 'x', detail: 'd', sources: [{ name: 'BBC', tier: 2 }] }] }] as TimelineEra[];
    const next = new Map<string, Source[]>([['a', [{ name: 'AP', tier: 2 }, { name: 'CNN', tier: 2, url: 'https://cnn.com/a' }]]]);
    for (const text of [`${JSON.stringify(eras, null, 2)}\n`, '[ {"era": "A", "events": [\n  {"id": "a", "year": "2010", "title": "t", "type": "x", "detail": "d", "sources": [{"name": "AP", "tier": 2}]},\n  {"id": "b", "year": "2011", "title": "t", "type": "x", "detail": "\\u00e9", "sources": [{"name": "BBC", "tier": 2}]}\n]} ]']) {
      const out = writeSources(text, next);
      expect(JSON.parse(out)[0].events[0].sources).toEqual(next.get('a'));
      expect(out.slice(out.indexOf('"id": "b"'))).toBe(text.slice(text.indexOf('"id": "b"')));
      expect(unlinkedFacts('t', JSON.parse(out)).map((f) => f.id)).toEqual(['b']);
    }
  });
});

describe('judgeHistory', () => {
  const facts = new Map([['mencho-cjng/nacho', fact()]]);
  const refs = [{ tracker: 'mencho-cjng', id: 'nacho' }];
  const run = (raw: unknown, status = 200) => judgeHistory(refs, facts, raw, async () => ({ status, text: PAGE }));
  const row = { ...refs[0], url: 'https://www.reuters.com/article/idUS1', name: 'Reuters', phrase: PHRASE };
  it('keeps what the page tells and survives any answer', async () => {
    expect((await run([row]))[0]).toMatchObject({ kept: true, sources: [{ name: 'Reuters', tier: 2, url: row.url }] });
    for (const raw of [null, [], [null], [{ ...row, url: 'https://en.wikipedia.org/wiki/Nacho' }], [{ ...row, url: 7 }]]) expect((await run(raw))[0].kept).toBe(false);
    expect((await run([row], 403))[0]).toMatchObject({ kept: false, reason: expect.stringContaining('403') });
  });
});

it('says how many are left and when none will be', () => {
  expect(historyProgress([])).toBeUndefined();
  expect(historyProgress([{ date: '2026-12-25', historyUnlinked: 3600, historyTotal: 7464 }], 40)).toEqual({ total: 7464, unlinked: 3600, perDay: 40, done: '2027-03-25' });
  expect(historyProgress([{ date: '2026-12-25', historyUnlinked: 3600, historyTotal: 7464 }, { date: '2026-12-27', historyUnlinked: 3500, historyTotal: 7464 }])).toMatchObject({ perDay: 50, done: '2027-03-07' });
  expect(historyProgress([{ date: '2026-12-25', historyUnlinked: 10, historyTotal: 20 }])).toMatchObject({ perDay: null, done: null });
});
