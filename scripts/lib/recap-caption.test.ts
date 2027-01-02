import { describe, expect, it } from 'vitest';
import { previewText, recapCaptions, type RecapForPost } from './recap-caption.js';

const stories = Array.from({ length: 17 }, (_, i) => ({ text: `Noticia ${i + 1} del año con <una> frase & más de sesenta letras de largo.` }));
const all: RecapForPost[] = (['year', 'good'] as const).flatMap((edition) => (['en', 'es'] as const).map((lang) => ({ year: 2027, edition, lang, stories })));

describe('the posts of the year recap', () => {
  it.each(all)('$edition in $lang fits every network and says it was made with AI', (p) => {
    const t = recapCaptions(p);
    expect([...new Intl.Segmenter().segment(t.bluesky)].length).toBeLessThanOrEqual(300);
    expect(t.full.length).toBeLessThanOrEqual(2100);
    expect(t.telegram.length).toBeLessThanOrEqual(900);
    expect(t.telegram).not.toMatch(/<una>/);
    expect(t.bluesky).toMatch(/AI|IA/);
    expect(t.full).toMatch(/AI|IA/);
  });
  it('the message to the owner says how to stop it, and a rehearsal says it is one', () => {
    const stop = previewText(all[1], 'https://github.com/o/r/issues/9', '31 de diciembre');
    expect(stop).toContain('https://github.com/o/r/issues/9');
    expect(stop.length).toBeLessThanOrEqual(1024);
    expect(previewText(all[3], null, '')).toContain('no se publica nada');
  });
});
