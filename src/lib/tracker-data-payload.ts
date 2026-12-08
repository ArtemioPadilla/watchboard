/**
 * The dashboard payload served as `/api/data/{slug}.json` (English) and
 * `/api/data/{locale}/{slug}.json` (translated trackers only). The tracker
 * page inlines none of this: its islands (map, mobile shell, timeline) fetch
 * it on mount through `tracker-data-client.ts`, which is what keeps the page
 * HTML small (review 2026-12, F-01).
 */
import type { TrackerData } from './data';
import type { Locale } from '../i18n/translations';
import { flattenTimelineEvents, type FlatEvent } from './timeline-utils';

export interface TrackerDataPayload {
  mapPoints: TrackerData['mapPoints'];
  mapLines: TrackerData['mapLines'];
  events: FlatEvent[];
  timeline: TrackerData['timeline'];
  kpis: TrackerData['kpis'];
  meta: TrackerData['meta'];
  strikeTargets: TrackerData['strikeTargets'];
  retaliationData: TrackerData['retaliationData'];
  assetsData: TrackerData['assetsData'];
  casualties: TrackerData['casualties'];
  econ: TrackerData['econ'];
  claims: TrackerData['claims'];
  political: TrackerData['political'];
}

export function buildTrackerDataPayload(data: TrackerData): TrackerDataPayload {
  return {
    mapPoints: data.mapPoints,
    mapLines: data.mapLines,
    events: flattenTimelineEvents(data.timeline),
    timeline: data.timeline,
    kpis: data.kpis,
    meta: data.meta,
    strikeTargets: data.strikeTargets,
    retaliationData: data.retaliationData,
    assetsData: data.assetsData,
    casualties: data.casualties,
    econ: data.econ,
    claims: data.claims,
    political: data.political,
  };
}

/**
 * URL of the payload a dashboard in `locale` should fetch. Only trackers with
 * a current translation get a localized endpoint (`localized`, from
 * `servesLocaleData`); every other locale reads the English file, which is
 * what `loadTrackerData` would have served it anyway.
 */
export function trackerDataUrl(basePath: string, slug: string, locale: Locale, localized: boolean): string {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return locale !== 'en' && localized
    ? `${base}api/data/${locale}/${slug}.json`
    : `${base}api/data/${slug}.json`;
}
