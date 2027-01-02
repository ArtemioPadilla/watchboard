import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FeatureCollection } from 'geojson';
import { describe, expect, it } from 'vitest';
import { RecapPlanSchema, REEL_MAX, recapTimeline } from './recap';
import { MAX_STORIES, TARGET_SECONDS, buildPlan, candidates, checkPick, choose, estimatedSeconds, frame, leaveOut, recognised, yearPage, type PageRead, type RecapPick, type Verdict } from './recap-year';
import { atWidth, credit, strip, usable, CREDIT_MAX } from './recap-photos';
import { pathsOf, photoPrompt, pickPrompt, repairPrompt } from './recap-prompt';
import type { TrackerEvent } from './data';

const world = JSON.parse(readFileSync(join(import.meta.dirname, 'geo/world-110m.json'), 'utf8')) as FeatureCollection;
const UNTIL = '2026-12-30';
const pick = (o: Partial<RecapPick> = {}): RecapPick => ({
  id: 'lula', date: '2026-10-25', rank: 1,
  en: { text: 'Brazil gives President Lula a fourth term.', highlight: 'fourth term', value: '51.7%', label: 'of the runoff vote', place: 'Brasília' },
  es: { text: 'Brasil da a Lula un cuarto mandato.', highlight: 'cuarto mandato', value: '51.7%', label: 'de los votos de la segunda vuelta', place: 'Brasilia' },
  lat: -15.8, lon: -47.9, country: 'Brazil',
  sources: [{ name: 'Al Jazeera', url: 'https://www.aljazeera.com/a' }], photos: [], ...o,
});
const page = (text: string, o: Partial<PageRead> = {}): Map<string, PageRead> => new Map([['https://www.aljazeera.com/a', { url: '', ok: true, text: text + ' '.repeat(10) + 'More about the vote and the count. '.repeat(30), ...o }]]);
const GOOD = 'Brazil: President Lula wins a fourth term in Brasília, with 51.7% of the runoff vote.';
const check = (p: unknown, reads = page(GOOD), e: 'year' | 'good' = 'year') => checkPick(p, e, 2026, UNTIL, reads, world);
const why = (r: ReturnType<typeof check>) => ('problems' in r ? r.problems.join('; ') : '');

