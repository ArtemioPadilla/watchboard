/**
 * The dashboard payload served as `/api/data/{slug}.json` (English) and
 * `/api/data/{locale}/{slug}.json` (translated trackers only). The tracker
 * page inlines none of this: its islands (map, timeline) fetch it on
 * mount through `tracker-data-client.ts`, which is what keeps the page
 * HTML small (review 2026-12, F-01).
 *
 * Only what a map, the chapters or the globe draws, and once: until 24 Dec
 * 2026 every event came twice (`events` beside `timeline`) with the tables the
 * page already has in its HTML, 480 KB compressed for sudan-conflict.
 */
import type { TrackerData } from './data';
import type { Locale } from '../i18n/translations';
import { flattenTimelineEvents, type FlatEvent } from './timeline-utils';
import type { EnglishFallback } from './fallback-lang';
import type { EventPlaceRecord } from './event-places-view';
import { apiDisclaimer, type ApiDisclaimer } from './ai-disclosure';
import type { MapAlsoIn } from './also-in';
import { withEnglish, type InEnglish } from './map-english';

export interface TrackerDataPayload {
  mapPoints: InEnglish<TrackerData['mapPoints'][number]>[];
  mapLines: InEnglish<TrackerData['mapLines'][number]>[];
  timeline: TrackerData['timeline'];
  kpis: TrackerData['kpis'];
  meta: TrackerData['meta'];
  /** What these texts are and their terms, as in every file of /api/v1. */
  disclaimer?: ApiDisclaimer;
  /**
   * Recent events placed on the map from their titles (event-places.ts):
   * live trackers only, from the English data in every locale.
   */
  eventPlaces?: EventPlaceRecord[];
  /**
   * Map items (points, lines, placed events) whose event shares a happening
   * with other trackers: id → the first entries and how many there are
   * (also-in-build.ts). The selection card says "Also in…".
   */
  alsoIn?: Record<string, MapAlsoIn>;
  /**
   * Localized payloads only: the events and era labels served from the English
   * files, so the timeline marks them `lang="en"` (fallback-lang.ts).
   */
  englishFallback?: PayloadEnglishFallback;
}

/** The payload as the islands read it: the events of the chapters in one list, made in the browser (tracker-data-client.ts). */
export type TrackerDataView = TrackerDataPayload & { events: FlatEvent[] };

export const withEvents = (p: TrackerDataPayload): TrackerDataView => ({ ...p, events: flattenTimelineEvents(p.timeline) });

/** An event of the Spanish payload whose page exists in Spanish too (plan 3.2). */
export interface PageMark { esPage?: true }

/**
 * The payload's form of `EnglishFallback`: `allEvents` instead of listing
 * every id when no event is translated (the common case while only meta and
 * KPIs are; 3,400 ids on /api/data/es/iran-conflict.json otherwise).
 */
export interface PayloadEnglishFallback extends Pick<EnglishFallback, 'eventIds' | 'eras'> {
  allEvents: boolean;
}

/**
 * @param opts.englishFallback include `data.englishFallback` (the localized
 *   endpoint does; the English payload has nothing to mark).
 * @param opts.eventPlaces the tracker's placed events (eventPlacesFor()).
 * @param opts.alsoIn the map items' "Also in" lists (alsoInForMap()).
 * @param opts.spanishPages ids of the events whose page exists in Spanish: the
 *   Spanish endpoint marks them (`esPage`), so the islands link that page.
 */
export function buildTrackerDataPayload(
  data: TrackerData,
  opts: { englishFallback?: boolean; eventPlaces?: EventPlaceRecord[]; alsoIn?: TrackerDataPayload['alsoIn']; spanishPages?: ReadonlySet<string> } = {},
): TrackerDataPayload {
  const { spanishPages } = opts;
  const timeline = spanishPages?.size
    ? data.timeline.map((era) => ({ ...era, events: era.events.map((ev) => (spanishPages.has(ev.id) ? { ...ev, esPage: true as const } : ev)) }))
    : data.timeline;
  const payload: TrackerDataPayload = {
    disclaimer: apiDisclaimer(),
    mapPoints: data.mapPoints,
    mapLines: data.mapLines,
    timeline,
    kpis: data.kpis,
    meta: data.meta,
  };
  if (opts.eventPlaces?.length) payload.eventPlaces = opts.eventPlaces;
  if (opts.alsoIn && Object.keys(opts.alsoIn).length) payload.alsoIn = opts.alsoIn;
  if (opts.englishFallback && data.englishFallback?.mapText) {
    const { labels, notes, lines } = data.englishFallback.mapText;
    const [names, texts, vectors] = [new Set(labels), new Set(notes), new Set(lines)];
    payload.mapPoints = data.mapPoints.map((p) => withEnglish(p, names.has(p.id), texts.has(p.id)));
    payload.mapLines = data.mapLines.map((l) => withEnglish(l, vectors.has(l.id), vectors.has(l.id)));
  }
  if (opts.englishFallback && data.englishFallback) {
    const english = new Set(data.englishFallback.eventIds);
    const allEvents = payload.timeline.every((era) => era.events.every((ev) => english.has(ev.id)));
    payload.englishFallback = {
      allEvents,
      eventIds: allEvents ? [] : data.englishFallback.eventIds,
      eras: data.englishFallback.eras,
    };
  }
  return payload;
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
