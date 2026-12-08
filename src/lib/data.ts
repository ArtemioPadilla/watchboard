/**
 * Centralized data loader — reads tracker data files, merges partitioned events,
 * validates everything through Zod schemas, and returns typed data object.
 * Supports locale parameter for i18n: data-{locale}/ is used only while it is a
 * translation of the current English data (see locale-data.ts); otherwise data/.
 */
import { z } from 'zod';
import {
  KpiSchema,
  TimelineEraSchema,
  TimelineEventSchema,
  MapPointSchema,
  MapLineSchema,
  StrikeItemSchema,
  AssetSchema,
  CasualtyRowSchema,
  EconItemSchema,
  ClaimSchema,
  PolItemSchema,
  MetaSchema,
  DigestEntrySchema,
  MissionTrajectorySchema,
  isFutureDate,
} from './schemas';
import type { Locale } from '../i18n/translations';
import { aggregateTrackerData } from './geo-utils';
import { loadAllTrackers } from './tracker-registry';
import { isLocaleFileUsable, isTranslationCurrent, unwrapModule } from './locale-data';
import { deriveKpis, deriveMeta, inheritDayCounters } from './day-count';

// ── Eagerly load all tracker data at build time ──
const dataModules = import.meta.glob<{ default: unknown }>(
  '../../trackers/*/data/*.json',
  { eager: true },
);

const eventModules = import.meta.glob<{ default: unknown }>(
  '../../trackers/*/data/events/*.json',
  { eager: true },
);

// ── Locale-specific data (es/fr/pt translations) ──
// One locale-agnostic glob covers data-es/, data-fr/, data-pt/ — lookups are
// keyed by `data-${locale}/` so each locale resolves its own files.
const localeDataModules = import.meta.glob<{ default: unknown }>(
  '../../trackers/*/data-*/*.json',
  { eager: true },
);

const localeEventModules = import.meta.glob<{ default: unknown }>(
  '../../trackers/*/data-*/events/*.json',
  { eager: true },
);

// ── Locale freshness gate ──
// A stale translation used to replace fresh English data unconditionally, so
// es/pt pages (and the homepage's Spanish headline) froze in April 2026 while
// the English moved on. Translations are now served only while they translate
// the English that is live; the rule lives in locale-data.ts.
const localeCurrentCache = new Map<string, boolean>();

function isLocaleCurrent(slug: string, locale: Locale): boolean {
  const cacheKey = `${slug}:${locale}`;
  const cached = localeCurrentCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const enMeta = unwrapModule(dataModules[`../../trackers/${slug}/data/meta.json`]);
  const localeMeta = unwrapModule(localeDataModules[`../../trackers/${slug}/data-${locale}/meta.json`]);
  const current = isTranslationCurrent(enMeta, localeMeta);
  localeCurrentCache.set(cacheKey, current);
  return current;
}

// ── Helper: get a data file for a specific tracker, with locale fallback ──
function getTrackerData(slug: string, filename: string, locale?: Locale): unknown {
  const key = `../../trackers/${slug}/data/${filename}`;
  const mod = dataModules[key];
  const enData = mod ? unwrapModule(mod) : undefined;

  // Locale-specific file only while it translates the current English
  if (locale && locale !== 'en' && isLocaleCurrent(slug, locale)) {
    const localeMod = localeDataModules[`../../trackers/${slug}/data-${locale}/${filename}`];
    if (localeMod) {
      const localeData = unwrapModule(localeMod);
      if (isLocaleFileUsable(filename, enData, localeData)) return localeData;
    }
  }
  // Fall back to English
  return enData;
}

/** Data files that `/api/data/{slug}.json` serves (see tracker-data-payload.ts). */
const PAYLOAD_FILES = [
  'timeline.json', 'kpis.json', 'meta.json', 'map-points.json', 'map-lines.json',
  'strike-targets.json', 'retaliation.json', 'assets.json', 'casualties.json',
  'econ.json', 'claims.json', 'political.json',
] as const;

/**
 * Would `loadTrackerData(slug, era, locale)` serve any translated file that
 * the dashboard payload carries? When it would not, the localized payload is
 * the English one, and the localized dashboard fetches `/api/data/{slug}.json`
 * instead of a byte-identical copy. Aggregate trackers merge their children's
 * data in the same locale, so they always get their own localized payload.
 */
export function servesLocaleData(slug: string, locale: Locale): boolean {
  if (locale === 'en') return false;
  if (loadAllTrackers().find(t => t.slug === slug)?.aggregate) return true;
  if (!isLocaleCurrent(slug, locale)) return false;
  for (const filename of PAYLOAD_FILES) {
    const localeMod = localeDataModules[`../../trackers/${slug}/data-${locale}/${filename}`];
    if (!localeMod) continue;
    const enMod = dataModules[`../../trackers/${slug}/data/${filename}`];
    if (isLocaleFileUsable(filename, enMod ? unwrapModule(enMod) : undefined, unwrapModule(localeMod))) {
      return true;
    }
  }
  const eventPrefix = `../../trackers/${slug}/data-${locale}/events/`;
  return Object.keys(localeEventModules).some(p => p.startsWith(eventPrefix));
}

