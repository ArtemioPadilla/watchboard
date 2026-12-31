/**
 * Centralized data loader — reads tracker data files, merges partitioned events,
 * validates everything through Zod schemas, and returns typed data object.
 * Supports locale parameter for i18n: each data-{locale}/ file is used only
 * while it is a translation of the current English file (see locale-data.ts);
 * otherwise that file comes from data/, with each event the translation memory
 * holds whole still translated. On a non-English locale, what came
 * from data/ (meta, KPIs, events, era labels) is listed in `englishFallback`
 * so the page can mark it `lang="en"` (fallback-lang.ts).
 */
import { readerDigests } from './digest-text';
import { withCheckedDay } from './figure-date';
import { atTableTier, effectiveTier } from './event-verification';
import { kpisInOrder } from './figures';
import { topicOpen } from './page-frame';
import { publishedEcon, publishedPolitical } from './evidence';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
import { recordedTranslationHash, servedLocaleData, unwrapModule } from './locale-data';
import { mergeFallbacks, type EnglishFallback, type FileSection } from './fallback-lang';
import { deriveKpis, deriveMeta, inheritDayCounters } from './day-count';
import { inOrder } from './chapters';
import { partitionYear } from './timeline-utils';
import { cachedMemory, eventFromMemory, lookup, type EventText } from './translation-memory';
import { withOwnNumbers } from './own-numbers';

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

// Per tracker, the sha256 of each English file every locale translated (written
// by scripts/lib/translation-run.ts after validation).
const translationHashModules = import.meta.glob<{ default: unknown }>(
  '../../trackers/*/translation-hashes.json',
  { eager: true },
);

// ── Locale freshness gate ──
// A stale translation used to replace fresh English data unconditionally, so
// es/pt pages (and the homepage's Spanish headline) froze in April 2026 while
// the English moved on. Then the gate was per tracker, keyed on meta, and the
// English meta moves daily: es and pt served English everywhere. Now each file
// is judged on its own — served while the English text it was translated from
// is the English text on disk, with today's values spliced in; the rule lives
// in locale-data.ts.
const englishHashCache = new Map<string, string>();

/**
 * sha256 of the English file's bytes, what a version-2 translation-hashes.json records.
 * Read from disk because the glob yields parsed JSON. Only called for a file
 * the glob loaded, so a miss means the build runs from somewhere other than
 * the repository root, and every translation would silently fall back to
 * English: that throws instead.
 */
function englishSourceHash(slug: string, rel: string): string {
  const key = `${slug}/${rel}`;
  const cached = englishHashCache.get(key);
  if (cached !== undefined) return cached;
  const abs = resolve(process.cwd(), 'trackers', slug, 'data', rel);
  if (!existsSync(abs)) {
    throw new Error(
      `trackers/${slug}/data/${rel} is loaded but not found at ${abs}; ` +
      'the locale gate hashes English files relative to process.cwd(), which must be the repository root',
    );
  }
  const hash = createHash('sha256').update(readFileSync(abs)).digest('hex');
  englishHashCache.set(key, hash);
  return hash;
}

const servedCache = new Map<string, { data: unknown }>();

/**
 * What replaces the English `rel` (relative to data/) on a locale page — the
 * English file with the translation's strings spliced in (version-3 hashes)
 * or the translated file itself (version 2) — else undefined. Cached:
 * dashboards, cards, the API and aggregates all load the same tracker × locale.
 */
function servableLocaleFile(slug: string, locale: Locale, rel: string, enData: unknown): unknown {
  const localeMod = rel.startsWith('events/')
    ? localeEventModules[`../../trackers/${slug}/data-${locale}/${rel}`]
    : localeDataModules[`../../trackers/${slug}/data-${locale}/${rel}`];
  if (!localeMod) return undefined;
  const cacheKey = `${slug}:${locale}:${rel}`;
  let served = servedCache.get(cacheKey);
  if (served === undefined) {
    const hashes = unwrapModule(translationHashModules[`../../trackers/${slug}/translation-hashes.json`]);
    const recorded = recordedTranslationHash(hashes, locale, rel);
    served = {
      data: recorded === null || enData === undefined || enData === null
        ? undefined
        : withOwnNumbers(servedLocaleData({ rel, recorded, englishBytesHash: () => englishSourceHash(slug, rel), enData, localeData: unwrapModule(localeMod) }), locale),
    };
    servedCache.set(cacheKey, served);
  }
  return served.data;
}

