export interface TrackerEvent {
  date?: string;
  title: string;
  detail?: string;
}

/** Breaking tracker data used by the video composition */
export interface BreakingTracker {
  slug: string;
  name: string;
  icon: string;
  headline: string;
  /**
   * The tracker's own Spanish headline, from `data-es/meta.json`, for the
   * Spanish narration track. 57 of 133 trackers have one; the rest fall back
   * to `headline` and the narration script says how many did.
   */
  headlineEs?: string;
  /**
   * The event the headline is, when the selection knows it: the progress
   * brief's headline taken from an event, or a hero headline that matches a
   * recent event's title. Captions link to the event page
   * (`/<slug>/events/<eventDate>-<eventId>/`) instead of the tracker page.
   */
  eventId?: string;
  /** YYYY-MM-DD, the event's date (its permalink's prefix). */
  eventDate?: string;
  /**
   * "Follows Dec 12: …": the earlier event the headline's event says it
   * follows (a `causes` / `respondsTo` relation, src/lib/ontology/relations.ts),
   * shown under the headline. Absent when there is none or it would not fit.
   */
  arcContext?: string;
  /** Where the headline came from: the tracker's `meta.heroHeadline`, or one of its events. */
  headlineSource?: 'hero' | 'event';
  kpiLabel: string;
  kpiValue: number;
  kpiPrefix: string;
  kpiSuffix: string;
  sourceTier: 1 | 2 | 3 | 4;
  sourceLabel: string;
  mapCenter: [number, number]; // [lat, lng]
  thumbnailUrls: string[];
  thumbnailBase64?: string;
  thumbnailAspectRatio?: number;  // width/height — used to size card without black bars
  mapEnabled?: boolean;
  events?: TrackerEvent[];
  seriesLabel?: string;
}

export interface BreakingData {
  date: string;
  trackers: BreakingTracker[];
  totalTrackers?: number;
  /**
   * Set when there was too little new to brief (see MIN_ITEMS in
   * fetch-breaking.ts): `trackers` is empty and render.ts exits with
   * SKIP_EXIT_CODE instead of rendering — never with sample data.
   */
  skipped?: string;
  title?: string;
  subtitle?: string;
}

/** Minimal GeoJSON types for globe rendering */
export interface GeoCoord {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: number[][][][] | number[][][];
}

export interface GeoFeature {
  type: 'Feature';
  properties: { NAME?: string; ISO_A2?: string };
  geometry: GeoCoord;
}

export const ACCENT_COLORS = {
  red: '#e74c3c',
  amber: '#f39c12',
  blue: '#3498db',
  green: '#2ecc71',
} as const;

export const SLIDE_ACCENTS = [
  ACCENT_COLORS.red,
  ACCENT_COLORS.blue,
  ACCENT_COLORS.amber,
] as const;

export const SAMPLE_DATA: BreakingData = {
  date: new Date().toISOString().split('T')[0],
  trackers: [
    {
      slug: 'iran-conflict',
      name: 'Iran Conflict',
      icon: '\u2694\uFE0F',
      headline:
        'US begins Hormuz mine-clearing operations as Iran claims upper hand in ceasefire talks',
      kpiLabel: 'DAY',
      kpiValue: 43,
      kpiPrefix: '',
      kpiSuffix: '',
      sourceTier: 1,
      sourceLabel: 'CENTCOM / Reuters',
      mapCenter: [29, 49],
      thumbnailUrls: [],
    },
    {
      slug: 'ukraine-war',
      name: 'Ukraine War',
      icon: '\uD83C\uDDFA\uD83C\uDDE6',
      headline:
        'Major Russian offensive in Zaporizhzhia sector; Ukraine strikes Crimean bridge logistics hub',
      kpiLabel: 'DAY',
      kpiValue: 778,
      kpiPrefix: '',
      kpiSuffix: '',
      sourceTier: 2,
      sourceLabel: 'ISW / Reuters',
      mapCenter: [48.5, 35.0],
      thumbnailUrls: [],
    },
    {
      slug: 'gaza-war',
      name: 'Gaza War',
      icon: '\uD83D\uDEA8',
      headline:
        'IDF expands Rafah operations; humanitarian corridor negotiations stall at UN Security Council',
      kpiLabel: 'DAY',
      kpiValue: 554,
      kpiPrefix: '',
      kpiSuffix: '',
      sourceTier: 1,
      sourceLabel: 'IDF / Al Jazeera',
      mapCenter: [31.4, 34.4],
      thumbnailUrls: [],
    },
  ],
};