describe('a story against the pages it cites', () => {
  it('passes with its figure and its source', () => {
    const r = check(pick());
    expect(r).toMatchObject({ ok: { source: { name: 'Al Jazeera', tier: 2 } } });
    expect('ok' in r && r.ok.noFigure).toBeFalsy();
  });
  it('loses a figure that no page prints, and says which page was read', () => {
    const r = check(pick(), page('Brazil: President Lula wins a fourth term in Brasília in the runoff vote.'));
    expect('ok' in r && r.ok.noFigure).toContain('does not print 51.7%');
  });
  it('fails without a page that could be read, is about it, or came after it', () => {
    expect(why(check(pick(), new Map()))).toContain('could not be read');
    expect(why(check(pick(), page('A recipe for bread with seeds.')))).toContain('about this');
    expect(why(check(pick(), page(GOOD, { publishedAt: '2026-09-01' })))).toContain('before it happened');
  });
  it('fails when only a local station, a wiki or an unlisted site tells it', () => {
    expect(why(check(pick({ sources: [{ name: 'OPB (AP)', url: 'https://www.opb.org/a' }] })))).toContain('no source of tier');
  });
  it('good news rests on someone known, not on any site that prints the figure', () => {
    const at = (name: string, url: string) => check(pick({ sources: [{ name, url }] }), new Map([[url, { ...page(GOOD).get('https://www.aljazeera.com/a')! }]]), 'good');
    expect(why(at('MapMyTimes', 'https://mapmytimes.com/articles/a'))).toContain('no source that is');
    expect(why(at('Fake', 'https://notmongabay.com/a'))).toContain('no source that is');
    expect(at('Mongabay', 'https://news.mongabay.com/a')).toMatchObject({ ok: { source: { name: 'Mongabay', tier: 3 } } });
    for (const url of ['https://www.who.int/a', 'https://www.euronews.com/a', 'https://www.cidrap.umn.edu/a', 'https://www.ox.ac.uk/a', 'https://www.hrw.org/a']) expect(recognised({ name: '', url }), url).toBe(true);
    for (const url of ['https://thewhistler.ng/a', 'https://education.com/a', 'nothing']) expect(recognised({ name: 'x', url }), url).toBe(false);
  });
  it('a median is "mediana" in Spanish', () => {
    const p = pick({ en: { ...pick().en, label: 'median share of the runoff vote' }, es: { ...pick().es, label: 'de participación media en la segunda vuelta' } });
    expect(check(p)).toMatchObject({ ok: { pick: { es: { label: 'de participación mediana en la segunda vuelta' } } } });
  });
  it('never says "record" when the page does not', () => {
    const p = pick();
    p.en.text = 'Brazil gives President Lula a record fourth term.';
    expect(why(check(p))).toContain('does not say "record"');
  });
  it('mends what a rule can: the full stop, and units and "de" in Spanish', () => {
    const p = pick({ es: { ...pick().es, text: 'Brasil da a Lula un cuarto mandato', value: '64 million', label: 'votos para Lula' }, en: { ...pick().en, value: '64 million', label: 'votes for Lula' } });
    const r = check(p, page(`${GOOD} More than 64 million votes went to Lula.`));
    expect(r).toMatchObject({ ok: { pick: { es: { text: 'Brasil da a Lula un cuarto mandato.', value: '64 millones', label: 'de votos para Lula' } } } });
    expect('ok' in r && r.ok.noFigure).toBeFalsy();
  });
  it('finds the number of "16 of 20" and "13.2 months" however the page spells the rest', () => {
    const p = pick({ en: { ...pick().en, value: '13.2 months', label: 'counting the runoff vote' }, es: { ...pick().es, value: '13.2 meses', label: 'de conteo' } });
    const r = check(p, page(`${GOOD} The runoff vote took 13.2 mo of counting.`));
    expect('ok' in r && r.ok.noFigure).toBeFalsy();
  });
  it('puts a dangling "at least" on the figure', () => {
    const p = pick({ en: { ...pick().en, value: '51%', label: 'of the runoff vote, more than, against his rival' }, es: { ...pick().es, value: '51%', label: 'de los votos, más de' } });
    const r = check(p);
    expect(r).toMatchObject({ ok: { pick: { en: { value: '51%+', label: 'of the runoff vote, against his rival' }, es: { value: '51%+', label: 'de los votos' } } } });
  });
  it('holds the lengths, the place and the two languages together', () => {
    expect(why(check(pick({ en: { ...pick().en, text: `${'Brazil gives Lula '.repeat(5)}.` } })))).toContain('en.text is');
    expect(why(check(pick({ lat: 48.8, lon: 2.3 })))).toContain('is not in Brazil');
    expect(why(check(pick({ country: 'Brasil' })))).toContain('not a name of the map');
    expect(why(check(pick({ es: { ...pick().es, value: '52%' } })))).toContain('the figure is');
    expect(why(check(pick({ es: { ...pick().es, text: 'EE. UU. da a Lula un cuarto mandato.' } })))).toContain('Estados Unidos');
    expect(why(check({ id: 'x' }))).toContain('date');
  });
  it('takes an island the map does not draw, and a city on a border', () => {
    expect(why(check(pick({ lat: -1.28, lon: -90.43, country: 'Ecuador' })))).not.toContain('is not in');
    expect(why(check(pick({ lat: 31.78, lon: 35.21, country: 'Israel' })))).not.toContain('is not in');
  });
});

const verdict = (date: string, rank: number, text = `Story number ${rank} of ${date}.`): Verdict => ({ pick: pick({ id: `s${rank}`, date, rank, en: { ...pick().en, text }, es: { ...pick().es, text } }), source: { name: 'x', url: 'https://x.org', tier: 2 } });
const seconds = (v: readonly Verdict[]) => estimatedSeconds(buildPlan('year', 'en', 2026, UNTIL, ['A', 'B', 'C'], v, new Map(), world));

