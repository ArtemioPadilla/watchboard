import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STATE_AGENCIES } from '../source-tiers';
import { classifyOwnership, hostContradictsCountry, indexRegistry, isNewsItem, leanFromLabel, lookupOutlet, mergeRegistry, nameKey, onePerOutlet, OutletRegistrySchema, withPrevious, type OutletRecord } from './outlets';
import { breakdown, coverageGaps, enrich, regionOf, type EnrichedItem } from './perspectives';
import { distinctiveWords, mainLanguage } from './framing';
import { buildStoryView } from './story-view';
import type { CoverageItem } from './cluster';

const rec = (o: Partial<OutletRecord> & { id: string }): OutletRecord => ({ name: o.id, domains: [], names: [], country: null, language: null, ownership: 'unknown', wikidata: null, lean: null, origin: 'wikidata', ...o });

describe('outlet registry', () => {
  it('classifies ownership from instance-of and owner labels, unknown otherwise', () => {
    expect(classifyOwnership(['state media', 'news agency'], []).ownership).toBe('state');
    expect(classifyOwnership(['public broadcaster'], []).ownership).toBe('public-broadcaster');
    expect(classifyOwnership(['newspaper'], [['sovereign state', 'country']]).ownership).toBe('state');
    expect(classifyOwnership(['newspaper'], [['nonprofit organization']]).ownership).toBe('nonprofit');
    expect(classifyOwnership(['newspaper'], [['public company', 'business']]).ownership).toBe('private');
    expect(classifyOwnership(['newspaper'], []).ownership).toBe('unknown');
  });
  it('recognises news items and left-right positions only', () => {
    expect(isNewsItem(['daily newspaper'])).toBe(true);
    expect(isNewsItem(['city', 'capital'])).toBe(false);
    expect(leanFromLabel('centre-left')).toBe('centre-left');
    expect(leanFromLabel('Center-right politics')).toBe('centre-right');
    expect(leanFromLabel('far-right politics')).toBe('far-right');
    expect(leanFromLabel('conservatism')).toBeNull();
  });
  it('applies overrides: fields win, drop removes, a new one is added', () => {
    const out = mergeRegistry(
      [rec({ id: 'a.com', name: 'A', country: 'US', names: ['a'] }), rec({ id: 'b.com', name: 'B' })],
      [
        { id: 'a.com', country: 'GB', names: ['a news'], reason: 'moved' },
        { id: 'b.com', drop: true, reason: 'wrong match' },
        { id: 'c.org', name: 'C', ownership: 'nonprofit', reason: 'not on Wikidata' },
      ],
    );
    expect(out.map((o) => o.id)).toEqual(['a.com', 'c.org']);
    expect(out[0]).toMatchObject({ country: 'GB', origin: 'override' });
    expect(out[0].names.sort()).toEqual(['a', 'a news']);
    expect(out[1]).toMatchObject({ ownership: 'nonprofit', names: ['c'] });
  });
  it('keeps what the last registry matched when this week does not see it or cannot match it', () => {
    const old = [
      rec({ id: 'a.com', wikidata: 'Q1' }),
      rec({ id: 'b.com', domains: ['b.com', 'b.org'], wikidata: 'Q2' }),
      rec({ id: 'c.com', name: 'The C', wikidata: 'Q3' }),
      rec({ id: 'd.com', origin: 'seen' }),
    ];
    const out = withPrevious(old, [rec({ id: 'b.org', domains: ['b.org'], wikidata: 'Q2' }), rec({ id: 'c.com', origin: 'seen' }), rec({ id: 'e.com', origin: 'seen' })]);
    expect(out.map((o) => `${o.id}:${o.wikidata}`).sort()).toEqual(['a.com:Q1', 'b.org:Q2', 'c.com:Q3', 'e.com:null']);
    expect(withPrevious(old, [rec({ id: 'c.com', wikidata: 'Q3' })]).find((o) => o.id === 'c.com')?.name).toBe('The C');
  });
  it('reads a country off the host only where the ending is that country’s', () => {
    expect(hostContradictsCountry('1news.co.nz', 'MY')).toBe(true);
    expect(hostContradictsCountry('bbc.co.uk', 'GB')).toBe(false);
    expect(hostContradictsCountry('arise.tv', 'NG')).toBe(false);
    expect(hostContradictsCountry('cnn.com', 'US')).toBe(false);
  });
  it('looks outlets up by host suffix or by name', () => {
    const idx = indexRegistry([rec({ id: 'bbc.co.uk', name: 'BBC', domains: ['bbc.co.uk', 'bbc.com'], names: ['bbc news'] })]);
    expect(lookupOutlet(idx, { host: 'www.bbc.co.uk' })?.id).toBe('bbc.co.uk');
    expect(lookupOutlet(idx, { host: 'feeds.bbc.com' })?.id).toBe('bbc.co.uk');
    expect(lookupOutlet(idx, { name: 'BBC News' })?.id).toBe('bbc.co.uk');
    expect(lookupOutlet(idx, { name: 'Unknown Daily' })).toBeNull();
  });
});

const item = (o: Partial<CoverageItem> & { outlet: string }): CoverageItem => ({ name: o.outlet, url: `https://${o.outlet}/1`, headline: null, firstSeen: null, publishedAt: null, tier: 2, lang: 'en', country: null, match: 'headline', ...o });

