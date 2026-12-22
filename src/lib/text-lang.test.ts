import { describe, expect, it } from 'vitest';
import { fallbackTextLang, readsAsSpanish, nameLang } from './text-lang';
import { looksSpanish } from '../../scripts/lib/spanish-channels';

const SPANISH = 'No vamos a permitir que la violencia se imponga sobre la ley en la Ciudad de México.';
const ENGLISH = 'We will not let violence prevail over the law in Mexico City, the mayor said.';

describe('fallbackTextLang (audit round 3, SEO #11a)', () => {
  it('leaves a Spanish quote unmarked on a Spanish page', () => {
    expect(fallbackTextLang(SPANISH, 'es', true)).toBeUndefined();
  });
  it('marks a Spanish quote as Spanish on French and Portuguese pages', () => {
    expect(fallbackTextLang(SPANISH, 'fr', true)).toBe('es');
    expect(fallbackTextLang(SPANISH, 'pt', true)).toBe('es');
  });
  it('marks English text from the English file as English', () => {
    expect(fallbackTextLang(ENGLISH, 'es', true)).toBe('en');
  });
  it('marks nothing on English pages or for served translations', () => {
    expect(fallbackTextLang(ENGLISH, 'en', true)).toBeUndefined();
    expect(fallbackTextLang(ENGLISH, 'es', false)).toBeUndefined();
    expect(fallbackTextLang(undefined, 'es', true)).toBeUndefined();
  });
  it('agrees with the Spanish channels\' looksSpanish', () => {
    for (const s of [SPANISH, ENGLISH, 'El Congreso aprobó la reforma.', 'Hello world', 'La OTAN y la UE', 'Sheinbaum dijo que el T-MEC sigue vigente']) {
      expect(readsAsSpanish(s)).toBe(looksSpanish(s));
    }
  });
});

describe('nameLang', () => {
  it('a Spanish name by its small words or accents, anything else English', () => {
    expect(nameLang('Estrecho de Ormuz', 'es')).toBeUndefined();
    expect(nameLang('Base aérea', 'es')).toBeUndefined();
    expect(nameLang('Cargo Vessel Struck — N. Persian Gulf (Day 95)', 'es')).toBe('en');
    expect(nameLang('Cargo Vessel Struck', 'en')).toBeUndefined();
    expect(nameLang('Cargo Vessel Struck', 'fr')).toBe('en');
  });
});