// ── Timeline assembly ──
const MONTH_NAMES: Record<string, string> = {
  '01': 'Jan', '02': 'Feb', '03': 'Mar', '04': 'Apr', '05': 'May', '06': 'Jun',
  '07': 'Jul', '08': 'Aug', '09': 'Sep', '10': 'Oct', '11': 'Nov', '12': 'Dec',
};

function loadTimeline(slug: string, eraLabel?: string, locale?: Locale) {
  const timelineRaw = getTrackerData(slug, 'timeline.json', locale);
  const eras = z.array(TimelineEraSchema).parse(timelineRaw ?? []);

  // Collect partitioned daily events for this tracker
  // Use locale-specific events if available and current, otherwise English
  const useLocaleEvents = !!locale && locale !== 'en' && isLocaleCurrent(slug, locale);
  const prefix = `../../trackers/${slug}/data-${locale}/events/`;

  // Also check English events as fallback
  const enPrefix = `../../trackers/${slug}/data/events/`;

  // Collect event file paths (prefer locale, fall back to English)
  const enPaths = Object.keys(eventModules).filter(p => p.startsWith(enPrefix));
  const localePaths = useLocaleEvents
    ? Object.keys(localeEventModules).filter(p => p.startsWith(prefix))
    : [];

  // Build a map of date → module (locale overrides English)
  const dateModuleMap = new Map<string, { path: string; mod: any }>();
  for (const path of enPaths) {
    const dateMatch = path.match(/(\d{4}-\d{2}-\d{2})\.json$/);
    if (dateMatch) {
      dateModuleMap.set(dateMatch[1], { path, mod: eventModules[path] });
    }
  }
  for (const path of localePaths) {
    const dateMatch = path.match(/(\d{4}-\d{2}-\d{2})\.json$/);
    if (dateMatch) {
      dateModuleMap.set(dateMatch[1], { path, mod: localeEventModules[path] });
    }
  }

  const dailyEvents = [...dateModuleMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([, { path, mod }]) => {
      const raw = 'default' in mod ? mod.default : mod;
      const events = z.array(TimelineEventSchema).parse(raw);

      const match = path.match(/(\d{4})-(\d{2})-(\d{2})\.json$/);
      if (match) {
        const fileYear = match[1];
        const monLabel = MONTH_NAMES[match[2]];
        const day = String(Number(match[3]));
        if (monLabel) {
          for (const ev of events) {
            if (/^\d{4}$/.test(ev.year)) {
              ev.year = `${monLabel} ${day}, ${fileYear}`;
            } else if (/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}$/i.test(ev.year)) {
              ev.year = `${ev.year}, ${fileYear}`;
            }
          }
        }
      }
      return events;
    });

  if (dailyEvents.length > 0) {
    eras.push({ era: eraLabel || 'Events', events: dailyEvents });
  }

  return eras;
}

// ── Main loader ──
export interface TrackerData {
  kpis: z.infer<typeof KpiSchema>[];
  timeline: z.infer<typeof TimelineEraSchema>[];
  mapPoints: z.infer<typeof MapPointSchema>[];
  mapLines: z.infer<typeof MapLineSchema>[];
  strikeTargets: z.infer<typeof StrikeItemSchema>[];
  retaliationData: z.infer<typeof StrikeItemSchema>[];
  assetsData: z.infer<typeof AssetSchema>[];
  casualties: z.infer<typeof CasualtyRowSchema>[];
  econ: z.infer<typeof EconItemSchema>[];
  claims: z.infer<typeof ClaimSchema>[];
  political: z.infer<typeof PolItemSchema>[];
  meta: z.infer<typeof MetaSchema>;
  digests: z.infer<typeof DigestEntrySchema>[];
  missionTrajectory: z.infer<typeof MissionTrajectorySchema> | null;
}

