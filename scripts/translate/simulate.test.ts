import { describe, it, expect } from 'vitest';
import { modelCopies, predictedRejection } from './simulate';
import { splitLong, sha256, type TableItem } from './string-table';

describe('simulation helpers', () => {
  it('a run of outlet names is what a model hands back unchanged', () => {
    expect(modelCopies('Informador, López-Dóriga Digital, Nación321, Serpientes y Escaleras')).toBe(true);
    expect(modelCopies('Delegations from both sides met for six hours, officials said')).toBe(false);
  });

  it('predicts the per-part rejection of the previous check, and none under the new one', () => {
    const text = 'Data sourced from the official gazette and the statistics institute. '.repeat(15) + 'Reuters, Mexico News Daily, The Yucatan Times, La Razón de México, Revista Punto de Vista, '.repeat(15);
    const parts = splitLong(text).map((p, k) => ({ id: `s1.${k + 1}`, text: p.text, sep: p.sep }));
    const item: TableItem = { id: 's1', hash: sha256(text), f: 'meta.json footerNote', text, tier: 1, parts };
    expect(predictedRejection(item, 'es', 'old')).toBe(true);
    expect(predictedRejection(item, 'es', 'new')).toBe(false);
  });
});
