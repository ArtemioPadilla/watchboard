import { describe, expect, it } from 'vitest';
import { figureIn } from './figure-fr-pt';

/** The narrow space is written as a middle dot here: it is invisible. */
const fr = (s: string) => figureIn(s, 'fr')?.replace(/\u202f/g, '·');
const pt = (s: string) => figureIn(s, 'pt');

describe('a figure in French and Portuguese', () => {
  it.each([
    ['1,454', '1·454', '1.454'],
    ['2,874 km²', '2·874 km²', '2.874 km²'],
    ['~12,000+', '~12·000+', '~12.000+'],
    ['1,698,488%', '1·698·488·%', '1.698.488%'],
    ['0.5%', '0,5·%', '0,5%'],
    ['21.1 million families', '21,1 millions de familles', '21,1 milhões de famílias'],
    ['~32% of households', '~32·% des ménages', '~32% dos domicílios'],
    ['~6 Billion', '~6 milliards', '~6 bilhões'],
    ['$145B', '145·Md$', 'US$ 145 bilhões'],
    ['$1.2 trillion', '1·200·Md$', 'US$ 1,2 trilhão'],
    ['Up to 13 killed', 'Jusqu’à 13 morts', 'Até 13 mortos'],
    ['15,000 (Aug 25, 2026)', '15·000 (25 août 2026)', '15.000 (25 ago. 2026)'],
    ['4 days (Sept 21–25)', '4 jours (21–25 sept.)', '4 dias (21–25 set.)'],
    ['Concluded', 'Terminé', 'Concluído'],
    ['2026', '2026', '2026'],
  ])('%s', (en, french, portuguese) => {
    expect(fr(en)).toBe(french);
    expect(pt(en)).toBe(portuguese);
  });

  it('says it whole or not at all', () => {
    for (const s of ['Blockade reinstated', '13 confirmed deaths', '~21,000 militants', '120 billion rubles']) {
      expect(fr(s)).toBeUndefined();
      expect(pt(s)).toBeUndefined();
    }
  });
});
