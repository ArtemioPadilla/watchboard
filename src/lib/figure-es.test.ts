import { describe, expect, it } from 'vitest';
import { figureEs } from './figure-es';

describe('figureEs', () => {
  it.each([
    // Money: a billion is a thousand millions, a trillion a "billón".
    ['$145 billion', 'US$145,000 M'], ['$2.3B', 'US$2,300 M'], ['$1 trillion', 'US$1 billón'], ['$1.2–1.5 trillion', 'US$1.2–1.5 billones'], ['$33.0 billion USD', 'US$33,000 M'],
    ['21.9 million', '21.9 millones'], ['1 million', '1 millón'], ['€20 billion', '€20,000 millones'],
    // Counts.
    ['Up to 13 killed', 'Hasta 13 muertos'], ['1 killed', '1 muerto'], ['1,200+', '1,200+'], ['Unknown', 'Se desconoce'], ['~1,200 (est.)', '~1,200 (est.)'], ['Hundreds', 'Cientos'],
    // Dates.
    ['Feb 28, 08:10', '28 feb, 08:10'], ['Aug 25, 2026', '25 ago 2026'], ['as of Dec 2026', 'al dic 2026'],
    // Changes.
    ['+12% YoY', '+12 % anual'], ['-3.1 pp since 2019', '-3.1 pp desde 2019'], ['vs 2022 peak', 'frente al máximo de 2022'], ['unchanged', 'Sin cambio'],
    // Nothing to say in another language.
    ['1,234', '1,234'], ['—', '—'],
  ])('%s → %s', (en, es) => expect(figureEs(en)?.toLowerCase()).toBe(es.toLowerCase()));

  it('one word it does not know and it says nothing: half a phrase in Spanish is worse than the phrase in English', () => {
    for (const t of ['Blockade reinstated', '13 killed near Kharkiv', '$145 billion pledged', 'Up to 13 ambulances']) expect(figureEs(t), t).toBeUndefined();
  });

  it('never changes a figure that is not a scaled one', () => {
    const digits = (s: string) => (s.match(/\d+/g) ?? []).sort().join(' ');
    for (const t of ['Up to 13 killed', 'Aug 25, 2026', '+1,299 ha', '58,930 killed and 1 missing', '12–14 deaths', 'vs Q3 2025']) expect(digits(figureEs(t)!).replace(/\b3 (?=2025)/, '3 '), t).toBe(digits(t));
  });
});