describe('which ones are told', () => {
  const list = Array.from({ length: 36 }, (_, i) => verdict(`2026-${String((i % 12) + 1).padStart(2, '0')}-${10 + Math.floor(i / 12)}`, i + 1, `Wolves${i} cross${i} rivers${i} near the capital.`));
  it('one of every month, in order, within a Reel', () => {
    const { chosen, emptyMonths } = choose(list, 2026, UNTIL, seconds);
    expect(emptyMonths).toEqual([]);
    expect(new Set(chosen.map((v) => v.pick.date.slice(5, 7))).size).toBe(12);
    expect(chosen.map((v) => v.pick.date)).toEqual(chosen.map((v) => v.pick.date).sort());
    expect(chosen.length).toBeLessThanOrEqual(MAX_STORIES);
    expect(seconds(chosen)).toBeLessThanOrEqual(TARGET_SECONDS);
    expect(chosen.length).toBeGreaterThan(12);
  });
  it('says which month has none, but not of a month that has just begun', () => {
    expect(choose(list.filter((v) => !v.pick.date.startsWith('2026-02')), 2026, UNTIL, seconds).emptyMonths).toEqual(['2026-02']);
    expect(choose(list.filter((v) => !v.pick.date.startsWith('2026-12')), 2026, '2026-12-03', seconds).emptyMonths).toEqual([]);
  });
  it('leaves out the least important of a month with two when the voice ran long, and the month that is said stays', () => {
    const plan = buildPlan('year', 'en', 2026, UNTIL, ['A', 'B', 'C'], choose(list, 2026, UNTIL, seconds).chosen, new Map(), world);
    const ranks = new Map(list.map((v) => [v.pick.id, v.pick.rank]));
    plan.segments = [plan.hook, ...plan.stories, plan.outro].map(() => ({ duration: 6, words: [] }));
    expect(recapTimeline(plan.segments).total).toBeGreaterThan(REEL_MAX);
    const i = leaveOut(plan, ranks);
    expect(plan.stories[i].lead).toBeUndefined();
    expect(plan.stories.filter((s) => s.date.slice(0, 7) === plan.stories[i].date.slice(0, 7)).length).toBeGreaterThan(1);
    plan.segments = plan.segments.map(() => ({ duration: 2, words: [] }));
    expect(leaveOut(plan, ranks)).toBe(-1);
  });
  it('makes a valid plan, and no opening that counts the news', () => {
    for (const e of ['year', 'good'] as const) for (const l of ['en', 'es'] as const) {
      const plan = buildPlan(e, l, 2026, UNTIL, ['Iran', 'Sudan', 'Gaza'], [verdict('2026-01-03', 1), verdict('2026-01-20', 2)], new Map(), world);
      expect(() => RecapPlanSchema.parse(plan)).not.toThrow();
      expect(plan.hook.say).toContain(plan.hook.highlight);
      expect(plan.hook.say.replace('2026', '')).not.toMatch(/\d|seventeen|fourteen|diecisiete|catorce/i);
      expect(plan.stories.map((s) => s.lead)).toEqual(l === 'en' ? ['January', undefined] : [undefined, undefined]);
    }
    const world0 = { ...verdict('2026-02-01', 3), pick: { ...verdict('2026-02-01', 3).pick, lat: 0, lon: 0, country: null } };
    expect(buildPlan('good', 'en', 2026, UNTIL, ['A', 'B', 'C'], [world0], new Map(), world).stories[0].whole).toBe(true);
    expect(frame('year', 'es', 2026, ['Sudán', 'Irán'], UNTIL).outro.say).toContain('Sudán e Irán');
  });
});

