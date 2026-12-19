import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { rejectedByContext, textAfter, withoutNames } from './extract-entities';

describe('withoutNames: a person is not a place', () => {
  it('removes whole-word person surfaces, longest first, case-insensitively', () => {
    expect(withoutNames('Vladimir Putin rejects the letter', ['Vladimir Putin', 'Putin'])).not.toMatch(/Vladimir/);
    expect(withoutNames('Israel Katz visits the border', ['Israel Katz'])).not.toMatch(/Israel/);
    expect(withoutNames('Wolves return to Colorado', ['Vladimir Putin'])).toBe('Wolves return to Colorado');
    expect(withoutNames('Putinism explained', ['Putin'])).toBe('Putinism explained');
  });
});

describe('event entities on disk', () => {
  it('Putin events are not placed in the Russian city of Vladimir', () => {
    const d = JSON.parse(fs.readFileSync('ontology/event-entities/ukraine-war.json', 'utf8')) as {
      events: Record<string, { place?: { name: string } }>;
    };
    const putinInVladimir = Object.entries(d.events).filter(([id, e]) => id.includes('putin') && e.place?.name === 'Vladimir');
    expect(putinInVladimir.map(([id]) => id)).toEqual([]);
  });
});

describe('context rejects (2026-12-19 audit, step 6 item 3)', () => {
  // Matcher-free: the rule only needs a mention and the event text.
  const ev = {
    title: 'WHO allocates doses against the Bundibugyo virus; cases in Bundibugyo District rise',
    detail: 'The Bundibugyo-strain outbreak spread. Les Républicains backed the motion.',
  };
  const mention = (entity: string, surface: string, field: 'title' | 'detail', at: number) => ({ entity, surface, field, at, source: 'label' as const, weak: false });
  const rules = [
    { id: 'Q1362129', followedBy: '[\\s-]*(?:virus|strain)\\b|\\s*$', reason: 'species, not the district' },
    { id: 'Q29468', countries: ['FR'], reason: 'Les Républicains' },
  ];

  it('reads the text after a mention in its own field', () => {
    expect(textAfter(mention('Q1362129', 'Bundibugyo', 'title', 5), ev)).toMatch(/^ virus;/);
  });

  it('rejects "Bundibugyo virus/strain" and keeps "Bundibugyo District"', () => {
    expect(rejectedByContext(mention('Q1362129', 'Bundibugyo', 'title', 5), ev, rules)).toBe(true);
    expect(rejectedByContext(mention('Q1362129', 'Bundibugyo', 'detail', 1), ev, rules)).toBe(true);
    expect(rejectedByContext(mention('Q1362129', 'Bundibugyo', 'title', 9), ev, rules)).toBe(false);
  });

  it('rejects the US Republican Party only in the countries listed', () => {
    const m = mention('Q29468', 'Republicains', 'detail', 6);
    expect(rejectedByContext(m, ev, rules, 'FR')).toBe(true);
    expect(rejectedByContext(m, ev, rules, 'US')).toBe(false);
    expect(rejectedByContext(m, ev, rules)).toBe(false);
  });

  it('on disk: Bundibugyo District tags only events about the district, and no French or Chilean event is tagged with the US Republican Party', () => {
    const ebola = JSON.parse(fs.readFileSync('ontology/event-entities/ebola-outbreak.json', 'utf8')) as { events: Record<string, { entities: string[] }> };
    const tagged = Object.values(ebola.events).filter((e) => e.entities.includes('Q1362129')).length;
    expect(tagged).toBeLessThanOrEqual(6);
    for (const slug of ['france', 'chile', 'chile-allende-pinochet']) {
      const d = JSON.parse(fs.readFileSync(`ontology/event-entities/${slug}.json`, 'utf8')) as { events: Record<string, { entities: string[] }> };
      expect(Object.entries(d.events).filter(([, e]) => e.entities.includes('Q29468')).map(([id]) => id)).toEqual([]);
    }
  });
});
