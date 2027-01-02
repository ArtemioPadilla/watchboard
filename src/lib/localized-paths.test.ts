import { describe, expect, it } from 'vitest';
import { fromLocalePath, toLocalePath } from './localized-paths';

describe('translated addresses', () => {
  const pairs = [['/today/', '/hoy/'], ['/today/2026-12-22/', '/hoy/2026-12-22/'], ['/today/archive/', '/hoy/archivo/'], ['/topics/', '/temas/'], ['/privacy/', '/privacidad/']];
  it.each(pairs)('%s ↔ %s, both ways', (en, es) => {
    expect(toLocalePath(en, 'es')).toBe(es);
    expect(fromLocalePath(es, 'es')).toBe(en);
  });
  it('leaves every other path, other languages and look-alikes alone', () => {
    for (const p of ['/', '/iran-conflict/', '/todayish/', '/privacy-law/']) {
      expect(toLocalePath(p, 'es')).toBe(p);
      expect(fromLocalePath(p, 'es')).toBe(p);
    }
    expect(toLocalePath('/today/', 'fr')).toBe('/today/');
    expect(toLocalePath('/today', 'es')).toBe('/hoy/');
    expect([toLocalePath('/topics/', 'fr'), toLocalePath('/topics/', 'pt'), fromLocalePath('/sujets/', 'fr')]).toEqual(['/sujets/', '/temas/', '/topics/']);
  });
});
