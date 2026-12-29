import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { headlineNames, MAX_NAMES_PER_NOTICE } from './headline-names';

describe('the names of a headline', () => {
  const namesOf = headlineNames(process.cwd());
  // Any event the extractor found Trump in: the data moves every day.
  const [tracker, id] = readdirSync('ontology/event-entities').filter((f) => f.endsWith('.json')).flatMap((f) => {
    const { events } = JSON.parse(readFileSync(`ontology/event-entities/${f}`, 'utf8')) as { events: Record<string, { entities?: string[] }> };
    const hit = Object.entries(events).find(([, e]) => e.entities?.includes('Q22686') && e.entities.includes('Q30'));
    return hit ? [[f.replace('.json', ''), hit[0]] as const] : [];
  })[0];

  it('only what the headline says, and never a name that has its own topic', () => {
    expect(namesOf(tracker, [id], 'Trump speaks to the United States')).toEqual(['Q22686']);
    expect(namesOf(tracker, [id], 'Talks go on in Geneva')).toEqual([]);
    expect(namesOf(tracker, ['no-such-event'], 'Trump speaks')).toEqual([]);
    expect(namesOf('no-such-topic', [id], 'Trump speaks')).toEqual([]);
    expect(MAX_NAMES_PER_NOTICE).toBeLessThan(6);
  });
});
