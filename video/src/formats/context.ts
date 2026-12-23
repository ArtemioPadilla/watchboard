/**
 * The material a script is written from — handed to the model as JSON and
 * kept for the judge, which resolves every id the model returns against it
 * and checks every figure the model writes against its text.
 */
import { geoDistance } from 'd3-geo';
import type { FeatureCollection } from 'geojson';
import type { Gazetteer } from '../../../src/lib/gazetteer.js';
import type { KpiRecord, MapPointRecord, SourceRef, TrackerEvent, TrackerInfo } from './data.js';
import { countryName } from '../../../src/lib/country-names.js';
import { dataDate } from './dates.js';
import { countryAt, isWater, placesIn, whereItHappened, worldName, type PlaceHit } from './places.js';
import { SAME_STORY_OVERLAP, bestTier, dayDiff, publisherCount, titleOverlap, type BriefCandidate, type DeepCandidate } from './select.js';

export interface StoryContext {
  eventId: string;
  slug: string;
  tracker: string;
  trackerName: string;
  domain?: string;
  eventDate: string;
  title: string;
  detail: string;
  sources: SourceRef[];
  publishers: number;
  bestTier: number;
  /** Where the story is drawn: the place the text says it happened at (places.ts whereItHappened), else the tracker's centre. */
  place: PlaceHit;
  /** The country it is in, as the map names it (null at sea or off the map). */
  focus: string | null;
  /** Other places the event names: candidates for one link or strike arc. */
  places: PlaceHit[];
  kpis: KpiRecord[];
  /** Other verified events of the tracker this week, each somewhere else (newest first, ≤ 2). */
  elsewhere: { eventId: string; date: string; title: string; place: PlaceHit; sources: TrackerEvent['sources'] }[];
  /** Earlier verified events of the tracker, the ones closest to the story first (≤ 12): what fills the slot when `elsewhere` is empty. */
  earlier: { eventId: string; date: string; title: string; sources: TrackerEvent['sources'] }[];
  thumbnail?: string;
  thumbnailSource?: string;
}

export interface BriefContext {
  format: 'brief';
  date: string;
  trackers: number;
  stories: StoryContext[];
}

export interface DeepContext {
  format: 'deepdive';
  date: string;
  slug: string;
  tracker: string;
  trackerName: string;
  domain?: string;
  anchorEventId: string;
  /** Newest first; the anchor's detail is whole, older ones are cut. */
  events: Pick<TrackerEvent, 'id' | 'date' | 'title' | 'detail' | 'sources' | 'status'>[];
  kpis: KpiRecord[];
  places: PlaceHit[];
  /** Country names the model may tint (as the map names them). */
  countries: string[];
  focus: string[];
  /** Tracker map points with a date, for the timeline's lit dots. */
  mapPoints: (MapPointRecord & { color?: string })[];
  center: { lon: number; lat: number };
  bounds?: TrackerInfo['bounds'];
}

