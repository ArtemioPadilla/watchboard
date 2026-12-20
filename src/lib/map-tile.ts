/**
 * map-tile.ts — the map a card shows when its tracker has no usable event
 * photo: event media → our own static map (/maps/{slug}.svg, drawn at build
 * by src/lib/tracker-static-map.ts) → an OpenStreetMap tile, only if that
 * file is missing → the domain gradient. cardMapUrls() gives the two map
 * steps in order; a card moves to the next one on <img> onError.
 *
 * OpenStreetMap's tile servers answer a request without a Referer with
 * HTTP 200 and a picture reading "Access blocked: App is not following the
 * tile usage policy" (https://osm.wiki/Blocked). Being a 200, it never
 * reaches an <img> onError, so the fallback chain stops on the warning.
 * Every thumbnail <img> carried referrerPolicy="no-referrer" (right for news
 * photos: it keeps the reader's page out of the outlet's logs and gets past
 * hotlink checks), and the homepage cards drew the warning in place of the
 * map from then on (reported by the owner, 2026-12-20).
 *
 * So a tile is requested with the page's origin as Referer, as the policy
 * asks, and anything else keeps "no-referrer": use thumbReferrerPolicy() on
 * every <img> whose src may be a tile.
 */

export const OSM_TILE_HOST = 'tile.openstreetmap.org';

/** The z/x/y tile (default zoom 5) that contains lat/lon. */
export function osmTileUrl(lat: number, lon: number, zoom = 5): string {
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return `https://${OSM_TILE_HOST}/${zoom}/${x}/${y}.png`;
}

export function isOsmTile(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    return new URL(url).hostname === OSM_TILE_HOST;
  } catch {
    return false;
  }
}

/**
 * Referrer policy for a card image: the page origin for an OpenStreetMap
 * tile (the tile servers block requests without one), none for anything
 * else.
 */
export function thumbReferrerPolicy(url: string | undefined | null): 'strict-origin-when-cross-origin' | 'no-referrer' {
  return isOsmTile(url) ? 'strict-origin-when-cross-origin' : 'no-referrer';
}

/** Base path the site is served from ('/' in production and tests). */
function basePath(): string {
  const base: string = import.meta.env.BASE_URL ?? '/';
  return base.endsWith('/') ? base : `${base}/`;
}

/** The tracker's own static map, built from Natural Earth by /maps/[tracker].svg.ts. */
export function staticMapUrl(slug: string, base = basePath()): string {
  return `${base}maps/${encodeURIComponent(slug)}.svg`;
}

/**
 * The map fallbacks of a card, in order: the static map, then the OSM tile
 * (kept only for a build without the static file). Empty without a map centre.
 */
export function cardMapUrls(tracker: { slug: string; mapCenter?: { lat: number; lon: number } }, base = basePath()): string[] {
  if (!tracker.mapCenter) return [];
  return [staticMapUrl(tracker.slug, base), osmTileUrl(tracker.mapCenter.lat, tracker.mapCenter.lon)];
}