describe('what the session chooses from', () => {
  const ev = (o: Partial<TrackerEvent>): TrackerEvent => ({ slug: 't', id: 'a', date: '2026-03-02', title: 'A law passes', detail: 'd', sources: [{ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/a' }], ...o }) as TrackerEvent;
  it('joins one fact told by several topics, and drops the unverified and the badly sourced', () => {
    const list = candidates(
      [ev({}), ev({ slug: 'u', id: 'b' }), ev({ id: 'c', status: 'unverified' }), ev({ id: 'd', sources: [{ name: 'X', tier: 4 }] }), ev({ id: 'e', date: '2025-03-02' }), ev({ id: 'f', date: '2026-12-31' })],
      new Map([['t/a', 'h1'], ['u/b', 'h1']]), 'year', 2026, UNTIL);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'h1', topics: 2 });
  });
  it('no topic fills a month', () => {
    expect(candidates(Array.from({ length: 30 }, (_, i) => ev({ id: `e${i}` })), new Map(), 'year', 2026, UNTIL)).toHaveLength(4);
  });
  it("reads the lines of Wikipedia's page of the year", () => {
    const text = `== Events ==\n=== February ===\n* [[February 1]] – [[2026 Costa Rican general election|Costa Rica]] elects a president.<ref>{{Cite web |title=a}}</ref>\n* [[February 22]]\n** [[2026 Jalisco operation]]: an operation in [[Tapalpa]] kills [[El Mencho]].<ref name="x"/>\n=== December ===\n* [[December 2]] – Something long enough to be kept happens.\n== Deaths ==\n* [[February 3]] – Someone well known dies in this list.`;
    expect(yearPage(text, UNTIL)).toEqual([
      { month: '2026-02', text: 'February 1 – Costa Rica elects a president.' },
      { month: '2026-02', text: 'February 22 – 2026 Jalisco operation: an operation in Tapalpa kills El Mencho.' },
      { month: '2026-12', text: 'December 2 – Something long enough to be kept happens.' },
    ]);
    expect(yearPage(text, '2026-06-30')).toHaveLength(2);
    expect(yearPage('<!DOCTYPE html>', UNTIL)).toEqual([]);
  });
});

describe('the photos', () => {
  const file = (o: object = {}, meta: object = {}) => ({ query: { pages: [{ index: 1, title: 'File:Lynx.jpg', imageinfo: [{ width: 2000, height: 1300, thumburl: 'https://upload.wikimedia.org/x/500px-Lynx.jpg?utm=1', extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: '<a href="x">Ana</a>' }, DateTimeOriginal: { value: '2019-04-01 10:00' }, ...meta }, ...o }] }] } });
  it('only freely licensed ones, with someone to credit, large enough and photographs', () => {
    const [p] = usable(file());
    expect(p).toMatchObject({ author: 'Ana', licence: 'CC BY-SA 4.0', year: '2019', thumb: 'https://upload.wikimedia.org/x/500px-Lynx.jpg' });
    expect(usable(file({ width: 600 }))).toEqual([]);
    for (const l of ['CC BY-NC 4.0', 'CC BY-ND 2.0', 'GFDL', 'Fair use', '']) expect(usable(file({}, { LicenseShortName: { value: l } })), l).toEqual([]);
    expect(usable(file({}, { Artist: { value: '' } }))).toEqual([]);
    expect(usable(file({}, { Artist: { value: '' }, LicenseShortName: { value: 'CC0' } }))).toHaveLength(1);
    expect(usable({ error: {} })).toEqual([]);
    expect(atWidth(p.thumb, 1280)).toContain('/1280px-Lynx.jpg');
  });
  it('cuts the strip around the subject and inside the photo', () => {
    expect(strip(1000, 800, 20)).toEqual({ left: 0, top: 0, width: 1000, height: 400 });
    expect(strip(1000, 800, 60)).toMatchObject({ top: 280 });
    expect(strip(1000, 800, 100)).toMatchObject({ top: 400 });
    expect(strip(1000, 300, 'x')).toMatchObject({ top: 0, height: 300 });
  });
  it('credits author, year and licence within the band', () => {
    const [p] = usable(file());
    expect(credit(p, 'Iberian lynx', 'en')).toBe('Iberian lynx · Photo: Ana, 2019 · CC BY-SA 4.0');
    expect(credit({ ...p, author: 'A very long name of an institution that nobody can fit in one line' }, 'Lince ibérico', 'es').length).toBeLessThanOrEqual(CREDIT_MAX);
  });
});

it('the prompts name the files of their edition and no story of another year', () => {
  for (const e of ['year', 'good'] as const) {
    const p = pathsOf(e);
    expect(pickPrompt(e, 2027, '2027-12-30')).toContain(p.picks);
    expect(repairPrompt(e, 2027, '2027-12-30')).toContain(p.problems);
    expect(photoPrompt(e)).toContain(p.photoPicks);
    for (const t of [pickPrompt(e, 2027, '2027-12-30'), repairPrompt(e, 2027, '2027-12-30'), photoPrompt(e)]) expect(t).not.toMatch(/2026|Mencho|undefined/);
  }
  expect(pickPrompt('good', 2027, '2027-12-30')).not.toContain('year-page.md');
  for (const p of [pickPrompt, repairPrompt]) {
    expect(p('good', 2027, '2027-12-30')).toContain('darwinfoundation.org');
    expect(p('year', 2027, '2027-12-30')).not.toContain('darwinfoundation.org');
  }
});
