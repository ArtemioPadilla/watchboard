/**
 * /maps/{slug}.svg — the card fallback map of every non-draft tracker with a
 * map centre, drawn at build time from the Natural Earth 1:110m countries in
 * public/geo/countries-110m.json (src/lib/tracker-static-map.ts). The cards
 * (src/lib/map-tile.ts) show it when a tracker has no usable event photo,
 * instead of an OpenStreetMap tile.
 */
import type { APIRoute, GetStaticPaths } from 'astro';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadAllTrackers } from '../../lib/tracker-registry';
import { renderStaticMap, type CountryCollection } from '../../lib/tracker-static-map';

let countries: CountryCollection | undefined;
function loadCountries(): CountryCollection {
  // From process.cwd(): a path from import.meta.url points into dist/ in the static build (#399).
  countries ??= JSON.parse(readFileSync(join(process.cwd(), 'public', 'geo', 'countries-110m.json'), 'utf8')) as CountryCollection;
  return countries;
}

export const getStaticPaths: GetStaticPaths = () =>
  loadAllTrackers()
    .filter((t) => t.status !== 'draft' && !!t.map?.center)
    .map((t) => ({ params: { tracker: t.slug }, props: { config: t } }));

export const GET: APIRoute = ({ props }) => {
  const t = props.config as ReturnType<typeof loadAllTrackers>[number];
  const svg = renderStaticMap({ center: t.map!.center, bounds: t.map!.bounds, country: t.country, color: t.color }, loadCountries());
  return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml; charset=utf-8' } });
};