// ── Helper: get a data file for a specific tracker, with locale fallback ──
function getTrackerData(slug: string, filename: string, locale?: Locale): unknown {
  return getServedTrackerData(slug, filename, locale).data;
}

/**
 * The file `loadTrackerData` serves, and whether it is the English fallback on
 * a non-English locale (`english`; false on English pages and when the
 * translation is served). Callers record it in `englishFallback`
 * (fallback-lang.ts).
 */
function getServedTrackerData(slug: string, filename: string, locale?: Locale): { data: unknown; english: boolean } {
  const key = `../../trackers/${slug}/data/${filename}`;
  const mod = dataModules[key];
  const enData = mod ? unwrapModule(mod) : undefined;

  // Locale-specific file only while it translates the current English file
  if (locale && locale !== 'en') {
    const localeData = servableLocaleFile(slug, locale, filename, enData);
    if (localeData !== undefined) return { data: localeData, english: false };
    return { data: enData, english: enData !== undefined };
  }
  // English page
  return { data: enData, english: false };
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
  for (const filename of PAYLOAD_FILES) {
    const enMod = dataModules[`../../trackers/${slug}/data/${filename}`];
    if (servableLocaleFile(slug, locale, filename, enMod ? unwrapModule(enMod) : undefined) !== undefined) {
      return true;
    }
  }
  const enPrefix = `../../trackers/${slug}/data/events/`;
  const memory = cachedMemory(locale);
  const inMemory = (events: EventText[]) => events.some((ev) => eventFromMemory(memory, ev) !== null);
  // The map's places and the chapters' names are translated one by one from the memory (loadTrackerData, loadTimeline).
  const read = <T>(file: string) => (unwrapModule(dataModules[`../../trackers/${slug}/data/${file}`]) ?? []) as T[];
  const alone = [
    loadAllTrackers().find((t) => t.slug === slug)?.eraLabel || 'Events',
    ...read<{ era: string }>('timeline.json').map((e) => e.era),
    ...read<{ label?: string; sub?: string }>('map-points.json').flatMap((p) => [p.label, p.sub]),
    // The opening's texts too (loadTrackerData): a new topic's usual note on its sources was translated already.
    ...Object.values((({ heroHeadline, heroSubtitle, footerNote }) => ({ heroHeadline, heroSubtitle, footerNote }))((unwrapModule(dataModules[`../../trackers/${slug}/data/meta.json`]) ?? {}) as Record<string, string | undefined>)),
  ];
  if (alone.some((t) => t && lookup(memory, t))) return true;
  return Object.keys(eventModules).some(p =>
    p.startsWith(enPrefix) &&
    (servableLocaleFile(slug, locale, `events/${p.slice(enPrefix.length)}`, unwrapModule(eventModules[p])) !== undefined ||
      inMemory(unwrapModule(eventModules[p]) as EventText[])),
  ) || ((unwrapModule(dataModules[`../../trackers/${slug}/data/timeline.json`]) ?? []) as { events: EventText[] }[]).some((era) => inMemory(era.events));
}

