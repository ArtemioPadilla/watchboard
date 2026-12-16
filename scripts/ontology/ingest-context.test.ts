import { describe, expect, it } from 'vitest';
import type { Entity, Happening } from '../../src/lib/ontology/schemas';
import { buildIngestContext, contextFor, MAX_BYTES, neighboursOf, type ContextInput, type NeighbourEvent, type TrackerInfo } from './ingest-context';
import { happeningId } from './lib/happenings';

const now = new Date('2026-12-10T12:00:00Z');
const tracker = (slug: string, status = 'active', related: string[] = [], aiRelated: string[] = []): [string, TrackerInfo] => [slug, { slug, status, related, aiRelated }];
const entity = (id: string, en: string, aliases: string[] = []): Entity =>
  ({ id, kind: 'state', labels: { en }, aliases: { en: aliases } }) as Entity;
const hp = (id: string, date: string, members: [string, string][]): Happening => ({
  id,
  date,
  title: `Happening ${id}`,
  members: members.map(([t, e]) => ({ tracker: t, event: e, date, title: `${t} ${e}` })),
  sources: [],
  articles: ['example.org/a'],
});

function input(over: Partial<ContextInput> = {}): ContextInput {
  return {
    slug: 'saudi-arabia',
    now,
    trackers: new Map([
      tracker('saudi-arabia', 'active', ['yemen-conflict', 'drafty'], ['iran']),
      tracker('yemen-conflict'),
      tracker('iran'),
      tracker('drafty', 'draft'),
    ]),
    entityCounts: new Map([['Q851', 40], ['Q794', 12], ['Q1', 2]]),
    entities: new Map([
      ['Q851', entity('Q851', 'Saudi Arabia', ['Saudi', 'KSA', 'SA'])],
      ['Q794', entity('Q794', 'Iran')],
      ['Q1', entity('Q1', 'Rare')],
    ]),
    happenings: [hp('hp_20261201_aaaaaa', '2026-12-01', [['saudi-arabia', 'a'], ['yemen-conflict', 'b']]), hp('hp_20261001_bbbbbb', '2026-10-01', [['saudi-arabia', 'c'], ['iran', 'd']])],
    recentEvents: [],
    aliasUse: new Map([['Q851', new Map([['Saudi', 9], ['KSA', 2]])]]),
    ...over,
  };
}

describe('buildIngestContext', () => {
  it('lists focus entities by frequency with the aliases the tracker uses, and its recent happenings', () => {
    const text = buildIngestContext(input());
    expect(text).toContain('- Saudi Arabia (Q851, state) — also written "Saudi"');
    expect(text).not.toContain('"SA"'); // an ISO code is not a name
    expect(text).toContain('- Iran (Q794, state)\n');
    expect(text).not.toContain('Rare'); // in fewer than MIN_FOCUS_EVENTS events
    expect(text).toContain('- hp_20261201_aaaaaa · 2026-12-01 · "Happening hp_20261201_aaaaaa" — yours: a; also in yemen-conflict (b)');
    expect(text).not.toContain('hp_20261001_bbbbbb'); // older than 30 days
  });

  it('gives each neighbour event the id to link it by, and never lists a draft tracker', () => {
    const ev = (tracker: string, id: string, date: string, extra: Partial<NeighbourEvent> = {}): NeighbourEvent => ({ tracker, id, date, title: `${tracker} ${id}`, ...extra });
    const text = buildIngestContext(
      input({
        recentEvents: [
          ev('yemen-conflict', 'strike', '2026-12-09', { source: 'https://www.reuters.com/world/x-2026-12-09/' }),
          ev('yemen-conflict', 'grouped', '2026-12-09', { happening: 'hp_20261209_cccccc' }),
          ev('yemen-conflict', 'old', '2026-12-01'),
          ev('drafty', 'hidden', '2026-12-10'),
          ev('nobody', 'unrelated', '2026-12-10'),
        ],
      }),
    );
    expect(text).toContain(`- [yemen-conflict] 2026-12-09 · "yemen-conflict strike" — link id ${happeningId('2026-12-09', 'yemen-conflict/strike')} · source https://www.reuters.com/world/x-2026-12-09/`);
    expect(text).toContain('link id hp_20261209_cccccc');
    expect(text).not.toContain('old"'); // outside the 3-day window
    expect(text).not.toContain('drafty');
    expect(text).not.toContain('unrelated');
  });

  it('stays under the size cap by dropping whole lines', () => {
    const many = Array.from({ length: 400 }, (_, i): NeighbourEvent => ({
      tracker: 'yemen-conflict',
      id: `e${i}`,
      date: '2026-12-10',
      title: `A long neighbour title number ${i} about a strike, a statement and a response from several parties`,
      source: `https://www.example.org/news/2026/12/10/a-fairly-long-article-slug-${i}`,
    }));
    const hps = Array.from({ length: 200 }, (_, i) => hp(`hp_20261205_${String(i).padStart(6, '0')}`, '2026-12-05', [['saudi-arabia', `x${i}`], ['iran', `y${i}`]]));
    const text = buildIngestContext(input({ recentEvents: many, happenings: hps }));
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MAX_BYTES);
    for (const line of text.trimEnd().split('\n')) {
      if (line.startsWith('- [')) expect(line).toMatch(/· source https:\/\/www\.example\.org\/news\/2026\/12\/10\/a-fairly-long-article-slug-\d+$/);
    }
    expect(text).toContain('FOCUS ENTITIES');
    expect(text).toContain('NEIGHBOUR EVENTS');
  });
});

describe('neighboursOf', () => {
  it('ranks typed related, then shared happenings, then ai.relatedTrackers, without drafts', () => {
    expect(neighboursOf(input())).toEqual(['yemen-conflict', 'iran']);
  });
});

describe('on the real corpus', () => {
  it('fits the cap for the busiest trackers', () => {
    for (const slug of ['iran-conflict', 'ukraine-war', 'gaza-war', 'saudi-arabia']) {
      const text = contextFor(process.cwd(), slug, now);
      expect(Buffer.byteLength(text), slug).toBeLessThanOrEqual(MAX_BYTES);
      expect(text, slug).toMatch(/FOCUS ENTITIES[^\n]*\n- \S/);
    }
  });
});
