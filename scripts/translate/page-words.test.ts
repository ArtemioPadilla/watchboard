import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { firstScreen, pageWords } from './page-words';
import { FIGURES_FILE, NAMES_FILE } from './priority';
import { buildStringTable, emptyMemory, remember } from './string-table';

let dir: string;
const put = (rel: string, v: unknown) => {
  const p = join(dir, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, typeof v === 'string' ? v : JSON.stringify(v));
};
const texts = (slug: string, locale: string) =>
  Object.fromEntries(pageWords(dir, slug, locale).map((f) => [f.rel, (f.data as { texts: string[] }).texts]));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'words-'));
  put('zzyzx/tracker.json', {
    slug: 'zzyzx', shortName: 'Zzyzx Shock', eraLabel: 'The siege', navSections: [{ id: 'sec-map', label: 'Venues Map' }],
    map: { categories: [{ id: 'a', label: 'Airstrike' }, { id: 'b', label: 'Airstrike' }] },
  });
  put('zzyzx/data/kpis.json', [{ value: '1,200', delta: 'Blockade reinstated' }, { value: '13 killed', deltaDetail: { value: 2, period: 'since the truce' } }]);
  put('zzyzx/data/casualties.json', [{ killed: 12, injured: 'Unclear, morgues are full' }]);
  put('zzyzx/data/econ.json', '{ not json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('pageWords', () => {
  it("a topic's own names, once each, and the figures written in words", () => {
    expect(texts('zzyzx', 'fr')).toEqual({
      [NAMES_FILE]: ['Zzyzx Shock', 'The siege', 'Venues Map', 'Airstrike'],
      [FIGURES_FILE]: ['Blockade reinstated', 'since the truce', 'Unclear, morgues are full'],
    });
  });

  it('the line that says where a figure comes from, when it is more than a name', () => {
    put('zzyzx/data/kpis.json', [{ value: '1', source: 'INEGI' }, { value: '2', source: 'Calculated from the statement of Feb 1, 2021' }]);
    expect(texts('zzyzx', 'es')[FIGURES_FILE]).toContain('Calculated from the statement of Feb 1, 2021');
    expect(texts('zzyzx', 'es')[FIGURES_FILE]).not.toContain('INEGI');
  });

  it('in Spanish, not what the table of names or the rules of the figures already say', () => {
    expect(texts('zzyzx', 'es')[FIGURES_FILE]).not.toContain('13 killed');
    put('yemen-conflict/tracker.json', { slug: 'yemen-conflict', shortName: 'Yemen Conflict' });
    expect(texts('yemen-conflict', 'es')).toEqual({});
    expect(texts('yemen-conflict', 'fr')).toEqual({ [NAMES_FILE]: ['Yemen Conflict'] });
  });

  it("with the names, the title of an active topic's newest event", () => {
    put('zzyzx/data/events/2026-12-20.json', [{ title: 'The older one' }]);
    put('zzyzx/data/events/2026-12-22.json', [{ title: 'Truce signed in Zzyzx' }, { title: 'Second of the day' }]);
    expect(texts('zzyzx', 'es')[NAMES_FILE]).not.toContain('Truce signed in Zzyzx');
    put('zzyzx/tracker.json', { slug: 'zzyzx', shortName: 'Zzyzx Shock', status: 'active' });
    expect(texts('zzyzx', 'es')[NAMES_FILE]).toEqual(['Zzyzx Shock', 'Truce signed in Zzyzx']);
  });

  it('what the page shows first: the newest facts whole, the chapters, the people, the notes on the dead', () => {
    const event = (n: number) => ({ id: `e${n}`, year: `Dec ${n}, 2026`, title: `${['ports', 'mines', 'roads', 'farms', 'banks', 'ships', 'rains', 'towns', 'trees'][n - 1]}`, detail: `Detail ${n}.`, sources: [], ...(n === 9 ? { whyItMatters: 'It changes the vote.', confidenceReason: 'Only one witness saw it. The page returned HTTP 403.' } : {}) });
    for (let n = 1; n <= 9; n++) put(`zzyzx/data/events/2026-12-0${n}.json`, [event(n)]);
    put('zzyzx/data/timeline.json', [{ era: 'The siege (2025)', events: [] }]);
    put('zzyzx/data/political.json', Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, name: 'N', role: `Role ${i}` })));
    put('zzyzx/data/casualties.json', [{ category: 'Civilians', note: 'As the council counts them.' }]);
    const [file] = firstScreen(dir, 'zzyzx');
    const data = file.data as { events: { title: string }[]; people: { role: string }[]; chapters: unknown };
    expect(data.events.map((e) => e.title)).toEqual(['trees', 'towns', 'rains', 'ships', 'banks', 'farms']);
    // The note as the page gives it: without what it says about the run.
    expect(data.events[0]).toMatchObject({ whyItMatters: 'It changes the vote.', note: 'Only one witness saw it.' });
    expect(data.people.map((x) => x.role)).toEqual(['Role 0', 'Role 1', 'Role 2', 'Role 3', 'Role 4', 'Role 5']);
    expect(data.chapters).toEqual([{ era: 'The siege (2025)' }]);
    expect(firstScreen(dir, 'nobody')).toEqual([]);
  });

  it('nothing for a folder that is not a topic', () => expect(pageWords(dir, 'nobody', 'es')).toEqual([]));

  it('only what the memory lacks is sent, with where it comes from', () => {
    const memory = emptyMemory('fr');
    const table = () => buildStringTable({ files: pageWords(dir, 'zzyzx', 'fr'), trackerRank: new Map(), memory, now: Date.parse('2026-12-22T00:00:00Z'), maxChars: 1000, maxChunks: 2 }).chunks.flat();
    expect(table()[0]).toMatchObject({ text: 'Zzyzx Shock', f: 'tracker.json texts[]', src: 'zzyzx/tracker.json' });
    remember(memory, table().map((i) => ({ item: i, translation: `${i.text} (fr)` })) as never, '2026-12-22');
    expect(table()).toEqual([]);
  });
});
