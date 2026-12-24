/**
 * Build-time entry to event-places.ts: the payload endpoints call
 * `eventPlacesFor()` for each tracker. The shared places (other trackers' map
 * points whose name means one place) are read once per build from the repo
 * files, like the light scan's gazetteer (scripts/lib/gazetteer-node.ts).
 */
import { buildGazetteer, type GazetteerEntry, type GazetteerTrackerInput } from './gazetteer';
import { placeEvents, sharedPlaces, trackerGazetteer, type EventPlace, type PlaceWorld } from './event-places';
import { withReviewed, type KnownPlaces, type KnownSpot } from './known-places';
import { loadAllTrackers } from './tracker-registry';
import { readRepoJson } from './static-page-data';
import { flattenTimelineEvents } from './timeline-utils';
import type { TrackerConfig } from './tracker-config';
import type { TrackerData } from './data';
import { topicOpen } from './page-frame';

let shared: GazetteerEntry[] | null = null;
let world: PlaceWorld | undefined;

function worldForBuild(): PlaceWorld | undefined {
  if (world) return world;
  const known = readRepoJson<KnownPlaces>('src/data/known-places.json');
  const reviewed = readRepoJson<{ places: Record<string, KnownSpot[]> }>('src/data/reviewed-places.json');
  const countries = readRepoJson<PlaceWorld['countries']>('public/geo/countries-110m.json');
  if (known && countries) world = { known: reviewed ? withReviewed(known, reviewed) : known, countries };
  return world;
}

function sharedForBuild(): GazetteerEntry[] {
  if (shared) return shared;
  const inputs: GazetteerTrackerInput[] = loadAllTrackers()
    .filter((t) => t.status !== 'draft')
    .map((t) => {
      const raw = readRepoJson<unknown>(`trackers/${t.slug}/data/map-points.json`);
      const points = Array.isArray(raw)
        ? raw.filter((p): p is { label: string; lat: number; lon: number } => !!p && typeof (p as { label?: unknown }).label === 'string')
          .map((p) => ({ label: p.label, lat: Number(p.lat), lon: Number(p.lon) }))
        : [];
      return { slug: t.slug, country: t.country, city: t.city, state: t.state, map: t.map ? { center: t.map.center } : undefined, points };
    });
  shared = sharedPlaces(buildGazetteer(inputs));
  return shared;
}

/**
 * The placed events of a live tracker (topicOpen, no endDate), from its
 * English data; none for any other. `now` is the build time.
 */
export function eventPlacesFor(
  config: Pick<TrackerConfig, 'slug' | 'status' | 'domain' | 'country' | 'frame' | 'temporal' | 'endDate' | 'city' | 'state' | 'map'>,
  data: Pick<TrackerData, 'mapPoints' | 'mapLines' | 'timeline'>,
  now: Date = new Date(),
): EventPlace[] {
  if (config.endDate || !topicOpen(config, now.toISOString().slice(0, 10))) return [];
  const gazetteer = trackerGazetteer(config, data.mapPoints, sharedForBuild(), worldForBuild());
  return placeEvents({ events: flattenTimelineEvents(data.timeline), points: data.mapPoints, lines: data.mapLines, gazetteer, world: worldForBuild(), now, categories: config.map?.categories });
}
