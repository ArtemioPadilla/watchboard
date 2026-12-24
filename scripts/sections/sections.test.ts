import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Claim, EconItem, PolItem } from '../../src/lib/schemas.js';
import type { TrackerConfig } from '../../src/lib/tracker-config.js';
import type { Fetcher } from '../settle-evidence.js';
import { sha256 } from '../translate/string-table.js';
import { apply, heroContext, makePlan, readState, STATE_FILE, type Plan } from './cli.js';
import { aboutClaim, applySources, changeFrom, isDatedCard, unitOf } from './evidence.js';
import { judgeHero, type HeroContext } from './judge.js';
import { emptyState, ENOUGH, pickHeroes, pickSources, PER_SESSION, rowKey, rowsToSource, type HeroNeed, type TrackerRows } from './plan.js';

const NOW = new Date('2026-12-22T04:40:00Z');
const pol = (id: string, extra: Partial<PolItem> = {}): PolItem => ({ id, name: 'Danielle Bell', role: 'Head of mission', avatar: 'x', initial: 'D', ...extra });
const claim = (id: string, question = 'Were civilians killed in the Mrauk-U airstrike?'): Claim => ({ id, question, sideA: { label: 'a', text: 'a' }, sideB: { label: 'b', text: 'b' }, resolution: 'open' });
const card = (id: string, extra: Partial<EconItem> = {}): EconItem => ({ id, label: 'Inflation', value: '3.4%', change: 'old', direction: 'up', color: 'red', source: 'old', ...extra });
const quoteSource = { name: 'UN News', url: 'https://news.un.org/a', tier: 1 as const, date: '2026-12-10' };
const tracker = (slug: string, extra: Partial<TrackerRows> = {}): TrackerRows => ({
  slug, sections: ['political', 'claims', 'economic'], frozen: false,
  political: [pol('p1'), pol('p2')], claims: [claim('c1')], econ: [card('e1'), card('e2', { label: 'GDP (2024)' })], ...extra,
});

describe('which rows and which opening texts', () => {
  it('asks only for what the page shows, has no source and has not just failed', () => {
    const t = tracker('a', { political: [pol('done', { quote: 'q', quoteSource }), pol('p1'), pol('p2')] });
    const state = { ...emptyState(), trackers: { a: { lastAttempt: '2026-11-01T00:00:00Z', failed: { [rowKey('quotes', 'p1')]: '2026-12-01' } } } };
    expect(rowsToSource(t, state, NOW)).toEqual({ slug: 'a', quotes: ['p2'], claims: ['c1'], curves: ['e1'] });
    expect(rowsToSource({ ...t, sections: ['claims'] }, state, NOW)).toMatchObject({ quotes: [], claims: ['c1'], curves: [] });
    // Forty-five days later the row is worth another look.
    expect(rowsToSource(t, state, new Date('2027-01-20T00:00:00Z')).quotes).toEqual(['p1', 'p2']);
  });

  it('stops at enough, and never asks a session for more than its share', () => {
    const many = Array.from({ length: 20 }, (_, i) => pol(`p${i}`, i < ENOUGH.quotes - 1 ? { quote: 'q', quoteSource } : {}));
    expect(rowsToSource(tracker('a', { political: many }), emptyState(), NOW).quotes).toHaveLength(1);
    expect(rowsToSource(tracker('a', { political: many.map((p) => pol(p.id)) }), emptyState(), NOW).quotes).toHaveLength(PER_SESSION.quotes);
  });

  it('goes to the most read first, and lets a tracker rest', () => {
    const state = { ...emptyState(), trackers: { busy: { lastAttempt: '2026-12-20T00:00:00Z' } } };
    const all = [tracker('quiet'), tracker('read'), tracker('busy'), tracker('cold', { frozen: true })];
    const sessions = new Map([['busy', 90], ['read', 40], ['cold', 80]]);
    expect(pickSources(all, state, sessions, NOW).map((p) => p.slug)).toEqual(['read', 'quiet']);
    // A person asking for one tracker is not told to wait.
    expect(pickSources(all, state, sessions, NOW, { only: 'busy' }).map((p) => p.slug)).toEqual(['busy']);
  });

  it('rewrites texts behind their events or too long to open a page', () => {
    const need = (slug: string, extra: Partial<HeroNeed>): HeroNeed => ({ slug, stale: false, lagDays: 0, subtitleLength: 200, frozen: false, ...extra });
    const needs = [need('fine', {}), need('old', { stale: true, lagDays: 40 }), need('older', { stale: true, lagDays: 90 }), need('long', { subtitleLength: 5000 }), need('frozen', { stale: true, frozen: true }), need('refused', { stale: true })];
    const state = { ...emptyState(), heroes: { refused: '2026-12-21T04:40:00Z' } };
    expect(pickHeroes(needs, state, new Map([['long', 3]]), NOW)).toEqual(['long', 'older', 'old']);
  });
});

