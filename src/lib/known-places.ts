/**
 * known-places.ts — reads src/data/known-places.json (GeoNames, built by
 * scripts/geo/build-known-places.ts): a place name → every place that has it.
 * Pure; the file is 1.5 MB, so only build and script code loads it.
 */
import { COUNTRY_ALIASES } from './country-names';
import { normalizeName } from './gazetteer';

/** Country, latitude, longitude and, from 100,000 people on, how many hundred thousand. */
export type KnownSpot = [country: string, lat: number, lon: number, size?: number];
export interface KnownPlaces { places: Record<string, KnownSpot[]>; /** States and provinces. */ regions: string[]; /** Names dozens of towns share; `places` has only their cities. */ common: string[] }

/** Normalised without apostrophes or hyphens: "Al-Ka'aniyah" and "Al Kaaniyah" are one name. */
export function placeKey(name: string): string {
  return normalizeName(name).replace(/'/g, '').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}

export function spotsOf(known: KnownPlaces, name: string): KnownSpot[] {
  const key = placeKey(name);
  return Object.hasOwn(known.places, key) ? known.places[key] : [];
}

let codes: Map<string, string> | null = null;
/** ISO code of a country named in English or Spanish ("Sudán", "Singapore"), or undefined. */
export function countryCode(name: string): string | undefined {
  if (!codes) {
    codes = new Map();
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    for (const locale of ['en', 'es']) {
      const names = new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' });
      for (const a of letters) for (const b of letters) {
        const n = names.of(a + b);
        // Withdrawn codes (AN, SU, YU…) give today's name or none that a label uses.
        if (n && !codes.has(placeKey(n))) codes.set(placeKey(n), a + b);
      }
    }
    for (const [code, list] of Object.entries(COUNTRY_ALIASES)) for (const n of list) codes.set(placeKey(n), code);
    for (const [n, code] of [['uae', 'AE'], ['drc', 'CD'], ['dr congo', 'CD'], ['turkey', 'TR'], ['usa', 'US'], ['us', 'US'], ['england', 'GB'], ['scotland', 'GB'], ['wales', 'GB'], ['gaza', 'PS'], ['west bank', 'PS'], ['palestine', 'PS'], ['ivory coast', 'CI'], ['czech republic', 'CZ'], ['myanmar', 'MM'], ['hong kong', 'HK'], ['macau', 'MO']]) codes.set(n, code);
  }
  return codes.get(placeKey(name));
}

/** The GeoNames list with the places a person checked by hand (src/data/reviewed-places.json). */
export function withReviewed(known: KnownPlaces, reviewed: { places: Record<string, KnownSpot[]> }): KnownPlaces {
  const places = { ...known.places };
  for (const [name, spots] of Object.entries(reviewed.places)) places[name] = [...(Object.hasOwn(places, name) ? places[name] : []), ...spots];
  return { ...known, places };
}
