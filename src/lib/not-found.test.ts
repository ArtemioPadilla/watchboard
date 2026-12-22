import { describe, expect, it } from 'vitest';
import { addressLanguage, missingSpanishEvent } from './not-found';

describe('the 404 page', () => {
  it('knows an event that is not in Spanish by its address', () => {
    expect(missingSpanishEvent('/es/gaza-war/events/2026-12-19-rafah-crossing/')).toEqual({ topic: '/es/gaza-war/', english: '/gaza-war/events/2026-12-19-rafah-crossing/' });
    expect(missingSpanishEvent('/wb/es/gaza-war/events/2026-12-19-rafah-crossing', '/wb/')).toEqual({ topic: '/wb/es/gaza-war/', english: '/wb/gaza-war/events/2026-12-19-rafah-crossing/' });
    for (const other of ['/gaza-war/events/2026-12-19-x/', '/es/gaza-war/', '/fr/gaza-war/events/2026-12-19-x/', '/es/gaza-war/events/', '/es/../events/2026-12-19-x/']) {
      expect(missingSpanishEvent(other), other).toBeNull();
    }
  });

  it('speaks the language of the address', () => {
    expect(addressLanguage('/es/nada/')).toBe('es');
    expect(addressLanguage('/wb/pt/nada/', '/wb/')).toBe('pt');
    expect(addressLanguage('/estonia/')).toBeNull();
  });
});