describe('an opening text', () => {
  const context: HeroContext = {
    slug: 'myanmar', name: 'Myanmar', about: "Myanmar's civil war after the February 2021 coup", mode: 'rewrite', closed: false,
    now: { headline: 'Old headline', subtitle: 'Old text about Tatmadaw.' },
    events: [
      { id: 'plan', date: '2026-12-14', title: "Myanmar's military government prepares a new peace plan", detail: 'It would engage rebel groups, Reuters reports.' },
      { id: 'raid', date: '2026-11-28', title: 'Jet strikes on Mrauk-U kill about 28 civilians', detail: 'The Arakan Army controls the town.' },
    ],
    figures: [],
  };
  const raw = {
    tracker: 'myanmar', headlineEvent: 'plan',
    subtitle: "Myanmar's military is preparing a new peace plan for the rebel groups it has fought since the 2021 coup, Reuters reported on Dec 14. It comes after jet strikes on Nov 28 killed about 28 civilians in Mrauk-U, a town the Arakan Army controls.",
    headlineEs: 'El gobierno militar de Myanmar prepara un nuevo plan de paz',
    subtitleEs: 'El ejército de Myanmar prepara un nuevo plan de paz para los grupos rebeldes que combate desde el golpe de 2021, informó Reuters el 14 de diciembre. Llega después de los ataques aéreos del 28 de noviembre, que mataron a unos 28 civiles en Mrauk-U, una ciudad que controla el Ejército de Arakán.',
  };
  const judge = (change: Record<string, unknown>, c = context) => judgeHero(c, { ...raw, ...change }, '2026-12-22', 7);

  it('takes the headline from the event and keeps a grounded summary in both languages', () => {
    const { hero } = judge({});
    expect(hero?.headline).toBe(context.events[0].title);
    expect(hero?.subtitle).toBe(raw.subtitle);
    expect(hero?.es?.headline).toBe(raw.headlineEs);
  });

  it('refuses what the session was not shown, and says why', () => {
    expect(judge({ headlineEvent: 'invented' }).reason).toMatch(/not one of its events/);
    expect(judge({ subtitle: raw.subtitle.replace('28 civilians', '45 civilians') }).reason).toMatch(/figures not in the data: 45/);
    expect(judge({ subtitle: raw.subtitle.replace('Arakan Army', 'Karen Union') }).reason).toMatch(/names not in the data/);
    expect(judge({ subtitle: `${raw.subtitle} The Tatmadaw denies it.` }).reason).toMatch(/Tatmadaw/);
    expect(judge({ subtitle: raw.subtitle.replace('jet strikes', 'the deadliest strikes') }).reason).toMatch(/rank/);
  });

  it('refuses a text that stops before the news, or names no day', () => {
    expect(judge({ subtitle: "Myanmar's military has fought rebel groups since the 2021 coup. Jet strikes on Nov 28 killed about 28 civilians in Mrauk-U, a town the Arakan Army controls." }).reason).toMatch(/stops at 2026-11-28/);
    expect(judge({ subtitle: raw.subtitle.replace(' on Dec 14', '').replace(' on Nov 28', '') }).reason).toMatch(/names no date/);
  });

  it('a bad Spanish costs the Spanish, not the text', () => {
    const r = judge({ subtitleEs: raw.subtitleEs.replace('28 civiles', '280 civiles') });
    expect(r.hero?.subtitle).toBe(raw.subtitle);
    expect(r.hero?.es).toBeUndefined();
    expect(r.spanish).toMatch(/280/);
  });

  it('condensing keeps the headline and may use the long text\'s own words', () => {
    const c: HeroContext = { ...context, mode: 'condense', now: { headline: 'The headline of today', subtitle: raw.subtitle } };
    const r = judge({ headlineEvent: undefined }, { ...c, events: [] });
    expect(r.hero?.headline).toBe('The headline of today');
  });
});

