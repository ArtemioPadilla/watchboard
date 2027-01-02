/**
 * Reading the tracker files for the video formats. Everything here is I/O
 * with one rule: an unreadable file is less material, never a crash — the
 * selection decides what is enough (select.ts).
 *
 * Trackers are read as plain JSON, not through TrackerConfigSchema: the
 * schema is the site's business, and this package must not fail a render on
 * a field the site added yesterday.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { computeActivity, countKpiDeltas } from '../../../src/lib/activity-index.js';
import { thumbnailProblem } from '../../../src/lib/media-utils.js';
import { classifySource } from '../../../src/lib/source-tiers.js';
import { resolveEventDate } from '../../../src/lib/timeline-utils.js';
import { gazetteerFor, type PlaceWorld } from '../../../src/lib/event-places.js';
import type { Gazetteer, GazetteerTrackerInput } from '../../../src/lib/gazetteer.js';
import { withReviewed, type KnownPlaces, type KnownSpot } from '../../../src/lib/known-places.js';

export const ROOT = resolve(import.meta.dirname ?? '.', '../../..');
export const TRACKERS_DIR = join(ROOT, 'trackers');

export interface SourceRef {
  name: string;
  tier: number;
  url?: string;
}

export interface TrackerEvent {
  slug: string;
  id: string;
  title: string;
  detail: string;
  /** YYYY-MM-DD: the event's own date when `year` resolves, else its partition's. */
  date: string;
  /** The date of its permalink; absent when `year` does not resolve (no page). */
  pageDate?: string;
  type?: string;
  status?: string;
  sources: SourceRef[];
  /** og:image of the event's article, if the event carries one usable thumbnail. */
  thumbnail?: string;
  thumbnailSource?: string;
}

export interface TrackerInfo {
  slug: string;
  name: string;
  shortName: string;
  icon: string;
  domain?: string;
  region?: string;
  temporal?: string;
  country?: string;
  /** The topic runs across several countries, `country` being only one of them (tracker.json `geoSecondary`). */
  crossBorder?: boolean;
  center?: { lon: number; lat: number };
  bounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
  mapEnabled: boolean;
  breaking: boolean;
  frozen: boolean;
  lastUpdated?: string;
  activity: number;
  /** `progress` for the topics of the good-news edition. */
  tone?: string;
}

export interface KpiRecord {
  id: string;
  label: string;
  value: string;
  source?: string;
  tier?: number;
  lastUpdated?: string;
}

export interface MapPointRecord {
  id: string;
  lon: number;
  lat: number;
  label: string;
  date?: string;
  cat?: string;
}

const readJson = <T>(p: string): T | null => {
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as T;
  } catch {
    return null;
  }
};

const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.json$/;

/** Event partitions of a tracker, newest first, `max` files at most. */
export function partitionFiles(slug: string, max: number, trackersDir = TRACKERS_DIR): string[] {
  const dir = join(trackersDir, slug, 'data', 'events');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => DAY_FILE.test(f)).sort().reverse().slice(0, max).map((f) => join(dir, f));
}

type RawEvent = {
  id?: unknown;
  title?: unknown;
  detail?: unknown;
  year?: unknown;
  type?: unknown;
  status?: unknown;
  sources?: { name?: unknown; tier?: unknown; url?: unknown }[];
  media?: { type?: unknown; thumbnail?: unknown; url?: unknown; source?: unknown; suspect?: unknown }[];
};

/**
 * The thumbnail an event can show: an image the article published (its
 * og:image), never the page itself (media-utils `thumbnailProblem`), never one
 * the fingerprint check marked suspect. The download (photos.ts) then checks
 * that it really is an image, and big enough.
 */
