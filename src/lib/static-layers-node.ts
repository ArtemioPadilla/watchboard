/**
 * Which of a tracker's static layers have something to draw (build time only:
 * reads public/geo/layers from disk). A radio layer is cut to the tracker's
 * countries, and OpenStreetMap has no radio tower tagged in Israel, Palestine
 * or Yemen: their "Radio towers" switch turned nothing on. Read at each
 * build, so a layer comes back by itself once a refresh finds towers.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { staticLayerMeta } from './geo-layer-schema';

/** Country codes with at least one feature, per layer: one read per layer per build. */
const countriesOf = new Map<string, Set<string>>();

export function countriesWithData(id: string): Set<string> {
  let codes = countriesOf.get(id);
  if (!codes) {
    const layer = JSON.parse(readFileSync(resolve('public/geo/layers', `${id}.geojson`), 'utf8')) as { features: { properties?: { countryCode?: string } }[] };
    codes = new Set(layer.features.flatMap(f => f.properties?.countryCode ?? []));
    countriesOf.set(id, codes);
  }
  return codes;
}

/** The layers to offer: every worldwide one, and a country-scoped one only where one of its countries has a feature. */
export function layersWithData(ids: string[] | undefined, countryCodes: string[] | undefined, withData = countriesWithData): string[] | undefined {
  return ids?.filter(id => !staticLayerMeta(id)?.filterByCountry || (countryCodes ?? []).some(cc => withData(id).has(cc)));
}