describe('a sourced row', () => {
  const PAGES: Record<string, string> = {
    'https://news.un.org/a': 'Danielle Bell said: “The strikes on homes have to stop now,” in Geneva.',
    'https://www.reuters.com/mrauk': 'Reuters: airstrike on Mrauk-U killed civilians, residents said.',
    'https://www.reuters.com/football': 'The final was won on penalties.',
    'https://www.bls.gov/cpi': 'Rates: 3.4 in October, 3.1 in November, 3.9 in January.',
  };
  const read: Fetcher = async (url) => (url in PAGES ? { status: 200, text: PAGES[url] } : { status: url.includes('blocked') ? 403 : 404, text: '' });
  const plan = { slug: 'a', quotes: ['p1'], claims: ['c1'], curves: ['e1'] };
  const run = async (raw: unknown) => {
    const data = { political: [pol('p1', { quote: 'An old quotation without any source' }), pol('p2')], claims: [claim('c1')], econ: [card('e1')] };
    return { data, rows: await applySources(plan, data, raw, read, '2026-12-22T04:40:00.000Z') };
  };
  const quote = (url: string, words = 'The strikes on homes have to stop now') => ({ id: 'p1', quote: words, source: { name: 'UN News', url, tier: 1, date: '2026-12-10' } });
  const curve = (extra: Record<string, unknown> = {}) => ({ id: 'e1', value: '3.1%', series: [{ date: '2026-10', value: 3.4 }, { date: '2026-11', value: 3.1 }], source: { name: 'BLS', url: 'https://www.bls.gov/cpi', tier: 1 }, ...extra });

  it('stays when its page says it; the change of a curve is computed', async () => {
    const { data, rows } = await run({ quotes: [quote('https://news.un.org/a')], claims: [{ id: 'c1', sources: [{ name: 'Reuters', url: 'https://www.reuters.com/mrauk', tier: 2 }] }], curves: [curve()] });
    expect(rows.map((r) => r.kept)).toEqual([true, true, true]);
    expect(data.political[0].quoteSource?.url).toBe('https://news.un.org/a');
    expect(data.claims[0].sources).toHaveLength(1);
    expect(data.econ[0]).toMatchObject({ value: '3.1%', change: 'from 3.4% (Oct 2026)', direction: 'down', source: 'BLS (Nov 2026)', lastUpdated: '2026-12-22T04:40:00.000Z' });
  });

  it('goes back when the page does not, cannot be read or is about something else', async () => {
    const { data, rows } = await run({
      quotes: [quote('https://news.un.org/a', 'Words that nobody said on that page')],
      claims: [{ id: 'c1', sources: [{ name: 'Reuters', url: 'https://www.reuters.com/football', tier: 2 }, { name: 'Reuters', url: 'https://www.reuters.com/blocked', tier: 2 }] }],
      curves: [curve({ value: '$3.1 billion' })],
    });
    expect(rows.map((r) => r.kept)).toEqual([false, false, false]);
    expect(data.political[0]).toEqual(pol('p1', { quote: 'An old quotation without any source' }));
    expect(data.claims[0].sources).toBeUndefined();
    expect(data.econ[0]).toEqual(card('e1'));
  });

  it('touches no row it was not asked about, and survives any answer', async () => {
    const { data } = await run({ quotes: [{ ...quote('https://news.un.org/a'), id: 'p2' }], curves: 'x', claims: [null] });
    expect(data.political[1]).toEqual(pol('p2'));
    for (const raw of [null, [], 'text', { quotes: {} }]) expect((await run(raw)).rows.every((r) => !r.kept)).toBe(true);
  });

  it('knows the unit of a card, a closed period and a page about the question', () => {
    expect([unitOf('$1.2 trillion (Q3)'), unitOf('$1.2T'), unitOf('29.6%'), unitOf('84 mb/d')]).toEqual(['$ trillion', '$ trillion', '%', '']);
    expect(['GDP (Nominal, 2024)', 'Remittances (1H 2026)', 'Exports Q3', 'Inflation'].map(isDatedCard)).toEqual([true, true, true, false]);
    expect(changeFrom('$84.2 billion', [{ date: '2025', value: 80.1 }, { date: '2026', value: 84.2 }])).toEqual({ change: 'from $80.1 billion (2025)', direction: 'up' });
    expect(aboutClaim('Did Iran enrich uranium beyond 60%?', 'Iranian enrichment of uranium passed the limit')).toBe(true);
    expect(aboutClaim('Did Iran enrich uranium beyond 60%?', 'A page about football in Iran')).toBe(false);
  });
});

