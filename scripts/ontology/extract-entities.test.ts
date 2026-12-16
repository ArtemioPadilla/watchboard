import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { withoutNames } from './extract-entities';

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
