/**
 * What the homepage map knows of each topic, and how it filters them.
 * Extracted for testability and reuse.
 */
import { t, tf, type Locale } from '../i18n/translations';
import { yearLabel } from './chapters';
import { rank, score, type Doc } from './match';
import type { Translated, TopicFacts } from './topic-facts';

// ── Types ──

/**
 * Shell payload — the minimum every tracker card needs in the initial HTML
 * so the list's row, the tour's card, the phone's stories (icon row and first
 * slide) and relevance sorting all render without a network round-trip.
 *
 * Anything that is text-heavy or only used in expanded/paused states is
 * promoted to TrackerCardDetail and lazy-fetched from
 * /api/cards/{slug}.json.
 */
export interface TrackerCardShell {
  slug: string;
  shortName: string;
  name: string;
  description: string;
  icon?: string;
  color?: string;
  status: string;
  temporal: string;
  domain?: string;
  region?: string;
  country?: string;
  state?: string;
  city?: string;
  neighborhood?: string;
  geoPath?: string[];
  geoSecondary?: string[];
  aggregate?: boolean;
  startDate: string;
  endDate?: string;
  seriesId?: string;
  seriesName?: string;
  seriesOrder?: number;
  isHub?: boolean;
  mapEnabled?: boolean;
  globeEnabled?: boolean;
  mapCenter?: { lon: number; lat: number };
  dayCount: number;
  lastUpdated: string;
  headline?: string;
  topKpis: Array<{ value: string; label: string }>;
  /** Single hero thumbnail for the compact row — full gallery lives in detail. */
  latestEventMedia?: { url: string; source: string; tier: number };
  /**
   * The headline in the page's language, where its translation is served. Kept
   * in the shell (not the lazy-fetched detail) so collapsed cards render
   * correctly on first paint, before the detail arrives.
   */
  ownHeadline?: string;
  isBreaking?: boolean;
  // Scalars used by the relevance sort that runs at first paint. Cheap (3
  // numbers per tracker) so they stay inline rather than blocking sort on a
  // fetch waterfall.
  recentEventCount?: number;
  avgSourceTier?: number;
  sectionsUpdatedCount?: number;
  /** Activity index (E7); the public API carries its factors. */
  activity?: { score: number };
}

/** /api/cards/{slug}.json (topic-card-node.ts): what a chosen topic adds to its shell. */
export interface TrackerCardDetail {
  slug: string;
  /** Tells the same story as the headline: both open the topic's own page. */
  summary?: Translated;
  /** Its latest events with a picture, newest first. */
  stories: { day: string; title: Translated; detail?: Translated; image: { url: string; source: string; tier: number } }[];
  facts: TopicFacts;
}

export type TrackerCardData = TrackerCardShell;

// ── Domain constants ──

export const DOMAIN_COLORS: Record<string, string> = {
  conflict: '#e74c3c',
  security: '#9b59b6',
  governance: '#3498db',
  disaster: '#e67e22',
  'human-rights': '#f39c12',
  science: '#1abc9c',
  space: '#3498db',
  economy: '#c0392b',
  culture: '#e91e63',
  history: '#795548',
};

// ── Filtering ──

/** What the list knows of a topic by itself, with every name it goes by once they are here (`/api/topic-names.json`). */
function searchDoc(t: TrackerCardData, names?: ReadonlyMap<string, Doc>): Doc {
  const more = names?.get(t.slug);
  return {
    names: [t.shortName, t.name, ...(more?.names ?? [])],
    also: more?.also,
    about: [t.domain, t.region, t.country, t.state, t.city, t.neighborhood, ...(t.geoPath ?? []), more ? more.about : t.description].filter(Boolean).join(' '),
  };
}

export function matchesSearch(tracker: TrackerCardData, query: string, names?: ReadonlyMap<string, Doc>): boolean {
  return score(searchDoc(tracker, names), query) > 0;
}

/** The topics of a field that answer to `query`, best first; all of them, as they came, without one. */
export function filterTrackers(
  trackers: TrackerCardData[],
  domain: string | null,
  query: string,
  names?: ReadonlyMap<string, Doc>,
): TrackerCardData[] {
  const result = domain ? trackers.filter(t => t.domain === domain) : trackers;
  return query.trim() ? rank(result, query, (t) => searchDoc(t, names)).map((x) => x.item) : result;
}

// ── Dateline ──

/** Ten years: past it a topic is dated by its years. */
const COUNTED_DAYS = 3650;

export function buildDateline(tracker: TrackerCardData, locale: Locale): string {
  // "Day 78,214" of a country says nothing a year does not say better.
  if (tracker.temporal !== 'historical' && tracker.dayCount <= COUNTED_DAYS) {
    return tf('cc.dayN', locale, { n: tracker.dayCount });
  }
  const startYear = yearLabel(tracker.startDate, locale);
  const endYear = tracker.endDate ? yearLabel(tracker.endDate, locale) : t('cc.present', locale);
  return startYear === endYear ? startYear : `${startYear}–${endYear}`;
}