describe('the whole pass over a repository', () => {
  let root: string;
  const config = { slug: 'sample', name: 'Sample', description: "Myanmar's civil war", status: 'active', temporal: 'live', sections: ['hero', 'political'] } as unknown as TrackerConfig;
  const put = (rel: string, v: unknown) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
  const get = (rel: string) => JSON.parse(readFileSync(join(root, rel), 'utf8'));
  const meta = {
    operationName: 'Sample', dayCount: 1, dateline: 'x', heroHeadline: 'Rebels take a border town', heroSubtitle: 'On Oct 2 rebels took a border town.', footerNote: 'x',
    lastUpdated: '2026-12-15T00:00:00.000Z', provenance: { method: 'llm', generatedAt: '2026-10-02T00:00:00Z' },
  };
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'sections-'));
    put('trackers/sample/tracker.json', config);
    put('trackers/sample/data/meta.json', meta);
    put('trackers/sample/data/political.json', [pol('p1')]);
    put('trackers/sample/data/events/2026-12-14.json', [
      { id: 'plan', title: "Myanmar's military government prepares a new peace plan", detail: 'It would engage rebel groups, Reuters reports.' },
      { id: 'rumour', title: 'An unverified report of a coup', status: 'unverified' },
    ]);
    put('i18n/memory/es.json', { version: 1, locale: 'es', entries: { [sha256("Myanmar's military government prepares a new peace plan")]: { t: 'La traducción que ya tenía el evento', d: '2026-12-15' } } });
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('plans, applies, remembers the Spanish and does not move the date of the news', async () => {
    const plan: Plan = makePlan(root, [config], NOW);
    expect(plan).toMatchObject({ heroes: ['sample'], sources: [{ slug: 'sample', quotes: ['p1'] }] });
    const context = heroContext(root, config, true, NOW);
    expect(context.events.map((e) => e.id)).toEqual(['plan']);
    const dir = join(root, 'results');
    const subtitle = "Myanmar's military government is preparing a new peace plan that would engage the rebel groups it is fighting in the civil war, Reuters reported on Dec 14.";
    const subtitleEs = 'El gobierno militar de Myanmar prepara un nuevo plan de paz que incluiría a los grupos rebeldes contra los que pelea en la guerra civil, informó Reuters el 14 de diciembre.';
    put('results/sections-heroes/heroes-context.json', [context]);
    put('results/sections-heroes/heroes.json', [{ tracker: 'sample', headlineEvent: 'plan', subtitle, headlineEs: 'El gobierno militar de Myanmar prepara un nuevo plan de paz', subtitleEs }]);
    put('results/sections-sources-sample/sources.json', { quotes: [{ id: 'p1', quote: 'Nobody printed these words anywhere', source: quoteSource }] });
    const report = await apply(root, [config], plan, dir, NOW, async () => ({ status: 200, text: 'Danielle Bell spoke.' }));

    expect(report.heroes).toEqual([{ slug: 'sample', written: true, spanish: true }]);
    expect(report.missing).toEqual([]);
    expect(report.files.sort()).toEqual(['i18n/memory/es.json', STATE_FILE, 'trackers/sample/data/meta.json']);
    expect(get('trackers/sample/data/meta.json')).toEqual({ ...meta, heroHeadline: "Myanmar's military government prepares a new peace plan", heroSubtitle: subtitle, provenance: { method: 'llm', model: 'claude', generatedAt: NOW.toISOString(), pipeline: 'sections-refresh' } });
    expect(get('i18n/memory/es.json').entries[sha256(subtitle)]).toEqual({ t: subtitleEs, d: '2026-12-22' });
    expect(get('i18n/memory/es.json').entries[sha256(context.events[0].title)].t).toBe('La traducción que ya tenía el evento');
    expect(get('trackers/sample/data/political.json')).toEqual([pol('p1')]);
    const state = readState(root);
    expect(state.trackers.sample.failed).toEqual({ 'quotes/p1': '2026-12-22' });
    expect(state.series).toMatchObject([{ date: '2026-12-22', staleHeroes: 0, quotes: 0, historyUnlinked: 0, historyTotal: 0 }]);
    // Nothing left to do tomorrow.
    expect(makePlan(root, [config], new Date('2026-12-23T04:40:00Z'))).toMatchObject({ heroes: [], sources: [] });
  });

  it('leaves alone a text another run wrote meanwhile, and names the sessions that wrote nothing', async () => {
    const context = { ...heroContext(root, config, true, NOW), now: { headline: 'What the session saw', subtitle: 'x' } };
    put('late/sections-heroes/heroes-context.json', [context]);
    put('late/sections-heroes/heroes.json', []);
    const before = readFileSync(join(root, 'trackers/sample/data/meta.json'), 'utf8');
    const report = await apply(root, [config], { version: 1, day: '2026-12-22', heroes: ['sample'], sources: [{ slug: 'sample', quotes: ['p1'], claims: [], curves: [] }] }, join(root, 'late'), NOW);
    expect(report.heroes[0]).toMatchObject({ written: false, reason: expect.stringContaining('another run') });
    expect(report.missing).toEqual(['sample']);
    expect(readFileSync(join(root, 'trackers/sample/data/meta.json'), 'utf8')).toBe(before);
  });
});
