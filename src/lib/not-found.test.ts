import { describe, expect, it } from 'vitest';
import { addressesLike, addressLanguage, addressWords, missingSpanishEvent, topicLike, topicNamed } from './not-found';
import type { TopicNames } from './topic-names';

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
    // An address of ours without its prefix: the word says which language.
    expect(addressLanguage('/hoy/2026-12-23/')).toBe('es');
    expect(addressLanguage('/carte/')).toBe('fr');
  });

  it.each([
    ['/hoy/', '/es/hoy/'],
    ['/hoy/2026-12-23/', '/es/hoy/2026-12-23/'],
    ['/temas/', '/es/temas/'],
    ['/temas', '/es/temas/'],
    ['/mapa/', '/es/mapa/'],
    ['/carte/', '/fr/carte/'],
    ['/es/today/', '/es/hoy/'],
    ['/es/topics/', '/es/temas/'],
    ['/es/map/', '/es/mapa/'],
    ['/es/about/', '/es/acerca/'],
    ['/es/ukraine/about/', '/ukraine/about/'],
    ['/es/ukraine/globe/', '/ukraine/globe/'],
    ['/fr/today/', '/today/'],
    ['/pt/methodology/', '/methodology/'],
  ])('%s leads to %s', (from, to) => {
    expect(addressesLike(from)[0]).toBe(to);
    // Never back to itself: the page would load for ever.
    expect(addressesLike(from)).not.toContain(from);
  });

  it('asks nothing for an address in no language, nor for an event, which has its own way out', () => {
    expect(addressesLike('/nada/')).toEqual([]);
    expect(addressesLike('/es/gaza-war/events/2026-12-19-rafah-crossing/')).toEqual([]);
    expect(addressesLike('/wb/es/today/', '/wb/')[0]).toBe('/wb/es/hoy/');
  });

  it('knows the Spanish word for a page whose address stayed in English', () => {
    expect(addressesLike('/es/buscar/')).toEqual(['/es/search/', '/search/']);
    expect(addressesLike('/wb/buscar', '/wb/')[0]).toBe('/wb/es/search/');
    expect(addressesLike('/es/fuentes/')).toEqual(['/es/sources/', '/sources/']);
  });

  it('finds the topic an address was written for', () => {
    const topics: TopicNames[] = [
      { slug: 'ice-history', names: ['ICE', 'ice history'], label: {} },
      { slug: 'spacex-history', names: ['SpaceX', 'spacex history'], label: {} },
      { slug: 'ukraine-war', names: ['Ukraine War', 'Guerra en Ucrania'], label: {} },
    ];
    const like = (path: string) => topicLike(addressWords(path), topics)?.slug;
    expect(like('/es/ice/')).toBe('ice-history');
    expect(like('/es/spacex/')).toBe('spacex-history');
    expect(like('/guerra-ucrania/algo/')).toBe('ukraine-war');
    expect(like('/ukrane-war.html')).toBe('ukraine-war');
    expect(like('/zzqxj/')).toBeUndefined();
    expect(like('/es/')).toBeUndefined();
    // The whole name leads there; a part of it, or more than it, is only offered.
    const named = (path: string) => topicNamed(path, '/', topics)?.slug;
    expect(['/es/ice/', '/ice', '/guerra-en-ucrania/', '/es/ice/x/', '/ukraine/', '/es/'].map(named)).toEqual(['ice-history', 'ice-history', 'ukraine-war', undefined, undefined, undefined]);
  });
});