// ── Timeline assembly ──
function loadTimeline(slug: string, eraLabel?: string, locale?: Locale): {
  eras: z.infer<typeof TimelineEraSchema>[];
  englishEventIds: string[];
  englishEras: string[];
} {
  const englishEventIds: string[] = [];
  const englishEras: string[] = [];
  const timelineServed = getServedTrackerData(slug, 'timeline.json', locale);
  const eras = z.array(TimelineEraSchema).parse(timelineServed.data ?? []);
  for (const era of eras) era.events = inOrder(era.events);
  // Served from the English file: each event whose text the translation memory
  // holds whole is still served translated (translation-memory.ts).
  const memory = locale && locale !== 'en' ? cachedMemory(locale) : undefined;
  const translated = (events: z.infer<typeof TimelineEventSchema>[]) => events.map((ev) => {
    const own = memory && eventFromMemory(memory, ev);
    if (!own) englishEventIds.push(ev.id);
    return own ?? ev;
  });
  if (timelineServed.english) {
    for (const era of eras) {
      const own = memory && lookup(memory, era.era);
      if (own === undefined) englishEras.push(era.era);
      else era.era = own;
      era.events = translated(era.events);
    }
  }

  // Collect partitioned daily events for this tracker. Each English partition
  // is replaced by its translation only while that translates the partition as
  // it is now; a locale partition with no English counterpart is never served.
  const enPrefix = `../../trackers/${slug}/data/events/`;
  const enPaths = Object.keys(eventModules).filter(p => p.startsWith(enPrefix));
  const useLocale = !!locale && locale !== 'en';

  const dateModuleMap = new Map<string, { path: string; mod: any; english: boolean }>();
  for (const path of enPaths) {
    const dateMatch = path.match(/(\d{4}-\d{2}-\d{2})\.json$/);
    if (!dateMatch) continue;
    const enMod = eventModules[path];
    const localeData = useLocale
      ? servableLocaleFile(slug, locale!, `events/${path.slice(enPrefix.length)}`, unwrapModule(enMod))
      : undefined;
    dateModuleMap.set(
      dateMatch[1],
      localeData !== undefined
        ? { path, mod: { default: localeData }, english: false }
        : { path, mod: enMod, english: useLocale },
    );
  }

  const dailyEvents = [...dateModuleMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([, { path, mod, english }]) => {
      const raw = 'default' in mod ? mod.default : mod;
      const parsed = z.array(TimelineEventSchema).parse(raw);
      const events = english ? translated(parsed) : parsed;

      const day = path.match(/(\d{4}-\d{2}-\d{2})\.json$/)?.[1];
      if (day) for (const ev of events) ev.year = partitionYear(ev.year, day);
      return events;
    });

  if (dailyEvents.length > 0) {
    // The partition era's label is tracker.json text, which is English.
    const own = memory && lookup(memory, eraLabel || 'Events');
    const label = own ?? (eraLabel || 'Events');
    eras.push({ era: label, events: dailyEvents, daily: true });
    if (useLocale && own === undefined) englishEras.push(label);
  }

  for (const era of eras) for (const ev of era.events) atTableTier(ev.sources);
  return { eras, englishEventIds, englishEras };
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
  /**
   * On a non-English locale, what was served from the English files (marked
   * `lang="en"` on the page, fallback-lang.ts); absent on English loads.
   */
  englishFallback?: EnglishFallback;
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
  // maps' /api/data, OG images, RSS): the stored dayCount, dateline
  // and day-counter KPIs are only a fallback (day-count.ts). Children of an
  // aggregate are derived in their own call, with their own startDate.
  const allTrackers = loadAllTrackers();
  const ownConfig = allTrackers.find(t => t.slug === slug);
  const buildNow = new Date();
  const kpisServed = getServedTrackerData(slug, 'kpis.json', locale);
  let storedKpis = z.array(KpiSchema).parse(kpisServed.data ?? []);
  if (locale && locale !== 'en') {
    const enKpis = z.array(KpiSchema).safeParse(getTrackerData(slug, 'kpis.json') ?? []);
    if (enKpis.success) storedKpis = inheritDayCounters(storedKpis, enKpis.data);
  }
  const today = buildNow.toISOString().slice(0, 10);
  // The ones to show first in front: embeds, cards, the globe and the images take the first few.
  const kpis = withCheckedDay(ownConfig ? kpisInOrder(deriveKpis(storedKpis, ownConfig, buildNow), buildNow, topicOpen(ownConfig, today)) : storedKpis, today);
  const { eras: timeline, englishEventIds, englishEras } = loadTimeline(slug, eraLabel, locale);
  const pointsServed = getServedTrackerData(slug, 'map-points.json', locale);
  const mapPoints = z.array(MapPointSchema).parse(pointsServed.data ?? []);
  // A new point a night turns the whole file back to English: point by point, what the memory holds.
  const mapText = { labels: [] as string[], notes: [] as string[], lines: [] as string[] };
  if (pointsServed.english && locale) {
    const memory = cachedMemory(locale);
    for (const p of mapPoints) {
      const [label, sub] = [lookup(memory, p.label), p.sub ? lookup(memory, p.sub) : ''];
      if (label === undefined) mapText.labels.push(p.id);
      if (sub === undefined) mapText.notes.push(p.id);
      p.label = label ?? p.label;
      if (p.sub) p.sub = sub ?? p.sub;
    }
  }
  const linesServed = getServedTrackerData(slug, 'map-lines.json', locale);
  const mapLines = z.array(MapLineSchema).parse(linesServed.data ?? []);
  if (linesServed.english) mapText.lines.push(...mapLines.map((l) => l.id));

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

  // Whole-file sections: which ones a localized load served in English.
  const sectionFallback: Partial<Record<FileSection, boolean>> = {};
  const servedSection = (section: FileSection, filename: string): unknown => {
    const served = getServedTrackerData(slug, filename, locale);
    if (served.english) sectionFallback[section] = true;
    return served.data;
  };
  const strikeTargets = z.array(StrikeItemSchema).parse(servedSection('strikeTargets', 'strike-targets.json') ?? []);
  const retaliationData = z.array(StrikeItemSchema).parse(servedSection('retaliation', 'retaliation.json') ?? []);
  const assetsData = z.array(AssetSchema).parse(servedSection('assets', 'assets.json') ?? []);
  const casualties = withCheckedDay(z.array(CasualtyRowSchema).parse(servedSection('casualties', 'casualties.json') ?? []), today);
  // A row's tier is its page's: three rows read "tier 1 official" over a newspaper, an encyclopedia and a private library.
  for (const c of casualties) if (c.sourceUrl && typeof c.tier === 'number' && c.tier < 3) c.tier = effectiveTier({ name: c.source, url: c.sourceUrl, tier: c.tier }) as typeof c.tier;
  const econ = withCheckedDay(publishedEcon(z.array(EconItemSchema).parse(servedSection('econ', 'econ.json') ?? [])), today);
  const claims = z.array(ClaimSchema).parse(servedSection('claims', 'claims.json') ?? []);
  for (const c of claims) if (c.sources) atTableTier(c.sources);
  const political = publishedPolitical(z.array(PolItemSchema).parse(servedSection('political', 'political.json') ?? []));
  const metaServed = getServedTrackerData(slug, 'meta.json', locale);
  const storedMeta = MetaSchema.parse(metaServed.data);
  // One changed sentence turns the whole file back to English: the opening's own texts are looked up one by one.
  const ownText: NonNullable<EnglishFallback['ownText']> = {};
  if (metaServed.english && locale) {
    const memory = cachedMemory(locale);
    for (const [part, field] of [['headline', 'heroHeadline'], ['summary', 'heroSubtitle'], ['note', 'footerNote']] as const) {
      const own = storedMeta[field] && lookup(memory, storedMeta[field]);
      if (own) { storedMeta[field] = own; ownText[part] = true; }
    }
  }
  const meta = ownConfig ? deriveMeta(storedMeta, ownConfig, buildNow) : storedMeta;

  const digests = readerDigests(z.array(DigestEntrySchema).parse(getTrackerData(slug, 'digests.json', locale) ?? []));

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
  if (locale && locale !== 'en') {
    baseData.englishFallback = { meta: metaServed.english, kpis: kpisServed.english, eventIds: englishEventIds, eras: englishEras, mapText };
    if (Object.keys(sectionFallback).length > 0) baseData.englishFallback.sections = sectionFallback;
    if (Object.keys(ownText).length > 0) baseData.englishFallback.ownText = ownText;
  }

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
      const merged = aggregateTrackerData(baseData, childrenData);
      if (baseData.englishFallback) {
        // Meta is the parent's; KPIs the parent's when it has any, else the
        // children's (English if any child's are); events and eras of all.
        const parts = [baseData, ...childrenData].map((d) => d.englishFallback).filter((f): f is EnglishFallback => !!f);
        merged.englishFallback = mergeFallbacks(
          [...parts, { meta: false, kpis: false, eventIds: [], eras: ['Aggregated Events'] }],
          {
            meta: baseData.englishFallback.meta,
            ownText: baseData.englishFallback.ownText,
            kpis: baseData.kpis.length > 0 ? baseData.englishFallback.kpis : childrenData.some((c) => c.englishFallback?.kpis),
          },
        );
      }
      return merged;
    }
  }

  return baseData;
}
