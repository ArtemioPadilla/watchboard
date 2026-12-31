import { describe, expect, it } from 'vitest';
import { englishText, mapInLocale, withEnglish } from './map-english';
import type { TrackerDataView } from './tracker-data-payload';

const view = (englishFallback?: TrackerDataView['englishFallback']) => ({
  mapPoints: [{ id: 'a', label: 'Strait of Hormuz' }], mapLines: [{ id: 'l', label: 'x' }], events: [{ id: 'e' }, { id: 'f' }], englishFallback,
}) as unknown as TrackerDataView;

describe('what of the map is in English', () => {
  it('is everything when the page reads the English file, and nothing on an English page', () => {
    const es = mapInLocale(view(), 'es');
    expect(es.mapPoints[0].en).toBe(3);
    expect(es.mapLines[0].en).toBe(3);
    expect(es.events.map((e) => e.lang)).toEqual(['en', 'en']);
    expect(mapInLocale(view(), 'en').mapPoints[0].en).toBeUndefined();
  });

  it('is what the localized file says', () => {
    const es = mapInLocale(view({ allEvents: false, eventIds: ['f'], eras: [] }), 'es');
    expect(es.mapPoints[0].en).toBeUndefined();
    expect(es.events.map((e) => e.lang)).toEqual([undefined, 'en']);
  });

  it('says so in words for a phrase, not for the name of a place, and never of a translated text', () => {
    const both = withEnglish({ id: 'a' }, true, true);
    expect(englishText(both, 'name', 'Northeast of Khasab, Oman', 'es')).toEqual({ lang: 'en', className: 'en-mark' });
    expect(englishText(both, 'name', 'Port Sudan', 'fr')).toEqual({ lang: 'en' });
    expect(englishText({}, 'name', 'Ataque masivo contra Kiev', 'es')).toEqual({});
    expect(englishText(withEnglish({}, false, true), 'name', 'Drone strike hits port', 'es')).toEqual({});
    expect(englishText(both, 'note', 'Strike on the port', 'en')).toEqual({});
  });
});
