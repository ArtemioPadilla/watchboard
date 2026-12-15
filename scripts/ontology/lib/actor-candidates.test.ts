import { describe, expect, it } from 'vitest';
import { countTerms, namesIn } from './actor-candidates';

const country = (w: string) => ['Iranian', 'Israeli', 'Iran'].includes(w);

describe('namesIn', () => {
  it('drops offices and a country word that introduces them', () => {
    expect(namesIn('Talks resumed when Iranian Foreign Minister Abbas Araghchi arrived.', country)).toEqual(['Abbas Araghchi']);
    expect(namesIn('Officials said Prime Minister Benjamin Netanyahu would speak.', country)).toEqual(['Benjamin Netanyahu']);
  });
  it('keeps a country word that is part of a name', () => {
    expect(namesIn('Strikes by the Israel Defense Forces continued.', (w) => w === 'Israel')).toEqual(['Israel Defense Forces']);
  });
  it('keeps connectors inside a name and splits on possessives', () => {
    expect(namesIn('Ships crossed the Strait of Hormuz today.')).toEqual(['Strait of Hormuz']);
    expect(namesIn("Officials quoted Hamas's statement.")).toEqual(['Hamas']);
  });
  it('ignores a lone capitalised word that opens a sentence', () => {
    expect(namesIn('Officials met. Talks continued with NATO.')).toEqual(['NATO']);
  });
  it('keeps name prefixes such as New and North', () => {
    expect(namesIn('Flights from New York and North Korea resumed.')).toEqual(['New York', 'North Korea']);
  });
});

describe('countTerms', () => {
  it('counts events and distinct trackers once per event', () => {
    const t = countTerms([
      { tracker: 'a', detail: 'Talks with Hamas and Hamas again.' },
      { tracker: 'b', detail: 'Strikes on Hamas positions.' },
      { tracker: 'b', detail: 'A note on Hezbollah.' },
    ]);
    expect(t[0]).toEqual({ term: 'Hamas', events: 2, trackers: 2 });
    expect(t.find((x) => x.term === 'Hezbollah')).toEqual({ term: 'Hezbollah', events: 1, trackers: 1 });
  });
});
