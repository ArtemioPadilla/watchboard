/**
 * globe-offer.ts — whether a tracker's pages link to its 3D globe.
 *
 * `globe.enabled` in tracker.json says the globe page is built. Linking to it
 * is a separate question: a tracker with no mapped places opened an empty
 * globe that spun over nothing (sara-duterte-impeachment, 0 places;
 * quebec-independence, 3). Below MIN_GLOBE_PLACES the 3D button, the mobile
 * header link and the directory's "3D Globe" badge are left out (audit
 * decision 5). The page itself is still built, so an old link keeps working.
 *
 * A place is a map point or a map line: a tracker of routes alone still has
 * something to show in 3D.
 */

/** Fewest mapped places (points + lines) for which the 3D globe is offered. */
export const MIN_GLOBE_PLACES = 5;

export interface GlobeOfferInput {
  globe?: { enabled?: boolean };
}

export interface GlobePlaces {
  mapPoints?: readonly unknown[];
  mapLines?: readonly unknown[];
}

export function globePlaceCount(data: GlobePlaces): number {
  return (data.mapPoints?.length ?? 0) + (data.mapLines?.length ?? 0);
}

/** True when the tracker's pages should link to its 3D globe. */
export function globeOffered(config: GlobeOfferInput, data: GlobePlaces): boolean {
  return !!config.globe?.enabled && globePlaceCount(data) >= MIN_GLOBE_PLACES;
}

/** What the 2D map wrote in its address that the globe reads too: the dates, the item chosen, the categories off. */
const SHARED = ['from', 'date', 'sel', 'hide'];

/** The 3D page on the view the reader has on the map: it opened on another week, with nothing chosen. */
export function globeAddress(globeHref: string, search: string): string {
  const mine = new URLSearchParams(search);
  const kept = new URLSearchParams(SHARED.flatMap((k) => { const v = mine.get(k); return v ? [[k, v]] : []; })).toString();
  return kept ? `${globeHref}?${kept}` : globeHref;
}
