import { describe, expect, it } from 'vitest';
import { getEntityPages } from './entity-pages-node';
import { entityDescription, fromWikidata } from './entity-description';

describe('who somebody is, in one line (plan 8.3)', () => {
  it('Wikidata’s own line, in the language of the page', () => {
    const e = { id: 'Q9', description: 'capital of France', descriptionEs: 'capital de Francia' };
    expect(entityDescription(e, 'en')).toBe('Capital of France');
    expect(entityDescription(e, 'es')).toBe('Capital de Francia');
    expect(entityDescription({ id: 'Q9', description: 'capital of France' }, 'es')).toBeUndefined();
  });

  it('a line that judges is not shown; the reviewed one is', () => {
    expect(entityDescription({ id: 'Q9', description: 'far-right extremist leader' }, 'en')).toBeUndefined();
    const cjng = { id: 'Q6126837', descriptionEs: 'organización narcoterrorista y grupo paramilitar mexicano' };
    expect(entityDescription(cjng, 'es')).toBe('Organización criminal mexicana dedicada al narcotráfico');
    expect(fromWikidata(cjng)).toBe(false);
  });

  it('nearly every profile has one in both languages', () => {
    const pages = [...getEntityPages().values()];
    for (const locale of ['en', 'es']) {
      const without = pages.filter((p) => !entityDescription(p, locale)).map((p) => p.labels.en);
      expect(without.length / pages.length, `${locale}: ${without.join(', ')}`).toBeLessThan(0.08);
    }
  });
});
