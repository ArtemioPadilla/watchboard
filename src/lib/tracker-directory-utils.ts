/**
 * What the homepage map knows of each topic, and how it filters them.
 * Extracted for testability and reuse.
 */
import { t, tf, type Locale } from '../i18n/translations';
import { yearLabel } from './chapters';
import { rank, score, type Doc } from './match';

// ── Types ──

/**
 * Shell payload — the minimum every tracker card needs in the initial HTML
 * so the collapsed sidebar row, hero card, broadcast lower-third (compact),
 * mobile carousel chrome (icon row + first slide chrome) and relevance
 * sorting all render correctly without a network round-trip.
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
   * Spanish translation of the hero headline. Kept in the shell (not the
   * lazy-fetched detail) so collapsed cards on /es/ render correctly on
   * first paint without flashing the English string for ~50ms while the
   * detail fetch resolves. Long-form fields (descriptionEs, topKpisEs) are
   * still in detail since they only appear in expanded states.
   */
  headlineEs?: string;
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

/**
 * Detail payload — text-heavy fields and translations served from
 * /api/cards/{slug}.json. Fetched on demand by:
 *   - SidebarPanel: when a row is first expanded
 *   - BroadcastOverlay: when the lower-third is paused/expanded
 *   - MobileStoryCarousel: when a story becomes active (incl. neighbor
 *     prefetch so swipe is instant)
 */
export interface TrackerCardDetail {
  slug: string;
  digestSummary?: string;
  digestSectionsUpdated?: string[];
  eventImages?: Array<{ url: string; source: string; tier: number; eventTitle?: string; eventDetail?: string }>;
  descriptionEs?: string;
  topKpisEs?: Array<{ value: string; label: string }>;
}

/**
 * Backwards-compat type used by all components touched in this perf split.
 * TrackerCardData = shell + (optional) detail fields. Components should treat
 * detail fields as possibly-undefined and gracefully degrade until the lazy
 * fetch resolves.
 */
export type TrackerCardData = TrackerCardShell & Partial<Omit<TrackerCardDetail, 'slug'>>;

export interface Freshness {
  label: string;
  className: string;
  ageText: string;
}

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

// ── Freshness ──

export function computeFreshness(lastUpdated: string, locale: Locale): Freshness {
  const updated = new Date(lastUpdated);
  const now = new Date();
  const ageHrs = Math.floor((now.getTime() - updated.getTime()) / 3600000);

  const ageText =
    ageHrs < 1 ? t('time.agoJustNow', locale) :
    ageHrs < 24 ? tf('time.agoHours', locale, { n: ageHrs }) :
    tf('time.agoDays', locale, { n: Math.floor(ageHrs / 24) });

  if (ageHrs < 24) return { label: t('cc.stateFresh', locale), className: 'fresh', ageText };
  if (ageHrs < 48) return { label: t('cc.stateRecent', locale), className: 'recent', ageText };
  return { label: t('cc.stateOld', locale), className: 'stale', ageText };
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