const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, '')} …`);

/** The tracker's centre as a place, named after its country when the map knows it. */
function centrePlace(t: TrackerInfo, world: FeatureCollection): PlaceHit {
  const c = t.center ?? { lon: 0, lat: 20 };
  return { id: 'p0', name: countryAt(c.lon, c.lat, world) ?? t.shortName, lon: c.lon, lat: c.lat, kind: 'center', own: true };
}

export const ELSEWHERE = { days: 7, max: 2, minDeg: 0.3 };

/**
 * What else happened in the same tracker this week, at another place: events
 * under the brief's own bar (not unverified, a tier 1-2 source) whose title
 * names a specific place, far enough from the story's to be another pin.
 */
export function elsewhereOf(c: BriefCandidate, place: Pick<PlaceHit, 'lon' | 'lat'>, events: TrackerEvent[], today: string, gz: Gazetteer, world: FeatureCollection): StoryContext['elsewhere'] {
  const out: StoryContext['elsewhere'] = [];
  const far = (a: Pick<PlaceHit, 'lon' | 'lat'>, b: Pick<PlaceHit, 'lon' | 'lat'>) => geoDistance([a.lon, a.lat], [b.lon, b.lat]) * (180 / Math.PI) >= ELSEWHERE.minDeg;
  for (const e of [...events].sort((a, b) => b.date.localeCompare(a.date))) {
    if (out.length >= ELSEWHERE.max) break;
    const age = dayDiff(e.date, today);
    if (e.id === c.event.id || e.status === 'unverified' || bestTier(e) > 2 || age < 0 || age > ELSEWHERE.days) continue;
    if ([c.event.title, ...out.map((x) => x.title)].some((t) => titleOverlap(t, e.title) >= SAME_STORY_OVERLAP)) continue;
    const at = placesIn(e.title, c.tracker.slug, gz).find((p) => p.kind === 'point' && worldName(p.name, world) === null);
    if (!at || !far(at, place) || out.some((x) => !far(at, x.place))) continue;
    out.push({ eventId: e.id, date: e.pageDate ?? e.date, title: e.title, place: at, sources: e.sources });
  }
  return out;
}

export const EARLIER = { days: 45, max: 12 };

/** Words of a title long enough to say what it is about. */
const topicWords = (s: string) => new Set(s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 5));

/**
 * What came before in the same tracker: verified, tier 1-2 events of earlier
 * days that do not tell the story again. The ones whose title shares most
 * words with the story's go first, then the newest; the judge keeps those
 * whose title fits.
 */
export function earlierOf(c: BriefCandidate, events: TrackerEvent[], today: string): StoryContext['earlier'] {
  const about = topicWords(c.event.title);
  const shared = (t: string) => [...topicWords(t)].filter((w) => about.has(w)).length;
  const pool = events
    .filter((e) => {
      const age = dayDiff(e.date, today);
      return e.id !== c.event.id && e.status !== 'unverified' && bestTier(e) <= 2 && e.date < c.event.date && age <= EARLIER.days && titleOverlap(c.event.title, e.title) < SAME_STORY_OVERLAP;
    })
    .sort((a, b) => shared(b.title) - shared(a.title) || b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const out: StoryContext['earlier'] = [];
  for (const e of pool) {
    if (out.length >= EARLIER.max) break;
    if (out.some((x) => titleOverlap(x.title, e.title) >= SAME_STORY_OVERLAP)) continue;
    out.push({ eventId: e.id, date: e.pageDate ?? e.date, title: e.title, sources: e.sources });
  }
  return out;
}

export function storyContext(
  c: BriefCandidate,
  kpis: KpiRecord[],
  gz: Gazetteer,
  world: FeatureCollection,
  events: TrackerEvent[] = [],
  today: string = c.event.date,
): StoryContext {
  const { event: e, tracker: t } = c;
  const fromTitle = placesIn(e.title, t.slug, gz);
  const fromDetail = placesIn(e.detail.slice(0, 600), t.slug, gz);
  const place = whereItHappened(e.title, e.detail, placesIn(`${e.title}\n${e.detail}`, t.slug, gz, 40), world) ?? centrePlace(t, world);
  const others = [...fromTitle, ...fromDetail].filter((p, i, all) => p.name !== place.name && all.findIndex((q) => q.name === p.name) === i);
  return {
    eventId: e.id,
    slug: t.slug,
    tracker: t.shortName,
    trackerName: t.name,
    ...(t.domain ? { domain: t.domain } : {}),
    eventDate: e.pageDate ?? e.date,
    title: e.title,
    detail: cut(e.detail, 1500),
    sources: e.sources,
    publishers: publisherCount(e),
    bestTier: bestTier(e),
    place: { ...place, id: 'p0' },
    focus: isWater(place.name) ? null : countryAt(place.lon, place.lat, world),
    places: others.slice(0, 6).map((p, i) => ({ ...p, id: `p${i + 1}` })),
    kpis: kpis.slice(0, 8),
    elsewhere: elsewhereOf(c, place, events, today, gz, world),
    earlier: earlierOf(c, events, today),
    ...(e.thumbnail ? { thumbnail: e.thumbnail } : {}),
    ...(e.thumbnailSource ? { thumbnailSource: e.thumbnailSource } : {}),
  };
}

export function briefContext(
  date: string,
  picks: BriefCandidate[],
  kpisBySlug: Map<string, KpiRecord[]>,
  gz: Gazetteer,
  world: FeatureCollection,
  trackers: number,
  eventsBySlug: Map<string, TrackerEvent[]> = new Map(),
): BriefContext {
  return {
    format: 'brief',
    date,
    trackers,
    stories: picks.map((p) => storyContext(p, kpisBySlug.get(p.tracker.slug) ?? [], gz, world, eventsBySlug.get(p.tracker.slug) ?? [], date)),
  };
}

export function deepContext(
  date: string,
  pick: DeepCandidate,
  events: TrackerEvent[],
  kpis: KpiRecord[],
  mapPoints: MapPointRecord[],
  categoryColors: Record<string, string>,
  gz: Gazetteer,
  world: FeatureCollection,
): DeepContext {
  const t = pick.tracker;
  const usable = events
    .filter((e) => e.status !== 'unverified' || e.id === pick.anchor.id)
    .filter((e) => e.date <= date)
    .slice(0, 36);
  if (!usable.some((e) => e.id === pick.anchor.id)) usable.unshift(pick.anchor);
  const ctxEvents = usable.map((e) => ({
    id: e.id,
    date: e.pageDate ?? e.date,
    title: e.title,
    detail: e.id === pick.anchor.id ? cut(e.detail, 2400) : cut(e.detail, 650),
    sources: e.sources,
    ...(e.status ? { status: e.status } : {}),
  }));
  const text = ctxEvents.map((e) => `${e.title}. ${e.detail}`).join('\n');
  const own = mapPoints
    .filter((p) => p.label.length >= 3)
    .slice(-30)
    .map((p) => ({ id: '', name: p.label.replace(/\s+[—–-]\s+.*$/, '').trim(), lon: p.lon, lat: p.lat, kind: 'point' as const, own: true }));
  const named = placesIn(text, t.slug, gz, 24);
  const places: PlaceHit[] = [];
  for (const p of [...named, ...own]) {
    if (places.some((q) => q.name.toLowerCase() === p.name.toLowerCase())) continue;
    places.push(p);
    if (places.length >= 28) break;
  }
  const center = t.center ?? { lon: 0, lat: 20 };
  // The tracker's declared country first: a centre can fall in a neighbour (israel-palestine's is in the West Bank).
  const declared = t.country ? worldName(countryName(t.country), world) : null;
  const home = declared ?? countryAt(center.lon, center.lat, world);
  const countries = new Set<string>(home ? [home] : []);
  for (const f of world.features) {
    const n = String((f.properties as { name?: string })?.name ?? '');
    if (n.length >= 4 && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text)) countries.add(n);
  }
  for (const p of places) {
    const c = countryAt(p.lon, p.lat, world);
    if (c) countries.add(c);
  }
  return {
    format: 'deepdive',
    date,
    slug: t.slug,
    tracker: t.shortName,
    trackerName: t.name,
    ...(t.domain ? { domain: t.domain } : {}),
    anchorEventId: pick.anchor.id,
    events: ctxEvents,
    kpis,
    places: places.map((p, i) => ({ ...p, id: `p${i + 1}` })),
    countries: [...countries].slice(0, 16),
    focus: home ? [home] : [],
    mapPoints: mapPoints.filter((p) => p.date).map((p) => ({ ...p, ...(p.cat && categoryColors[p.cat] ? { color: categoryColors[p.cat] } : {}) })),
    center,
    ...(t.bounds ? { bounds: t.bounds } : {}),
  };
}

/** The day a figure is of when its source says it; else only the day it was checked, under that name. */
const dated = (k: KpiRecord) => {
  const of = dataDate(k.source, k.lastUpdated);
  return of ? { asOf: of } : k.lastUpdated ? { checkedOn: k.lastUpdated.slice(0, 10) } : {};
};

/** What the model is shown: the context minus coordinates and bookkeeping it does not need. */
export function modelView(ctx: BriefContext | DeepContext): unknown {
  if (ctx.format === 'brief') {
    return {
      format: 'brief',
      date: ctx.date,
      stories: ctx.stories.map((s) => ({
        eventId: s.eventId,
        tracker: s.trackerName,
        eventDate: s.eventDate,
        title: s.title,
        detail: s.detail,
        sources: s.sources.map((x) => `${x.name} (tier ${x.tier})`),
        independentPublishers: s.publishers,
        drawnAt: s.place.name,
        places: s.places.map((p) => ({ id: p.id, name: p.name })),
        kpis: s.kpis.map((k) => ({ id: k.id, label: k.label, value: k.value, ...dated(k) })),
      })),
    };
  }
  return {
    format: 'deepdive',
    date: ctx.date,
    tracker: ctx.trackerName,
    anchorEventId: ctx.anchorEventId,
    events: ctx.events.map((e) => ({ ...e, sources: e.sources.map((x) => `${x.name} (tier ${x.tier})`) })),
    kpis: ctx.kpis.map((k) => ({ id: k.id, label: k.label, value: k.value, ...(k.source ? { source: k.source } : {}), ...dated(k) })),
    places: ctx.places.map((p) => ({ id: p.id, name: p.name })),
    countries: ctx.countries,
  };
}
