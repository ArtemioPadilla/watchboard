/**
 * The material a script is written from — handed to the model as JSON and
 * kept for the judge, which resolves every id the model returns against it
 * and checks every figure the model writes against its text.
 */
import { geoCentroid, geoDistance } from 'd3-geo';
import type { FeatureCollection } from 'geojson';
import { countriesNamed, isCountryName } from '../../../src/lib/event-places.js';
import { normalizeName, type Gazetteer } from '../../../src/lib/gazetteer.js';
import type { GazetteerOf, KpiRecord, MapPointRecord, SourceRef, TrackerEvent, TrackerInfo } from './data.js';
import { countryName } from '../../../src/lib/country-names.js';
import { dataDate } from './dates.js';
import { countriesIn, countryAt, countryLabel, featureByName, isWater, nameOf, onBorderOf, placesIn, whereItHappened, worldName, type PlaceHit } from './places.js';
import type { Edition } from './types.js';
import { spotsOf, type KnownPlaces } from '../../../src/lib/known-places.js';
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
  /** With no place: half the width of the topic's own map, which is what is shown. */
  regionDeg?: number;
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
  /** Absent: the daily brief. */
  edition?: Edition;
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

/**
 * A place no title names and this topic does not map is believed only when
 * the text also names its country: "Lagos" in the detail of a Chilean story
 * is a president, not Nigeria.
 */
function believable(p: PlaceHit, e: Pick<TrackerEvent, 'title' | 'detail'>, t: TrackerInfo, world: FeatureCollection): boolean {
  if (p.kind === 'country' || isWater(p.name) || ` ${normalizeName(e.title)} `.includes(` ${normalizeName(p.name)} `)) return true;
  const country = countryAt(p.lon, p.lat, world);
  const named = (text: string) => [...countriesNamed(text)].some((c) => worldName(countryLabel(c), world) === country);
  // A country's own topic: Seoul in the detail is where the report was written, not where Pyongyang's party met.
  const home = t.country ? worldName(countryLabel(t.country), world) : null;
  if (p.own) return !aboutOneCountry(t) || !home || !country || country === home || named(e.title);
  return !country || named(`${e.title}. ${e.detail}`);
}

/** "north-korea", "china": the topic is the country itself, not a war or an outbreak in it. */
const aboutOneCountry = (t: TrackerInfo) => !!t.country && normalizeName(countryLabel(t.country)) === t.slug.replace(/-/g, ' ');

/** The country to tint: none for a sea, nor for a state too small for the map (Singapore is not Malaysia). */
function focusOf(p: PlaceHit, world: FeatureCollection): string | null {
  if (p.nowhere || isWater(p.name)) return null;
  return worldName(p.name, world) ?? (isCountryName(normalizeName(p.name)) ? null : countryAt(p.lon, p.lat, world));
}

/** Topics whose map is the world but whose country is where they happen; a study, a tour or a price is told anywhere. */
const PLACED_DOMAINS = new Set(['conflict', 'security', 'governance', 'disaster', 'human-rights']);
const REGION_DEG = 40;

/** "Nigeria declared Ebola-free": the one country a title names, where naming a country does not mean it struck another. */
function subjectCountry(title: string, t: TrackerInfo, world: FeatureCollection): PlaceHit | null {
  const regional = t.bounds ? t.bounds.lonMax - t.bounds.lonMin <= REGION_DEG : false;
  if (regional || aboutOneCountry(t) || ['conflict', 'security', 'governance', 'human-rights'].includes(t.domain ?? '')) return null;
  const all = countriesIn(title, world);
  // Plain "Congo" in a topic about the DR Congo is that one.
  return all.length === 1 && !(all[0].name === 'Congo' && t.country === 'CD') ? all[0] : null;
}

/**
 * Where a story is drawn when its text names no place: its topic's country.
 * A topic without one, or a worldwide one about something else, has no home
 * (its map's centre put a battery factory in Libya, a COVID study in Chad and
 * Romania's drones in Poland), so its story gets no pin.
 */
export function homeOf(t: TrackerInfo, world: FeatureCollection): PlaceHit | null {
  const regional = t.bounds ? t.bounds.lonMax - t.bounds.lonMin <= REGION_DEG : false;
  const name = t.country ? worldName(countryLabel(t.country), world) : null;
  const f = name ? featureByName(name, world) : null;
  if (!name || !f || (!regional && !aboutOneCountry(t) && !PLACED_DOMAINS.has(t.domain ?? ''))) return null;
  const centre = centrePlace(t, world);
  if (name === centre.name) return centre;
  const [lon, lat] = geoCentroid(f);
  return { ...centre, name, lon, lat };
}