export function eventThumbnail(e: RawEvent): { url: string; source?: string } | null {
  const pages = (e.sources ?? []).map((s) => (typeof s?.url === 'string' ? s.url : null));
  for (const m of e.media ?? []) {
    const thumb = typeof m.thumbnail === 'string' ? m.thumbnail : null;
    if (!thumb || m.suspect === true || !/^https:\/\//.test(thumb)) continue;
    if (thumbnailProblem(thumb, [typeof m.url === 'string' ? m.url : null, ...pages]) !== undefined) continue;
    return { url: thumb, ...(typeof m.source === 'string' ? { source: m.source } : {}) };
  }
  return null;
}

export function toEvent(slug: string, raw: RawEvent, partitionDate: string): TrackerEvent | null {
  if (typeof raw?.id !== 'string' || typeof raw.title !== 'string' || !raw.title.trim()) return null;
  const own = typeof raw.year === 'string' ? resolveEventDate(raw.year) : null;
  const ownOk = !!own && /^\d{4}-\d{2}-\d{2}$/.test(own);
  const sources: SourceRef[] = [];
  for (const s of raw.sources ?? []) {
    // An outlet the fixed table lists shows the table's tier: BBC filed at 3 read "Institutional" on screen.
    const listed = typeof s?.url === 'string' ? classifySource(s) : null;
    const tier = listed?.kind === 'major-outlet' ? listed.bestTier : Number(s?.tier);
    if (typeof s?.name !== 'string' || !s.name.trim() || !(tier >= 1 && tier <= 4)) continue;
    sources.push({ name: s.name.trim(), tier, ...(typeof s.url === 'string' ? { url: s.url } : {}) });
  }
  const thumb = eventThumbnail(raw);
  return {
    slug,
    id: raw.id,
    title: raw.title.trim(),
    detail: typeof raw.detail === 'string' ? raw.detail.trim() : '',
    date: ownOk ? own! : partitionDate,
    ...(ownOk ? { pageDate: own! } : {}),
    ...(typeof raw.type === 'string' ? { type: raw.type } : {}),
    ...(typeof raw.status === 'string' ? { status: raw.status } : {}),
    sources,
    ...(thumb ? { thumbnail: thumb.url, ...(thumb.source ? { thumbnailSource: thumb.source } : {}) } : {}),
  };
}

/** Events of a tracker's newest `maxFiles` partitions, newest first. */
export function loadEvents(slug: string, maxFiles: number, trackersDir = TRACKERS_DIR): TrackerEvent[] {
  const out: TrackerEvent[] = [];
  for (const file of partitionFiles(slug, maxFiles, trackersDir)) {
    const list = readJson<RawEvent[]>(file);
    if (!Array.isArray(list)) continue;
    const partitionDate = file.slice(-15, -5);
    for (const raw of list) {
      const e = toEvent(slug, raw, partitionDate);
      if (e) out.push(e);
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

export function loadKpis(slug: string, trackersDir = TRACKERS_DIR): KpiRecord[] {
  const raw = readJson<{ id?: unknown; label?: unknown; value?: unknown; source?: unknown; tier?: unknown; lastUpdated?: unknown }[]>(
    join(trackersDir, slug, 'data', 'kpis.json'),
  );
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((k) => {
    if (typeof k?.id !== 'string' || typeof k.label !== 'string' || (typeof k.value !== 'string' && typeof k.value !== 'number')) return [];
    const tier = Number(k.tier);
    return [{
      id: k.id,
      label: k.label,
      value: String(k.value),
      ...(typeof k.source === 'string' ? { source: k.source } : {}),
      ...(tier >= 1 && tier <= 4 ? { tier } : {}),
      ...(typeof k.lastUpdated === 'string' ? { lastUpdated: k.lastUpdated } : {}),
    }];
  });
}

export function loadMapPoints(slug: string, trackersDir = TRACKERS_DIR): MapPointRecord[] {
  const raw = readJson<{ id?: unknown; lon?: unknown; lat?: unknown; label?: unknown; date?: unknown; cat?: unknown }[]>(
    join(trackersDir, slug, 'data', 'map-points.json'),
  );
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((p) => {
    const lon = Number(p?.lon);
    const lat = Number(p?.lat);
    if (typeof p?.label !== 'string' || !Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return [];
    return [{
      id: typeof p.id === 'string' ? p.id : `${lon},${lat}`,
      lon,
      lat,
      label: p.label,
      ...(typeof p.date === 'string' ? { date: p.date } : {}),
      ...(typeof p.cat === 'string' ? { cat: p.cat } : {}),
    }];
  });
}

type RawConfig = {
  geoSecondary?: string[];
  slug?: string;
  name?: string;
  shortName?: string;
  icon?: string;
  status?: string;
  temporal?: string;
  domain?: string;
  region?: string;
  country?: string;
  tone?: string;
  frozen?: unknown;
  updateIntervalDays?: number;
  map?: { enabled?: boolean; center?: { lon?: number; lat?: number }; bounds?: { lonMin?: number; lonMax?: number; latMin?: number; latMax?: number } };
};

/** Every active, non-frozen tracker with its activity index (0-100). */
export function loadTrackers(now: Date, trackersDir = TRACKERS_DIR): TrackerInfo[] {
  if (!existsSync(trackersDir)) return [];
  const out: TrackerInfo[] = [];
  for (const d of readdirSync(trackersDir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const slug = d.name;
    const cfg = readJson<RawConfig>(join(trackersDir, slug, 'tracker.json'));
    if (!cfg || cfg.status !== 'active') continue;
    const meta = readJson<{ breaking?: boolean; lastUpdated?: string }>(join(trackersDir, slug, 'data', 'meta.json')) ?? {};
    const digests = readJson<{ date?: string; sectionsUpdated?: unknown[] }[]>(join(trackersDir, slug, 'data', 'digests.json'));
    const d0 = Array.isArray(digests) ? digests[0] : null;
    const kpis = readJson<unknown[]>(join(trackersDir, slug, 'data', 'kpis.json'));
    const events = loadEvents(slug, 40, trackersDir);
    const activity = computeActivity(
      {
        events: events.map((e) => ({ date: e.date, sources: e.sources })),
        breaking: meta.breaking === true,
        lastUpdated: meta.lastUpdated ?? null,
        kpiDeltaCount: countKpiDeltas(Array.isArray(kpis) ? (kpis as Parameters<typeof countKpiDeltas>[0]) : []),
        latestDigestDate: typeof d0?.date === 'string' ? d0.date : null,
        sectionsUpdatedCount: Array.isArray(d0?.sectionsUpdated) ? d0.sectionsUpdated.length : 0,
        temporal: cfg.temporal,
        updateIntervalDays: cfg.updateIntervalDays,
      },
      now,
    ).score;
    const c = cfg.map?.center;
    const b = cfg.map?.bounds;
    out.push({
      slug,
      name: cfg.name ?? slug,
      shortName: cfg.shortName ?? cfg.name ?? slug,
      icon: cfg.icon ?? '',
      ...(cfg.domain ? { domain: cfg.domain } : {}),
      ...(cfg.region ? { region: cfg.region } : {}),
      ...(cfg.temporal ? { temporal: cfg.temporal } : {}),
      ...(cfg.country ? { country: cfg.country } : {}),
      ...(cfg.geoSecondary?.length ? { crossBorder: true } : {}),
      ...(cfg.tone ? { tone: cfg.tone } : {}),
      ...(c && Number.isFinite(c.lon) && Number.isFinite(c.lat) ? { center: { lon: c.lon!, lat: c.lat! } } : {}),
      ...(b && [b.lonMin, b.lonMax, b.latMin, b.latMax].every(Number.isFinite)
        ? { bounds: { lonMin: b.lonMin!, lonMax: b.lonMax!, latMin: b.latMin!, latMax: b.latMax! } }
        : {}),
      mapEnabled: cfg.map?.enabled !== false && !!c,
      breaking: meta.breaking === true,
      frozen: !!cfg.frozen,
      ...(meta.lastUpdated ? { lastUpdated: meta.lastUpdated } : {}),
      activity,
    });
  }
  return out.filter((t) => !t.frozen).sort((a, b) => a.slug.localeCompare(b.slug));
}

// ── What earlier videos showed ───────────────────────────────────────────────

export interface ShownVideo {
  date: string;
  format: 'brief' | 'deepdive' | 'progress' | 'legacy';
  slugs: string[];
  eventIds: string[];
  headlines: string[];
}

/**
 * Every earlier video this checkout knows about: the post records
 * (`video-post-<date>.json` brief, `video-post-deepdive-<date>.json`,
 * `video-post-progress-<date>.json`) and `daily-log.json`. Unreadable files
 * are skipped.
 */
export function loadShownVideos(
  socialDir = join(ROOT, 'public', '_social'),
  dailyLogPath = join(ROOT, 'video', 'state', 'daily-log.json'),
): ShownVideo[] {
  const out: ShownVideo[] = [];
  if (existsSync(socialDir)) {
    for (const file of readdirSync(socialDir)) {
      const m = file.match(/^video-post-(?:(progress|deepdive)-)?(\d{4}-\d{2}-\d{2})\.json$/);
      if (!m) continue;
      const rec = readJson<{ trackerSlugs?: unknown; trackerHeadlines?: unknown; eventIds?: unknown; format?: unknown }>(join(socialDir, file));
      if (!rec) continue;
      const headlines = rec.trackerHeadlines && typeof rec.trackerHeadlines === 'object' ? Object.values(rec.trackerHeadlines as Record<string, unknown>).filter((h): h is string => typeof h === 'string') : [];
      out.push({
        date: m[2],
        format: m[1] === 'deepdive' || m[1] === 'progress' ? m[1] : rec.format === 'brief' ? 'brief' : 'legacy',
        slugs: Array.isArray(rec.trackerSlugs) ? rec.trackerSlugs.filter((s): s is string => typeof s === 'string') : [],
        eventIds: Array.isArray(rec.eventIds) ? rec.eventIds.filter((s): s is string => typeof s === 'string') : [],
        headlines,
      });
    }
  }
  const log = readJson<{ date?: unknown; format?: unknown; items?: { slug?: unknown; headline?: unknown; eventId?: unknown }[] }[]>(dailyLogPath);
  if (Array.isArray(log)) {
    for (const e of log) {
      if (typeof e?.date !== 'string' || !Array.isArray(e.items)) continue;
      out.push({
        date: e.date,
        format: e.format === 'deepdive' || e.format === 'progress' ? e.format : e.format === 'brief' ? 'brief' : 'legacy',
        slugs: e.items.map((i) => i?.slug).filter((s): s is string => typeof s === 'string'),
        eventIds: e.items.map((i) => i?.eventId).filter((s): s is string => typeof s === 'string'),
        headlines: e.items.map((i) => i?.headline).filter((s): s is string => typeof s === 'string'),
      });
    }
  }
  return out;
}

// ── Gazetteer and map colours ────────────────────────────────────────────────

/** Gazetteer inputs (src/lib/gazetteer.ts) for every active tracker, read as plain JSON. */
export function gazetteerInputs(trackersDir = TRACKERS_DIR): GazetteerTrackerInput[] {
  if (!existsSync(trackersDir)) return [];
  const out: GazetteerTrackerInput[] = [];
  for (const d of readdirSync(trackersDir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const cfg = readJson<RawConfig & { city?: string; state?: string }>(join(trackersDir, d.name, 'tracker.json'));
    if (!cfg || cfg.status === 'draft') continue;
    const c = cfg.map?.center;
    out.push({
      slug: d.name,
      ...(cfg.country ? { country: cfg.country } : {}),
      ...(cfg.city ? { city: cfg.city } : {}),
      ...(cfg.state ? { state: cfg.state } : {}),
      ...(c && Number.isFinite(c.lon) && Number.isFinite(c.lat) ? { map: { center: { lon: c.lon!, lat: c.lat! } } } : {}),
      points: loadMapPoints(d.name, trackersDir).map((p) => ({ label: p.label, lat: p.lat, lon: p.lon })),
    });
  }
  return out;
}

/** GeoNames, the hand-checked places and the country shapes: which towns share a name (src/lib/event-places.ts). */
export function placeWorld(root = join(TRACKERS_DIR, '..')): PlaceWorld {
  const need = <T,>(p: string): T => {
    const v = readJson<T>(join(root, p));
    if (!v) throw new Error(`${p} is missing: places cannot be told from their namesakes`);
    return v;
  };
  return {
    known: withReviewed(need<KnownPlaces>('src/data/known-places.json'), need<{ places: Record<string, KnownSpot[]> }>('src/data/reviewed-places.json')),
    countries: need<PlaceWorld['countries']>('public/geo/countries-110m.json'),
  };
}

export type GazetteerOf = (t: Pick<TrackerInfo, 'slug' | 'country' | 'bounds'>, text?: string) => Gazetteer;

/** What one tracker may read as a place: another tracker's map point only when its name means that place. */
export function gazetteerReader(gz: Gazetteer, places: PlaceWorld): GazetteerOf {
  const read = gazetteerFor(gz, places);
  return (t, text) => read({ slug: t.slug, ...(t.country ? { country: t.country } : {}), ...(t.bounds ? { map: { bounds: t.bounds } } : {}) }, text);
}

/** The tracker's own map-category colours (tracker.json map.categories). */
export function categoryColors(slug: string, trackersDir = TRACKERS_DIR): Record<string, string> {
  const cfg = readJson<{ map?: { categories?: { id?: unknown; color?: unknown }[] } }>(join(trackersDir, slug, 'tracker.json'));
  const out: Record<string, string> = {};
  for (const c of cfg?.map?.categories ?? []) {
    if (typeof c?.id === 'string' && typeof c.color === 'string' && /^#[0-9a-f]{6}$/i.test(c.color)) out[c.id] = c.color;
  }
  return out;
}
