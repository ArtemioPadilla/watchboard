/** /maps/world.svg — the picture of the map on the home page: every open topic a dot, the ones with news of two days lit. */
import type { APIRoute } from 'astro';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadAllTrackers } from '../../lib/tracker-registry';
import { homepagePayload } from '../../lib/homepage-trackers';
import { renderWorldMap, type CountryCollection } from '../../lib/tracker-static-map';

export const GET: APIRoute = () => {
  const countries = JSON.parse(readFileSync(join(process.cwd(), 'public', 'geo', 'countries-110m.json'), 'utf8')) as CountryCollection;
  const since = Date.now() - 2 * 86_400_000;
  const dots = homepagePayload(loadAllTrackers(), 'en').trackers
    .filter((x) => x.mapCenter)
    .map((x) => ({ lat: x.mapCenter!.lat, lon: x.mapCenter!.lon, fresh: Date.parse(x.lastUpdated) >= since }));
  return new Response(renderWorldMap(dots, countries), { headers: { 'Content-Type': 'image/svg+xml; charset=utf-8' } });
};