/**
 * A topic that runs across borders and is not named after its country alone:
 * NATO's airspace, the Sahel, India-Pakistan. Its country is where its map is
 * centred, not where each story is.
 */
function manyCountries(t: TrackerInfo): boolean {
  const inName = countriesNamed(`${t.slug.replace(/-/g, ' ')}. ${t.shortName}`);
  if (!t.country || !PLACED_DOMAINS.has(t.domain ?? '') || (inName.has(t.country) && inName.size === 1)) return false;
  return !!t.crossBorder || (!!t.bounds && t.bounds.lonMax - t.bounds.lonMin > REGION_DEG);
}

/**
 * "Finland summons Russia's ambassador over the missile shot down in its
 * airspace": in such a topic, the country the title opens with. On 2026-12-26
 * that story was shown on Poland.
 */
function openingCountry(title: string, t: TrackerInfo, world: FeatureCollection): PlaceHit | null {
  if (!manyCountries(t)) return null;
  const words = title.split(/\s+/).map((w) => w.replace(/['’]s$|[,:]$/, ''));
  for (const n of [3, 2, 1]) {
    const said = words.slice(0, n).join(' ');
    const f = /^\p{Lu}/u.test(said) && isCountryName(normalizeName(said)) ? featureByName(worldName(said, world) ?? '', world) : null;
    if (!f) continue;
    // Plain "Congo" in a topic about the DR Congo is that one.
    if (nameOf(f) === 'Congo' && t.country === 'CD') return null;
    const [lon, lat] = geoCentroid(f);
    return { id: 'p0', name: nameOf(f), lon, lat, kind: 'country', own: false };
  }
  return null;
}

/** Such a topic has no home for a story that names other countries and never its own: better no pin than Poland's. */
function awayFromHome(e: Pick<TrackerEvent, 'title' | 'detail'>, t: TrackerInfo): boolean {
  if (!t.crossBorder || t.domain === 'disaster' || !manyCountries(t)) return false;
  const named = countriesNamed(`${e.title}. ${e.detail}`);
  return named.size > 0 && !named.has(t.country!);
}

/** Drug regulators that stand for one country: what they approve, they approve there. */
const REGULATORS: [RegExp, string][] = [[/\bFDA\b/, 'United States of America'], [/\bMHRA\b/, 'United Kingdom'], [/\bHealth Canada\b/, 'Canada'], [/\bCOFEPRIS\b/, 'Mexico']];
/** "from Cape Canaveral", "in Vlissingen, Netherlands": one to three capitalised words after a locative. */
const NAMED_AFTER = /\b(?:in|at|from|near|off|outside)\s+((?:\p{Lu}[\p{L}'’-]+)(?:\s+\p{Lu}[\p{L}'’-]+){0,2})/gu;

/**
 * Where a story of the progress edition is drawn, when its own words say so.
 * Its topics are worldwide and about things, not places, so the brief's rules,
 * made for wars and elections, left 18 of 30 stories on a bare globe (Nov-Dec
 * 2026) and put Puerto Rico's battery on the US Department of Energy, which
 * lent the money. In order: a territory of the map the title names; a town the
 * title names after "in" or "from" (GeoNames), in the topic's country or one
 * the text names; the brief's own reading when the title has it; the country
 * the title is about; a place of the topic's country the text gives after "in"
 * or "at"; the country of the regulator that approved it. Null: nothing is said, and the globe has no pin.
 */
export function placeOfProgress(e: Pick<TrackerEvent, 'title' | 'detail'>, t: TrackerInfo, found: PlaceHit | undefined, named: PlaceHit[], known: KnownPlaces | undefined, world: FeatureCollection): PlaceHit | null {
  const hit = (name: string, lon: number, lat: number, kind: PlaceHit['kind']): PlaceHit => ({ id: 'p0', name, lon, lat, kind, own: false });
  const country = (name: string) => {
    const f = featureByName(name, world);
    if (!f) return null;
    const [lon, lat] = geoCentroid(f);
    return hit(name, lon, lat, 'country');
  };
  const title = ` ${normalizeName(e.title.replace(/['’]s\b/g, ''))} `;
  // Names the site's country list lacks ("Puerto Rico"); the ones it has keep the rule that a country is a place only after a locative.
  for (const f of world.features) {
    const name = nameOf(f);
    if (name.length >= 5 && !isCountryName(normalizeName(name)) && title.includes(` ${normalizeName(name)} `)) return country(name);
  }
  const home = t.country ?? null;
  const text = `${e.title}. ${e.detail}`;
  for (const [, name] of known ? e.title.matchAll(NAMED_AFTER) : []) {
    const said = name.replace(/['’]s$/, '');
    if (worldName(said, world) || isCountryName(normalizeName(said))) continue;
    const spots = spotsOf(known!, said);
    // A namesake is not the place: "Kennedy" is a district of Bogotá, and "at Kennedy" is in Florida.
    const fits = spots.filter(([code]) => code === home || countriesNamed(text).has(code));
    if (fits.length === 1) return hit(said, fits[0][2], fits[0][1], 'point');
  }
  const homeName = home ? worldName(countryLabel(home), world) : null;
  const countries = new Set([homeName, ...[...countriesNamed(text)].map((c) => worldName(countryLabel(c), world))]);
  const inTitle = [...(found ? [found] : []), ...named].find((p) => title.includes(` ${normalizeName(p.name)} `) && (p.kind === 'country' ? p === found : countries.has(countryAt(p.lon, p.lat, world))));
  if (inTitle) return inTitle;
  const subject = subjectCountry(e.title, t, world);
  if (subject) return subject;
  if (found && homeName) {
    // Named only in the text: it must be said as a place ("at its site in Texas"), not as a company or a body with a dot on the map.
    const located = new RegExp(` (?:in|at|from|near) (?:the )?${normalizeName(found.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `).test(` ${normalizeName(e.detail)} `);
    if (located && countryAt(found.lon, found.lat, world) === homeName) return found;
  }
  const by = REGULATORS.find(([re]) => re.test(e.title));
  return by ? country(by[1]) : null;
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
  gzOf: GazetteerOf,
  world: FeatureCollection,
  events: TrackerEvent[] = [],
  today: string = c.event.date,
  progress?: { known?: KnownPlaces },
): StoryContext {
  const { event: e, tracker: t } = c;
  const gz = gzOf(t, `${e.title}. ${e.detail.slice(0, 300)}`);
  const fromTitle = placesIn(e.title, t.slug, gz);
  const fromDetail = placesIn(e.detail.slice(0, 600), t.slug, gz);
  const text = `${e.title}\n${e.detail}`;
  const named = placesIn(text, t.slug, gz, 40);
  const found = whereItHappened(e.title, e.detail, [...named, ...countriesIn(text, world).filter((c) => !named.some((p) => p.name === c.name))], world);
  const subject = subjectCountry(e.title, t, world);
  const place = progress
    ? placeOfProgress(e, t, found, fromTitle, progress.known, world) ?? { ...centrePlace(t, world), nowhere: true }
    : (found && believable(found, e, t, world) ? found : undefined) ?? subject ?? openingCountry(e.title, t, world) ?? (awayFromHome(e, t) ? null : homeOf(t, world)) ?? { ...centrePlace(t, world), nowhere: true };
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
    // A border town is in the country the story is about, whatever the simplified shapes say.
    focus: subject && place.kind === 'point' && !isWater(place.name) && onBorderOf(subject.name, place.lon, place.lat, world) ? subject.name : focusOf(place, world),
    places: others.slice(0, 6).map((p, i) => ({ ...p, id: `p${i + 1}` })),
    kpis: kpis.slice(0, 8),
    elsewhere: elsewhereOf(c, place, events, today, gzOf(t), world),
    earlier: earlierOf(c, events, today),
    ...(place.nowhere && t.bounds ? { regionDeg: (t.bounds.lonMax - t.bounds.lonMin) / 2 } : {}),
    ...(e.thumbnail ? { thumbnail: e.thumbnail } : {}),
    ...(e.thumbnailSource ? { thumbnailSource: e.thumbnailSource } : {}),
  };
}

export function briefContext(
  date: string,
  picks: BriefCandidate[],
  kpisBySlug: Map<string, KpiRecord[]>,
  gzOf: GazetteerOf,
  world: FeatureCollection,
  trackers: number,
  eventsBySlug: Map<string, TrackerEvent[]> = new Map(),
  progress?: { known?: KnownPlaces },
): BriefContext {
  return {
    format: 'brief',
    ...(progress ? { edition: 'progress' as const } : {}),
    date,
    trackers,
    stories: picks.map((p) => storyContext(p, kpisBySlug.get(p.tracker.slug) ?? [], gzOf, world, eventsBySlug.get(p.tracker.slug) ?? [], date, progress)),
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
        drawnAt: s.place.nowhere ? 'the whole globe, no pin' : s.place.name,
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