export function loadTrackerData(
  slug: string,
  eraLabel?: string,
  locale?: Locale,
  /** Internal: guards against infinite recursion on (mis)configured nested aggregates. */
  visited: Set<string> = new Set(),
): TrackerData {
  visited.add(slug);
  // Calendar arithmetic is computed here, once, for every surface that reads
  // tracker data (dashboards in every locale, homepage cards, embed, the
  // mobile shell's /api/data, OG images, RSS): the stored dayCount, dateline
  // and day-counter KPIs are only a fallback (day-count.ts). Children of an
  // aggregate are derived in their own call, with their own startDate.
  const allTrackers = loadAllTrackers();
  const ownConfig = allTrackers.find(t => t.slug === slug);
  const buildNow = new Date();
  let storedKpis = z.array(KpiSchema).parse(getTrackerData(slug, 'kpis.json', locale) ?? []);
  if (locale && locale !== 'en') {
    const enKpis = z.array(KpiSchema).safeParse(getTrackerData(slug, 'kpis.json') ?? []);
    if (enKpis.success) storedKpis = inheritDayCounters(storedKpis, enKpis.data);
  }
  const kpis = ownConfig ? deriveKpis(storedKpis, ownConfig, buildNow) : storedKpis;
  const timeline = loadTimeline(slug, eraLabel, locale);
  const mapPoints = z.array(MapPointSchema).parse(getTrackerData(slug, 'map-points.json', locale) ?? []);
  const mapLines = z.array(MapLineSchema).parse(getTrackerData(slug, 'map-lines.json', locale) ?? []);

  // Warn on future-dated map data (soft guard — does not throw)
  for (const point of mapPoints) {
    if (isFutureDate(point.date)) {
      console.warn(`[${slug}] MapPoint "${point.id}" has future date: ${point.date}`);
    }
  }
  for (const line of mapLines) {
    if (isFutureDate(line.date)) {
      console.warn(`[${slug}] MapLine "${line.id}" has future date: ${line.date}`);
    }
  }

  // Cross-field validation: strike/retaliation lines must have weaponType + time
  for (const line of mapLines) {
    if ((line.cat === 'strike' || line.cat === 'retaliation') && (!line.weaponType || !line.time)) {
      throw new Error(
        `MapLine "${line.id}" (cat=${line.cat}) missing required fields: ` +
        `${!line.weaponType ? 'weaponType ' : ''}${!line.time ? 'time' : ''}`.trim(),
      );
    }
  }

  const strikeTargets = z.array(StrikeItemSchema).parse(getTrackerData(slug, 'strike-targets.json', locale) ?? []);
  const retaliationData = z.array(StrikeItemSchema).parse(getTrackerData(slug, 'retaliation.json', locale) ?? []);
  const assetsData = z.array(AssetSchema).parse(getTrackerData(slug, 'assets.json', locale) ?? []);
  const casualties = z.array(CasualtyRowSchema).parse(getTrackerData(slug, 'casualties.json', locale) ?? []);
  const econ = z.array(EconItemSchema).parse(getTrackerData(slug, 'econ.json', locale) ?? []);
  const claims = z.array(ClaimSchema).parse(getTrackerData(slug, 'claims.json', locale) ?? []);
  const political = z.array(PolItemSchema).parse(getTrackerData(slug, 'political.json', locale) ?? []);
  const storedMeta = MetaSchema.parse(getTrackerData(slug, 'meta.json', locale));
  const meta = ownConfig ? deriveMeta(storedMeta, ownConfig, buildNow) : storedMeta;

  const digests = z.array(DigestEntrySchema).parse(getTrackerData(slug, 'digests.json', locale) ?? []);

  // Optional mission trajectory (only for space trackers)
  let missionTrajectory: z.infer<typeof MissionTrajectorySchema> | null = null;
  const trajRaw = getTrackerData(slug, 'mission-trajectory.json', locale) as any;
  if (trajRaw && trajRaw.waypoints) {
    // Normalize: generated file may use "name" instead of "label" for phases
    if (trajRaw.phases) {
      for (const p of trajRaw.phases) {
        if (!p.label && p.name) p.label = p.name;
      }
    }
    try { missionTrajectory = MissionTrajectorySchema.parse(trajRaw); } catch {}
  }

  const baseData: TrackerData = { kpis, timeline, mapPoints, mapLines, strikeTargets, retaliationData, assetsData, casualties, econ, claims, political, meta, digests, missionTrajectory };

  // Check if this is an aggregate tracker — if so, merge child data
  const allConfigs = allTrackers.filter(t => t.status !== 'draft');
  const thisConfig = allConfigs.find(t => t.slug === slug);
  if (thisConfig?.aggregate && thisConfig.geoPath) {
    const childConfigs = allConfigs.filter(t => {
      if (!t.geoPath || t.geoPath.length <= thisConfig.geoPath!.length) return false;
      if (t.slug === slug) return false;
      if (visited.has(t.slug)) return false; // recursion guard
      return thisConfig.geoPath!.every((seg, i) => t.geoPath![i] === seg);
    });

    const childrenData = childConfigs.map(c => {
      try {
        return loadTrackerData(c.slug, c.eraLabel, locale, visited);
      } catch {
        return null;
      }
    }).filter((d): d is TrackerData => d !== null);

    if (childrenData.length > 0) {
      return aggregateTrackerData(baseData, childrenData);
    }
  }

  return baseData;
}
