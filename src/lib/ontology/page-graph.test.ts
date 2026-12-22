import { describe, it, expect } from 'vitest';
import { buildGraph, type GraphInput } from './graph';
import {
  alsoIn,
  buildPageGraph,
  eventActors,
  eventEntitiesJsonLd,
  neighbourEvidence,
  onEventPages,
  placeName,
  trackerActors,
  trackerSharedHappenings,
  wikidataUrl,
} from './page-graph';

const input: GraphInput = {
  trackers: [
    { slug: 'a', name: 'Tracker A', shortName: 'A', status: 'active', related: [{ slug: 'b', relation: 'parallel' }, { slug: 'd', relation: 'context' }] },
    { slug: 'b', name: 'Tracker B', status: 'active', related: [{ slug: 'a', relation: 'parallel' }] },
    { slug: 'c', name: 'Tracker C', status: 'archived' },
    { slug: 'd', name: 'Draft D', status: 'draft' },
  ],
  topics: [],
  entities: [
    { id: 'Q1', kind: 'person', labels: { en: 'Ana Person', es: 'Ana Persona' } },
    { id: 'Q2', kind: 'state', labels: { en: 'Country', fr: 'Pays' } },
    { id: 'Q3', kind: 'armed_group', labels: { en: 'Group' } },
    { id: 'x_local', kind: 'organization', labels: { en: 'Local Org' } },
  ],
  eventEntities: {
    a: {
      e1: { entities: ['Q2', 'Q1', 'Q404'], agent: 'Q1' } as { entities: string[] },
      e2: { entities: ['Q2', 'x_local'] },
      e3: { entities: ['Q2'] },
    },
    b: { f1: { entities: ['Q2', 'Q3'] } },
    d: { g1: { entities: ['Q3'] } },
  },
  happenings: [
    {
      id: 'hp_1', date: '2026-12-01', title: 'Shared fact',
      members: [
        { tracker: 'a', event: 'e1', date: '2026-12-01', title: 'A tells it' },
        { tracker: 'b', event: 'f1', date: '2026-12-01', title: 'B tells it' },
        { tracker: 'd', event: 'g1', date: '2026-12-01', title: 'Draft tells it' },
      ],
    },
    {
      id: 'hp_2', date: '2026-12-05', title: 'Only with a draft',
      members: [
        { tracker: 'a', event: 'e2', date: '2026-12-05', title: 'A again' },
        { tracker: 'd', event: 'g2', date: '2026-12-05', title: 'Draft again' },
      ],
    },
  ],
  relatedEvidence: [{ a: 'a', b: 'b', shared: 7 }],
};
const pg = buildPageGraph(input, buildGraph(input));

describe('page graph (ON-09)', () => {
  it('"Also in" lists the other built trackers of the happening, never a draft', () => {
    const r = alsoIn(pg, 'a', 'e1');
    expect(r?.happening).toBe('hp_1');
    expect(r?.entries.map((e) => [e.tracker, e.trackerName, e.event, e.hasPage])).toEqual([['b', 'Tracker B', 'f1', true]]);
    // A happening left with one built member is no shared fact.
    expect(alsoIn(pg, 'a', 'e2')).toBeNull();
    expect(alsoIn(pg, 'a', 'e3')).toBeNull();
    expect(alsoIn(pg, 'd', 'g1')).toBeNull();
  });

  it('marks an entry without a page of its own', () => {
    expect(alsoIn(pg, 'a', 'e1', (t) => t !== 'b')?.entries[0].hasPage).toBe(false);
  });

  it('points entries at the day of the page the build creates, and drops the link when there is none', () => {
    const entries = alsoIn(pg, 'a', 'e1')!.entries;
    const recorded = entries[0].date;
    const moved = onEventPages(entries, () => '2026-04-29');
    expect(moved[0]).toMatchObject({ date: '2026-04-29', hasPage: true });
    const none = onEventPages(entries, () => undefined);
    expect(none[0]).toMatchObject({ date: recorded, hasPage: false });
  });

  it('event actors: agent first, catalog ids only, labels in the locale with English fallback', () => {
    expect(eventActors(pg, 'a', 'e1', 'es').map((a) => a.label)).toEqual(['Ana Persona', 'Country']);
    expect(eventActors(pg, 'a', 'e1', 'fr').map((a) => a.label)).toEqual(['Ana Person', 'Pays']);
    expect(eventActors(pg, 'a', 'e1', 'en', 1).map((a) => a.id)).toEqual(['Q1']);
    expect(eventActors(pg, 'a', 'missing', 'en')).toEqual([]);
    expect(eventActors(pg, 'd', 'g1', 'en')).toEqual([]);
  });

  it('tracker actors and shared happenings come from the graph', () => {
    expect(trackerActors(pg, 'a', 'fr').map((a) => [a.label, a.events])).toEqual([['Pays', 3], ['Ana Person', 1], ['Local Org', 1]]);
    expect(trackerSharedHappenings(pg, 'a').map((h) => [h.id, h.event, h.others])).toEqual([
      ['hp_1', 'e1', [{ slug: 'b', name: 'Tracker B' }]],
    ]);
    expect(trackerSharedHappenings(pg, 'd')).toEqual([]);
  });

  it('related evidence: shared articles and happenings, drafts dropped', () => {
    const ev = neighbourEvidence(pg, 'a');
    expect([...ev.keys()]).toEqual(['b']);
    expect(ev.get('b')).toEqual({ sharedArticles: 7, sharedHappenings: 1 });
  });

  it('JSON-LD: agent as about, the rest as mentions, Wikidata as sameAs only for Q ids', () => {
    expect(eventEntitiesJsonLd(pg, 'a', 'e1')).toEqual({
      about: [{ '@type': 'Person', name: 'Ana Person', sameAs: 'https://www.wikidata.org/wiki/Q1' }],
      mentions: [{ '@type': 'Country', name: 'Country', sameAs: 'https://www.wikidata.org/wiki/Q2' }],
    });
    expect(eventEntitiesJsonLd(pg, 'a', 'e2')).toEqual({
      mentions: [
        { '@type': 'Country', name: 'Country', sameAs: 'https://www.wikidata.org/wiki/Q2' },
        { '@type': 'Organization', name: 'Local Org' },
      ],
    });
    expect(eventEntitiesJsonLd(pg, 'a', 'missing')).toEqual({});
    expect(wikidataUrl('x_local')).toBeUndefined();
  });
});

describe('placeName', () => {
  it('is the catalog\'s label in the page locale, else the English name, marked', () => {
    expect(placeName(pg, 'Country', 'fr')).toEqual({ label: 'Pays' });
    expect(placeName(pg, 'Country', 'es')).toEqual({ label: 'Country', lang: 'en' });
    expect(placeName(pg, 'Country', 'en')).toEqual({ label: 'Country' });
    // A person called like the place is not the place.
    expect(placeName(pg, 'Ana Person', 'es')).toEqual({ label: 'Ana Person', lang: 'en' });
  });
});
