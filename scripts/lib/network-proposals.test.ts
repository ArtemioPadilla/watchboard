import { describe, expect, it } from 'vitest';
import { addDays } from '../../src/lib/time-window';
import { networkProposals, type Mention } from './network-proposals';
import { emptyState, ingest, step, buildRouteContext } from './story-queue';

const today = '2026-12-29';
const topics = ['sudan-conflict', 'somalia-conflict', 'egypt', 'ebola', 'markets'];
const trackers = topics.map((slug) => ({ slug, name: slug, status: 'active' }));
const state = (id: string, en: string, iso2: string) => ({ id, kind: 'state', labels: { en }, iso2 });
const entities = [state('Q115', 'Ethiopia', 'ET'), state('Q1049', 'Sudan', 'SD'), { id: 'Q1065', kind: 'organization', labels: { en: 'United Nations' } }, { id: 'Q3624', kind: 'place', labels: { en: 'Addis Ababa' } }];
/** `n` news of the entity spread over `over` topics, in the days that end `ago` days before today. */
const told = (entity: string, n: number, over: readonly string[], ago = 0): Mention[] => Array.from({ length: n }, (_, i) => ({ entity, tracker: over[i % over.length], date: addDays(today, -ago - (i % 10)) }));
const usual = [...told('Q1065', 60, topics, 20), ...told('Q115', 2, topics, 30)];
const look = (mentions: Mention[], over = {}) => networkProposals({ mentions: [...usual, ...mentions], entities, trackers, today, ...over }).map((p) => p.slug);

describe('names the network proposes', () => {
  it('one that grew in several topics and has none of its own, with why', () => {
    const [p] = networkProposals({ mentions: [...usual, ...told('Q115', 20, topics)], entities, trackers, today });
    expect(p).toMatchObject({ slug: 'ethiopia', country: 'ET', sighting: { source: 'network', ref: 'Q115:2026-W53', tier12: 0 } });
    expect(p.topic).toMatch(/^Ethiopia is in 20 news items of 5 topics in 14 days/);
  });

  it('not one with its own topic, nor one that a single topic tells, nor a town, nor a few mentions', () => {
    expect(look(told('Q1049', 20, topics))).toEqual([]);
    expect(look([...told('Q115', 20, ['egypt']), ...told('Q115', 4, topics)])).toEqual([]);
    expect(look(told('Q3624', 20, topics))).toEqual([]);
    expect(look(told('Q115', 6, topics))).toEqual([]);
    expect(look(told('Q115', 20, topics), { trackers: [...trackers, { slug: 'horn', name: 'Horn', status: 'active', subject: 'Q115' }] })).toEqual([]);
  });

  it('not one that is always there, nor anything while there is nothing to compare with', () => {
    expect(look(told('Q1065', 20, topics))).toEqual([]);
    expect(networkProposals({ mentions: told('Q115', 20, topics), entities, trackers, today })).toEqual([]);
  });

  it('waits in the queue for a person: one sighting a week, and never folded into a topic', () => {
    const p = networkProposals({ mentions: [...usual, ...told('Q115', 20, topics)], entities, trackers, today });
    const now = new Date(`${today}T10:00:00Z`);
    let q = ingest(ingest(emptyState(now), p, now), p, now);
    q = step(q, { ctx: buildRouteContext([{ slug: 'sudan-conflict', name: 'Ethiopia and Sudan', status: 'active', country: 'ET', tags: ['ethiopia'] }]), lastRuns: {}, now });
    expect(q.stories).toHaveLength(1);
    expect(q.stories[0]).toMatchObject({ status: 'queued', sightingCount: 1 });
  });
});