describe('perspectives', () => {
  it('maps countries to regions', () => {
    expect(regionOf('mx')).toBe('latin-america');
    expect(regionOf('IL')).toBe('middle-east-north-africa');
    expect(regionOf(null)).toBeNull();
  });
  it('counts outlets per group in a fixed order with unknown last', () => {
    const items = enrich([item({ outlet: 'a', country: 'US' }), item({ outlet: 'b', country: 'GB' }), item({ outlet: 'c' }), item({ outlet: 'd', country: 'US' })], () => null);
    expect(breakdown(items, 'region', null).map((r) => [r.group, r.count])).toEqual([['north-america', 2], ['europe', 1], ['unknown', 1]]);
    expect(breakdown(items, 'locality', 'US').map((r) => [r.group, r.count])).toEqual([['local', 2], ['foreign', 1], ['unknown', 1]]);
  });
  it('flags a gap only with enough outlets whose group is known', () => {
    const us = (n: string): EnrichedItem => ({ ...item({ outlet: n, country: 'US' }), region: 'north-america', ownership: 'private', lean: null });
    expect(coverageGaps([us('a'), us('b'), us('c')], null).map((g) => g.dimension)).toEqual(['region']);
    const st = (n: string, c: string): EnrichedItem => ({ ...item({ outlet: n, country: c }), region: regionOf(c), ownership: 'state', lean: null });
    expect(coverageGaps([st('a', 'RU'), st('b', 'CN'), st('c', 'IR')], null).map((g) => [g.dimension, g.group])).toEqual([['ownership', 'state']]);
    const unknown = (n: string): EnrichedItem => ({ ...item({ outlet: n }), region: null, ownership: 'unknown', lean: null });
    expect(coverageGaps([us('a'), us('b'), us('c'), unknown('d'), unknown('e')], null)).toEqual([]);
    expect(coverageGaps([us('a'), us('b')], null)).toEqual([]);
  });
});

describe('framing', () => {
  it('finds words a group uses more, only when two of its headlines use them', () => {
    const docs = [
      { group: 'a', text: 'Regime forces massacre protesters in capital' },
      { group: 'a', text: 'Regime crackdown kills protesters' },
      { group: 'a', text: 'Regime troops fire on crowds' },
      { group: 'b', text: 'Security forces restore order in capital' },
      { group: 'b', text: 'Government restores order after riots' },
      { group: 'b', text: 'Security operation ends riots' },
      { group: 'c', text: 'Unrest in the capital' },
    ];
    const w = distinctiveWords(docs);
    expect(w.get('a')!.map((x) => x.word)).toContain('regime');
    expect(w.get('b')!.map((x) => x.word)).not.toContain('regime');
    expect(w.get('c')).toEqual([]);
  });
  it('picks the main language, English on ties', () => {
    expect(mainLanguage(['es', 'en', 'es', null])).toBe('es');
    expect(mainLanguage(['es', 'en'])).toBe('en');
    expect(mainLanguage([null])).toBeNull();
  });
});

describe('story view', () => {
  const story = {
    tracker: 't', eventId: 'e', date: '2026-12-10', updatedAt: '2026-12-10T12:00:00Z',
    items: [
      item({ outlet: 'us1', country: 'US', headline: 'Strike hits port city, officials say' }),
      item({ outlet: 'us2', country: 'US', headline: 'Strike on port kills workers' }),
      item({ outlet: 'qa', country: 'QA', headline: 'Massacre at port as strike kills workers' }),
    ],
  };
  const lean = { position: 'centre-left' as const, label: 'centre-left', qid: 'Q1', source: 'Wikidata P1387', references: 1 };
  it('hides the lean split below three rated outlets and explains it', () => {
    const v = buildStoryView(story, [], (i) => (i.outlet === 'us1' ? rec({ id: 'us1', lean }) : null), 'US');
    expect(v.leanShown).toBe(false);
    expect(v.rated).toBe(1);
    expect(v.breakdowns.map((b) => b.dim)).not.toContain('lean');
    expect(v.framing.map((f) => f.dim)).toEqual(['region']);
    const rateAll = buildStoryView(story, [], (i) => rec({ id: i.outlet, lean }), 'US');
    expect(rateAll.leanShown).toBe(true);
  });
  it('shows no breakdown, framing or gap under three outlets', () => {
    const v = buildStoryView({ ...story, items: story.items.slice(0, 2) }, [], () => null, null);
    expect([v.breakdowns.length, v.framing.length, v.gaps.length]).toEqual([0, 0, 0]);
  });
});

describe('one test for state outlets, whichever the state (audit h4a 10, h4b 12)', () => {
  const registry = OutletRegistrySchema.parse(JSON.parse(readFileSync('src/data/outlets.json', 'utf8'))).outlets;
  it('the registry and the source table agree on who belongs to a government', () => {
    const wrong = registry.filter((o) => {
      const listed = STATE_AGENCIES.some((a) => a.hosts.some((h) => o.domains.includes(h)));
      return listed && !['state', 'state-funded'].includes(o.ownership);
    });
    expect(wrong.map((o) => `${o.id}: ${o.ownership}`)).toEqual([]);
  });
  it('an outlet has one record', () => {
    // Two newspapers may share a name (El Economista of Mexico and of Spain): then each has its own Wikidata item.
    const twice = registry.filter((o, i) => registry.some((p, j) => j < i && nameKey(p.name) === nameKey(o.name) && !(o.wikidata && p.wikidata && o.wikidata !== p.wikidata)));
    expect(twice.map((o) => o.id)).toEqual([]);
    expect(onePerOutlet(registry)).toHaveLength(registry.length);
  });
});
