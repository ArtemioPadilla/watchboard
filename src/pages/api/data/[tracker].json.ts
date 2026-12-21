/**
 * Static JSON endpoint — generates /api/data/{slug}.json at build time. Used
 * by the per-tracker dashboard islands (timeline, map, mobile shell) which
 * fetch this on mount instead of receiving multi-MB inline props. Localized
 * dashboards of trackers with a current translation read the sibling
 * /api/data/{locale}/{slug}.json instead (./[locale]/[tracker].json.ts).
 *
 * NOT to be confused with /api/cards/{slug}.json (sibling endpoint at
 * src/pages/api/cards/[tracker].json.ts). That one is a much smaller
 * payload tailored to the homepage card surfaces (digestSummary, eventImages
 * gallery, ES translations) and is fetched lazily as cards expand.
 */
import type { APIRoute, GetStaticPaths } from 'astro';
import { loadAllTrackers } from '../../../lib/tracker-registry';
import { loadTrackerData } from '../../../lib/data';
import { buildTrackerDataPayload } from '../../../lib/tracker-data-payload';
import { eventPlacesFor } from '../../../lib/event-places-build';
import { alsoInForMap, mapItemIds } from '../../../lib/also-in-build';

export const getStaticPaths: GetStaticPaths = () => {
  const trackers = loadAllTrackers();
  return trackers
    .filter(t => t.status !== 'draft')
    .map(t => ({
      params: { tracker: t.slug },
      props: { config: t },
    }));
};

export const GET: APIRoute = ({ props }) => {
  const config = props.config;
  const data = loadTrackerData(config.slug, config.eraLabel);
  const eventPlaces = eventPlacesFor(config, data);
  const alsoIn = alsoInForMap(config.slug, mapItemIds(data, eventPlaces));
  const payload = buildTrackerDataPayload(data, { eventPlaces, alsoIn });

  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
  });
};
