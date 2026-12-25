import { describe, it, expect } from 'vitest';
import { englishLookup, fallbackLang, localizedHeadline, mergeFallbacks } from './fallback-lang';

describe('fallbackLang', () => {
  it('marks English text on localized pages only', () => {
    expect(fallbackLang('es', true)).toBe('en');
    expect(fallbackLang('pt', true)).toBe('en');
    expect(fallbackLang('es', false)).toBeUndefined();
    expect(fallbackLang('fr', undefined)).toBeUndefined();
    // English pages never mark.
    expect(fallbackLang('en', true)).toBeUndefined();
    expect(fallbackLang(undefined, true)).toBeUndefined();
  });
});

describe('englishLookup', () => {
  it('answers from the payload lists', () => {
    const l = englishLookup({ eventIds: ['a'], eras: ['Events'] }, false);
    expect(l.event('a')).toBe(true);
    expect(l.event('b')).toBe(false);
    expect(l.era('Events')).toBe(true);
    expect(l.era('La guerra')).toBe(false);
  });

  it('treats everything as English when the localized page reads the English payload', () => {
    const l = englishLookup(undefined, true);
    expect(l.event('anything')).toBe(true);
    expect(l.era('anything')).toBe(true);
    expect(englishLookup(undefined, false).event('x')).toBe(false);
  });
});

describe('mergeFallbacks', () => {
  it('unions events and eras, takes meta/kpis as given', () => {
    const m = mergeFallbacks(
      [{ meta: true, kpis: false, eventIds: ['a', 'b'], eras: ['E'] }, { meta: false, kpis: true, eventIds: ['b', 'c'], eras: ['E', 'F'] }],
      { meta: true, kpis: true },
    );
    expect(m).toEqual({ meta: true, kpis: true, eventIds: ['a', 'b', 'c'], eras: ['E', 'F'] });
  });
});

describe('englishLookup with allEvents', () => {
  it('marks every event when the payload says none is translated, eras still by name', () => {
    const l = englishLookup({ allEvents: true, eventIds: [], eras: ['Events'] }, false);
    expect(l.event('any')).toBe(true);
    expect(l.era('Events')).toBe(true);
    expect(l.era('Guerra')).toBe(false);
  });
});

describe('mergeFallbacks sections', () => {
  it('marks a merged section English when any part served it in English, and adds nothing when none did', () => {
    const m = mergeFallbacks(
      [{ meta: false, kpis: false, eventIds: [], eras: [], sections: { casualties: true } }, { meta: false, kpis: false, eventIds: [], eras: [], sections: { econ: true, casualties: false } }],
      { meta: false, kpis: false },
    );
    expect(m.sections).toEqual({ casualties: true, econ: true });
    expect(mergeFallbacks([{ meta: false, kpis: false, eventIds: [], eras: [] }], { meta: false, kpis: false }).sections).toBeUndefined();
  });
});

describe('localizedHeadline', () => {
  it('serves the headline of the page language unmarked, and marks the English one where there is none', () => {
    expect(localizedHeadline('es', 'Strikes resume', 'Se reanudan los ataques')).toEqual({ text: 'Se reanudan los ataques', lang: undefined });
    expect(localizedHeadline('es', 'Strikes resume', undefined)).toEqual({ text: 'Strikes resume', lang: 'en' });
    expect(localizedHeadline('fr', 'Strikes resume', 'Les frappes reprennent')).toEqual({ text: 'Les frappes reprennent', lang: undefined });
    expect(localizedHeadline('fr', 'Strikes resume', undefined)).toEqual({ text: 'Strikes resume', lang: 'en' });
    expect(localizedHeadline('en', 'Strikes resume', 'x')).toEqual({ text: 'Strikes resume', lang: undefined });
    expect(localizedHeadline('es', undefined, undefined)).toEqual({ text: undefined, lang: undefined });
  });
});
