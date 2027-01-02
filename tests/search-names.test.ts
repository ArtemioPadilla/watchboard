/**
 * Thirty searches a reader makes and what must come first, over the real
 * topics, people and places. One function answers them all (src/lib/match.ts):
 * the filter of /topics/, the list of the map, the 404 page and the search.
 */
import { describe, expect, it } from 'vitest';
import { cards, namedIn, topicMeant, topicLabel, vocabulary } from '../src/lib/topic-names';
import { entityNames, topicNames } from '../src/lib/topic-names-node';
import { meant, rank } from '../src/lib/match';

const topics = topicNames();
const entities = entityNames();
const topicsFor = (q: string) => rank(topics, q, (t) => t).map((x) => x.item.slug);

describe('thirty searches and what they find first', () => {
  it.each([
    // Topics, by the words people use for them
    ['mexico', 'mexico'],
    ['México', 'mexico'],
    ['MEXIQUE', 'mexico'],
    ['ICE', 'ice-history'],
    ['migra', 'ice-history'],
    ['deportación', 'ice-history'],
    ['fútbol', 'world-cup-2026'],
    ['futbol', 'world-cup-2026'],
    ['mundial de futbol', 'world-cup-2026'],
    ['Copa do Mundo', 'world-cup-2026'],
    ['Brasil', 'brazil'],
    ['Brésil', 'brazil'],
    ['golpe', 'chile-allende-pinochet'],
    ['pinochet', 'chile-allende-pinochet'],
    ['revolución mexicana', 'mexico'],
    ['segunda guerra mundial', 'world-war-2'],
    ['1968', 'tlatelolco-1968'],
    ['guerra en ucrania', 'ukraine-war'],
    ['Insurrection au Sahel', 'sahel-insurgency'],
    ['tipo de cambio', 'mexico'],
    ['11 de septiembre', 'september-11'],
    ['torres gemelas', 'september-11'],
    ['chernobil', 'chernobyl-disaster'],
    ['covid', 'covid-pandemic'],
    ['OTAN', 'Q7184'],
    ['tipo de cambio en México', 'mexico'],
    // People, however they are spelt
    ['Volodymyr Zelensky', 'Q3874799'],
    ['Zelensky', 'Q3874799'],
    ['zelenskyy', 'Q3874799'],
    ['Volodímir Zelenski', 'Q3874799'],
    ['Benjamin Netanyahu', 'Q43723'],
    ['Benjamín Netanyahu', 'Q43723'],
    ['putin', 'Q7747'],
    ['Maduro', 'Q58132'],
  ])('%s → %s', (query, first) => {
    expect(cards(query, topics, entities, 'es', '/')[0]?.id).toBe(first);
  });

  it('a query of two things leads to the topic one of its words names', () => {
    const ids = (q: string) => namedIn(q, topics, entities, 'es', '/').map((c) => c.id);
    expect(ids('ICE Chicago')[0]).toBe('ice-history');
    expect(namedIn('ICE Chicago', topics, entities, 'es', '/')[0].rest).toBe('Chicago');
    expect(ids('muertos en Gaza')[0]).toBe('gaza-war');
    expect(ids('guerra')).toEqual([]);
    expect(cards('11 de septiembre', topics, entities, 'es', '/').map((c) => c.id)).toContain('chile-allende-pinochet');
  });

  it('México with an accent finds what mexico does', () => {
    expect(topicsFor('México')).toEqual(topicsFor('mexico'));
    expect(topicsFor('mexico').length).toBeGreaterThan(8);
  });

  it('ICE is not in "dice", "Vicente" nor "service"', () => {
    for (const slug of ['gaza-war', 'fox-presidency', 'usmca-trade-rupture']) expect(topicsFor('ICE')).not.toContain(slug);
  });

  it('"historia" finds the stories that ended', () => {
    expect(topicsFor('historia')).toEqual(expect.arrayContaining(['china', 'israel', 'chernobyl-disaster', 'chile-allende-pinochet', 'world-war-1']));
  });

  it('a card is in the language of the page, and its link too', () => {
    expect(cards('Brazil', topics, entities, 'pt', '/')[0]).toMatchObject({ name: 'Brasil', href: '/pt/brazil/' });
    expect(cards('zelensky', topics, entities, 'es', '/')[0]).toMatchObject({ name: 'Volodímir Zelenski', href: '/es/entity/Q3874799/' });
    expect(topicLabel(topics.find((t) => t.slug === 'brazil')!, 'fr')).toBe('Brésil');
  });

  it('a word that is nowhere finds nothing, and one mistyped is offered well written', () => {
    for (const q of ['flibbertigibbet', 'zzqxj', 'blorptastic']) {
      expect(cards(q, topics, entities, 'en', '/')).toEqual([]);
      expect(topicMeant(q, topics)).toBeUndefined();
    }
    const known = vocabulary([...topics, ...entities]);
    expect(meant('Netanyaho', ['netanyaho'], known)).toBe('Netanyahu');
    expect(meant('Zelenskj', ['zelenskj'], known)).toMatch(/^Zelensk/);
    expect(topicMeant('guerra en Ucrnaia', topics)).toBe('guerra en Ucrania');
  });

  it('every topic of the hand-made words exists', async () => {
    const extra = (await import('../src/data/topic-words.json')).default;
    expect(Object.keys(extra).filter((s) => !topics.some((t) => t.slug === s))).toEqual([]);
  });

  it('the files stay small (about 20 KB each on the wire, with room for the topics to come)', () => {
    expect(JSON.stringify(topics).length).toBeLessThan(250_000);
    expect(JSON.stringify(entities).length).toBeLessThan(200_000);
  });
});
