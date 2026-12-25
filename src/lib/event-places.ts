/**
 * Recent events placed on the map from the place their title names.
 *
 * The agents add a map point for a new *place*, not for a new event at a
 * known place, and on 2026-12-21 67 of 82 live trackers had their newest map
 * point a week or more older than their newest event (iran-conflict: 26 Nov,
 * with events every day). The time window (time-window.ts) then showed an
 * empty map for the last week. Here, at build time, each event of the last
 * `EVENT_PLACES_DAYS` days that has no point of its own is placed where its
 * title says it happened, when the place is one this tracker maps or one
 * that other trackers map under a name that means one place only.
 *
 * Precision before recall. A headline's first place is often the actor, not
 * the location ("Kyiv says…", "Iran claims strike on Omani island"), so:
 *  - a place is accepted only after a word that says "here": a locative
 *    ("in", "on", "near", "en"…), an attack verb or noun ("Russia strikes
 *    Kyiv"), or "west of" / "outskirts of" / "afueras de", with at most two
 *    modifiers between ("in central Kyiv", "in the Strait of Hormuz");
 *  - a place followed by a speech verb ("Taipei rejects…") is the speaker;
 *  - a country is never a place: "war in Iran", "strikes on Iran" and "made
 *    in Iran" are about the country, and a centroid says nothing about where;
 *  - the attribution is cut first ("…, Jerusalem Post reports").
 *  - a place used as an adjective is not where ("progress on Gaza peace
 *    plan", "UK role in Gaza genocide").
 *  - a whole sea is not a place: "Red Sea" put a tanker hit off a Saudi
 *    terminal on the Yemeni coast (`WATERS`; a strait is narrow enough);
 *  - a name that many cities have says nothing by itself: another tracker's
 *    "National Stadium" (Santiago) drew BTS in Singapore, and Khartoum's
 *    "Presidential Palace" the one in Aden (`isGenericName`);
 *  - a namesake is not the place: when the title says "in Singapore" the
 *    place must be there, and another tracker's name that other towns share
 *    counts only where this tracker's map is, or if it is by far the largest.
 * Places come from the tracker's own map (its map-point names, its city and
 * state at map.center) and from other trackers' map points whose name means
 * one place only (`sharedPlaces`); never a country centroid.
 *
 * The marker takes the topic's category that answers for the event
 * (`categoryOfEvent`), else one of its own; it is drawn as approximate and its
 * card says the place came from the title.
 */
import { buildGazetteer, normalizeName, withoutPartyNames, MIN_NAME_LENGTH, GAZETTEER_STOPWORDS, COMMON_WORDS, type Gazetteer, type GazetteerEntry } from './gazetteer';
import { COUNTRY_ALIASES, COUNTRY_NAMES } from './country-names';
import { countriesAt } from './country-at';
import { haversineKm } from './dossier';
import { countryCode, placeKey, spotsOf, type KnownPlaces } from './known-places';
import type { CountryCollection } from './tracker-static-map';
import type { FlatEvent } from './timeline-utils';
import type { EventPlaceRecord } from './event-places-view';
import { categoryFamily, type CategoryFamily, type MapCategoryDef } from './map-style';

/** How far back events are placed. */
export const EVENT_PLACES_DAYS = 90;
/** At most this many markers per tracker (newest first). */
export const EVENT_PLACES_MAX = 300;
/** An existing point this close (degrees) on the event's day is taken to be its point. */
const SAME_PLACE_DEG = 0.25;

/** One placed event (shape shared with the browser, event-places-view.ts). */
export type EventPlace = EventPlaceRecord;

const LOCATIVE = new Set([
  'in', 'at', 'near', 'on', 'off', 'outside', 'inside', 'over', 'into', 'across', 'around', 'along', 'within', 'throughout',
  'en', 'cerca', 'frente', 'dans', 'pres', 'em', 'no', 'na', 'nos', 'nas',
]);
/** A verb or noun of attack right before a place names where it happened ("Russia strikes Kyiv"). */
const ATTACK = new Set([
  'strike', 'strikes', 'struck', 'striking', 'hit', 'hits', 'attack', 'attacks', 'attacked', 'attacking', 'shell', 'shells',
  'shelled', 'shelling', 'bomb', 'bombs', 'bombed', 'bombing', 'storm', 'storms', 'stormed', 'raid', 'raids', 'raided',
  'target', 'targets', 'targeted', 'pound', 'pounds', 'pounded', 'capture', 'captures', 'captured', 'seize', 'seizes',
  'seized', 'retake', 'retakes', 'retook', 'liberate', 'liberated', 'evacuate', 'evacuates', 'evacuated', 'besiege',
  'besieged', 'invade', 'invades', 'invaded', 'enter', 'enters', 'entered', 'rocks', 'rocked', 'ataca', 'atacan',
  'bombardea', 'bombardean', 'toman', 'toma', 'balacera', 'enfrentamiento',
]);
/** "west of Tehran", "outskirts of Kherson", "bombardments of Zaporizhzhia", "afueras de Culiacán". */
const OF_HEADS = new Set([
  'bombardment', 'bombardments', 'shelling', 'siege', 'outskirts', 'suburbs', 'south', 'north', 'east', 'west',
  'southeast', 'southwest', 'northeast', 'northwest', 'centre', 'center', 'heart', 'port', 'city', 'province', 'region',
  'oblast', 'district', 'streets', 'battle', 'capture', 'fall', 'liberation', 'evacuation', 'coast', 'waters',
  'afueras', 'sur', 'norte', 'oriente', 'poniente', 'centro', 'municipio', 'colonia', 'ciudad', 'puerto', 'periferia',
]);
/** A place followed by one of these is an adjective, not where it happened. */
const ADJECTIVE_OF = new Set([
  'peace', 'plan', 'deal', 'policy', 'genocide', 'ceasefire', 'cease', 'talks', 'war', 'crisis', 'conflict', 'truce',
  'accord', 'accords', 'agreement', 'summit', 'envoy', 'strategy', 'question', 'issue', 'file', 'negotiations',
  'proposal', 'framework', 'board', 'commission', 'inquiry', 'resolution', 'process', 'policy', 'cartel', 'post',
]);
const ARTICLES = new Set(['el', 'la', 'los', 'las', 'le', 'les']);
const MODIFIERS = new Set([
  'the', 'central', 'northern', 'southern', 'eastern', 'western', 'north', 'south', 'east', 'west', 'downtown',
  'northeastern', 'northwestern', 'southeastern', 'southwestern', 'greater', 'occupied', 'coastal', 'rural', 'urban',
  'el', 'la', 'los', 'las', 'del', 'de', 'le', 'les', 'du', 'des', 'o', 'a', 'os', 'as', 'do', 'da',
]);
const SPEECH = new Set([
  'says', 'said', 'say', 'claims', 'claimed', 'warns', 'warned', 'rejects', 'rejected', 'accuses', 'accused', 'denies', 'denied',
  'demands', 'urges', 'announces', 'announced', 'vows', 'threatens', 'calls', 'insists', 'signals', 'confirms', 'confirmed',
  'reports', 'reported', 'responds', 'condemns', 'slams', 'dismisses', 'tells', 'asks', 'agrees', 'plans', 'seeks', 'offers',
  'considers', 'approves', 'orders', 'refuses', 'wants', 'hopes', 'eyes', 'blames', 'protests', 'summons', 'sanctions',
  'responde', 'dice', 'afirma', 'acusa', 'rechaza', 'anuncia', 'exige', 'advierte', 'niega',
]);

/**
 * Countries are never a place here: "war in Iran", "strikes on Iran" and
 * "made in Iran" are about the country, and a centroid says nothing about
 * where. COUNTRY_NAMES lacks 125 of the 177 names on the site's own world
 * map (public/geo/countries-110m.json; a test keeps this list in step), so
 * those are listed here, with common other forms.
 */
export const EXTRA_COUNTRY_NAMES = [
  'Fiji', 'Tanzania', 'W. Sahara', 'Western Sahara', 'Canada', 'United States of America', 'United States', 'America',
  'Kazakhstan', 'Uzbekistan', 'Papua New Guinea', 'Dem. Rep. Congo', 'Democratic Republic of the Congo', 'DRC', 'Kenya',
  'Chad', 'Dominican Rep.', 'Dominican Republic', 'Bahamas', 'Falkland Is.', 'Falkland Islands', 'Norway', 'Greenland',
  'Fr. S. Antarctic Lands', 'Timor-Leste', 'East Timor', 'Lesotho', 'Uruguay', 'Peru', 'Panama', 'Costa Rica', 'Nicaragua',
  'Honduras', 'El Salvador', 'Guatemala', 'Belize', 'Guyana', 'Suriname', 'Ecuador', 'Jamaica', 'Botswana', 'Namibia',
  'Senegal', 'Mauritania', 'Benin', 'Niger', 'Cameroon', 'Togo', 'Ghana', "Côte d'Ivoire", 'Ivory Coast', 'Guinea',
  'Guinea-Bissau', 'Liberia', 'Sierra Leone', 'Burkina Faso', 'Central African Rep.', 'Central African Republic', 'Congo',
  'Gabon', 'Eq. Guinea', 'Equatorial Guinea', 'Zambia', 'Malawi', 'Mozambique', 'eSwatini', 'Eswatini', 'Swaziland',
  'Burundi', 'Madagascar', 'Gambia', 'Tunisia', 'Algeria', 'Jordan', 'United Arab Emirates', 'UAE', 'Emirates', 'Qatar',
  'Kuwait', 'Oman', 'Bahrain', 'Vanuatu', 'Cambodia', 'Thailand', 'Laos', 'Mongolia', 'Bhutan', 'Nepal', 'Tajikistan',
  'Kyrgyzstan', 'Turkmenistan', 'Sweden', 'Poland', 'Austria', 'Hungary', 'Moldova', 'Romania', 'Lithuania', 'Latvia',
  'Estonia', 'Bulgaria', 'Greece', 'Turkey', 'Türkiye', 'Croatia', 'Switzerland', 'Luxembourg', 'Belgium', 'Netherlands',
  'Holland', 'Portugal', 'Ireland', 'New Caledonia', 'Solomon Is.', 'Solomon Islands', 'New Zealand', 'Australia',
  'Sri Lanka', 'Italy', 'Denmark', 'Iceland', 'Malaysia', 'Brunei', 'Slovenia', 'Finland', 'Slovakia', 'Czechia',
  'Czech Republic', 'Eritrea', 'Paraguay', 'Antarctica', 'N. Cyprus', 'Northern Cyprus', 'Cyprus', 'Morocco', 'Djibouti',
  'Somaliland', 'Uganda', 'Rwanda', 'Bosnia and Herz.', 'Bosnia and Herzegovina', 'Bosnia', 'North Macedonia', 'Serbia',
  'Montenegro', 'Kosovo', 'Trinidad and Tobago', 'S. Sudan', 'South Sudan', 'Britain', 'Great Britain', 'England',
  'Scotland', 'Wales', 'Palestine', 'Singapore', 'Maldives', 'Mauritius', 'Seychelles', 'Malta', 'Bahrein',
];

/** A body of water too wide for one mark. */
const WATERS = /\b(?:sea|ocean|gulf|mar|oceano|golfo|mer|golfe|caribbean|caribe)\b/;
/** What a building or a facility is called in every city that has one. */
const GENERIC = new Set([
  'the', 'of', 'and', 'de', 'del', 'la', 'el', 'national', 'nacional', 'presidential', 'presidencial', 'international', 'internacional',
  'central', 'main', 'grand', 'old', 'new', 'north', 'south', 'east', 'west', 'northern', 'southern', 'eastern', 'western', 'military', 'naval', 'supreme', 'general', 'olympic',
  'olimpico', 'stadium', 'estadio', 'arena', 'palace', 'palacio', 'airport', 'aeropuerto', 'airbase', 'base', 'port', 'puerto', 'square', 'plaza',
  'bridge', 'puente', 'tower', 'theatre', 'theater', 'teatro', 'museum', 'museo', 'cathedral', 'catedral', 'mosque', 'church', 'market', 'mercado',
  'bazaar', 'park', 'parque', 'prison', 'camp', 'refinery', 'terminal', 'dam', 'city', 'hall', 'green', 'zone', 'buildings', 'building', 'house',
  'border', 'crossing', 'district', 'downtown', 'centre', 'center', 'cemetery', 'monument', 'gate', 'road', 'highway', 'line', 'capital',
]);

/** "National Stadium", "Presidential Palace", "Old City": nothing in the name says which. */
export function isGenericName(normalized: string): boolean {
  return normalized.split(/[ -]+/).every((w) => GENERIC.has(w));
}

/** What says which country a point is in and which other towns share a name. */
export interface PlaceWorld { known: KnownPlaces; countries: CountryCollection }
/** Farther than this, two spots of one name are two places. */
const NAMESAKE_KM = 100;

/** Whether the point is in the country, or next to its border or coast. */
function isIn(world: PlaceWorld, code: string, name: string, at: { lat: number; lon: number }): boolean {
  if (world.countries.features.some((f) => f.properties?.ISO_A2 === code)) return countriesAt(world.countries, at.lat, at.lon, 1).has(code);
  // Too small for the world map (Singapore): its city says where it is.
  const spots = spotsOf(world.known, name);
  return !spots.length || spots.some((s) => haversineKm(at.lat, at.lon, s[1], s[2]) <= NAMESAKE_KM);
}

/** A map this narrow (degrees of longitude) is about one region. */
const REGION_DEG = 40;
/** The namesake everybody means has at least this many times the people of the next one. */
const FAR_LARGER = 5;

interface Home { country?: string; map?: { bounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number } } }

/** Another tracker's place: no other town has its name, or it is the one this tracker's map is about, or by far the largest. */
function meansThisPlace(world: PlaceWorld, e: GazetteerEntry, home: Home): boolean {
  const spots = spotsOf(world.known, e.normalized);
  const isHere = (s: (typeof spots)[number]) => haversineKm(e.lat, e.lon, s[1], s[2]) <= NAMESAKE_KM;
  if (spots.every(isHere) && !world.known.common.includes(placeKey(e.normalized))) return true;
  const b = home.map?.bounds;
  if (b && b.lonMax - b.lonMin <= REGION_DEG && e.lon >= b.lonMin && e.lon <= b.lonMax && e.lat >= b.latMin && e.lat <= b.latMax) return true;
  if (home.country && countriesAt(world.countries, e.lat, e.lon).has(home.country)) return true;
  if (!spots.length) return false;
  const size = (list: typeof spots) => Math.max(0, ...list.map((s) => s[3] ?? 0));
  return size(spots.filter(isHere)) >= FAR_LARGER * Math.max(0.2, size(spots.filter((s) => !isHere(s))));
}

let countryNames: Set<string> | null = null;
export function isCountryName(normalized: string): boolean {
  if (!countryNames) {
    countryNames = new Set<string>();
    for (const [code, name] of Object.entries(COUNTRY_NAMES)) {
      countryNames.add(normalizeName(name));
      for (const a of COUNTRY_ALIASES[code] ?? []) countryNames.add(normalizeName(a));
    }
    for (const name of EXTRA_COUNTRY_NAMES) countryNames.add(normalizeName(name));
  }
  return countryNames.has(normalized);
}

/**
 * The places other trackers map whose name means one place only: every
 * point of that name lies within 0.5°, and the name is not a country. Built
 * once from every tracker's map points (`buildGazetteer` input).
 */
export function sharedPlaces(gz: Gazetteer): GazetteerEntry[] {
  const byName = new Map<string, GazetteerEntry[]>();
  for (const e of gz.entries) {
    if (e.kind === 'country' || isCountryName(e.normalized) || isGenericName(e.normalized)) continue;
    const list = byName.get(e.normalized);
    if (list) list.push(e); else byName.set(e.normalized, [e]);
  }
  const out: GazetteerEntry[] = [];
  for (const list of byName.values()) {
    const [first] = list;
    if (list.every((e) => Math.abs(e.lat - first.lat) < 0.5 && Math.abs(e.lon - first.lon) < 0.5)) {
      out.push({ ...first, trackers: [...new Set(list.flatMap((e) => e.trackers))] });
    }
  }
  return out;
}

/**
 * The places one tracker's events can be placed at: its own map-point names
 * and city/state at map.center, then `shared` places (other trackers').
 */
export function trackerGazetteer(
  tracker: { slug: string; country?: string; city?: string; state?: string; map?: { center?: { lat: number; lon: number } } & Home['map'] },
  points: readonly { label: string; lat: number; lon: number }[],
  shared: readonly GazetteerEntry[] = [],
  world?: PlaceWorld,
): Gazetteer {
  const gz = buildGazetteer([{ slug: tracker.slug, city: tracker.city, state: tracker.state, map: tracker.map, points: [...points] }]);
  const own = gz.entries.filter((e) => e.kind !== 'country' && e.trackers.includes(tracker.slug));
  const ownNames = new Set(own.map((e) => e.normalized));
  return { ...gz, entries: [...own, ...shared.filter((e) => !ownNames.has(e.normalized) && (!world || meansThisPlace(world, e, tracker)))] };
}

/** Codes of the countries a text names, in whatever role ("Iraq's Basra", "BTS in Singapore"). */
export function countriesNamed(text: string): Set<string> {
  const words = normalizeName(text).split(/[^\p{L}\p{N}'-]+/u).map((w) => w.replace(/'s?$/, '')).filter(Boolean);
  const out = new Set<string>();
  // "us" is a word before it is a country.
  for (let i = 0; i < words.length; i++) for (const n of [4, 3, 2, 1]) {
    const name = words.slice(i, i + n).join(' ');
    const code = name.length >= 3 ? countryCode(name) : undefined;
    if (code) { out.add(code); break; }
  }
  return out;
}

/**
 * The whole gazetteer as one tracker may read it: its own places, every
 * country, and other trackers' places only when the name means that place, or
 * `text` names the country it is in. The videos use it (video/src/formats):
 * on 2026-12-25 a bombing in Bara, Pakistan, was shown on Sudan because only
 * sudan-conflict maps a Bara.
 */
export function gazetteerFor(gz: Gazetteer, world: PlaceWorld): (tracker: { slug: string } & Home, text?: string) => Gazetteer {
  const shared = sharedPlaces(gz);
  const byTracker = new Map<string, { own: GazetteerEntry[]; meant: GazetteerEntry[]; doubtful: GazetteerEntry[] }>();
  const at = new Map<GazetteerEntry, Set<string>>();
  const holds = (e: GazetteerEntry, named: Set<string>) => {
    if (!at.has(e)) at.set(e, countriesAt(world.countries, e.lat, e.lon));
    return [...at.get(e)!].some((c) => named.has(c));
  };
  return (tracker, text) => {
    let known = byTracker.get(tracker.slug);
    if (!known) {
      const own = gz.entries.filter((e) => e.kind === 'country' || e.trackers.includes(tracker.slug));
      const ownNames = new Set(own.map((e) => e.normalized));
      const meant = shared.filter((e) => !ownNames.has(e.normalized) && meansThisPlace(world, e, tracker));
      const taken = new Set([...ownNames, ...meant.map((e) => e.normalized)]);
      // A sea has one name wherever each tracker put its mark; the first will do.
      for (const e of gz.entries) if (/ (?:sea|ocean|strait)$/.test(e.normalized) && !taken.has(e.normalized)) { meant.push(e); taken.add(e.normalized); }
      byTracker.set(tracker.slug, (known = { own, meant, doubtful: gz.entries.filter((e) => e.kind !== 'country' && !taken.has(e.normalized) && !isCountryName(e.normalized) && !isGenericName(e.normalized)) }));
    }
    const named = text ? countriesNamed(text) : new Set<string>();
    const hay = text ? normalizeName(text) : '';
    return { ...gz, entries: [...known.own, ...known.meant, ...(named.size ? known.doubtful.filter((e) => hay.includes(e.normalized) && holds(e, named)) : [])] };
  };
}

interface Match { entry: GazetteerEntry; start: number; end: number }

function wordMatches(hay: string, needle: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let i = hay.indexOf(needle);
  while (i !== -1) {
    const before = i === 0 ? ' ' : hay[i - 1];
    const after = i + needle.length >= hay.length ? ' ' : hay[i + needle.length];
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) out.push({ start: i, end: i + needle.length });
    i = hay.indexOf(needle, i + 1);
  }
  return out;
}

/**
 * The part of a title that can say where: no "Day 782:" prefix, and no
 * attribution ("…, Jerusalem Post reports", "according to Al Jazeera"),
 * whose outlet names are often places.
 */
export function placeText(title: string): string {
  let s = title.replace(/^\s*(day|día|dia|jour)\s+\d+\s*[:—–-]\s*/i, '');
  s = s.replace(/[,;]?\s+(?:according to|per|via|citing|según|segun)\s+[^,;]+$/i, '');
  for (let i = 0; i < 2; i++) {
    s = s.replace(/[,;]\s*[^,;]{2,80}?\s+(?:reports?|reported|says|said|writes|notes|adds|informa|reporta)\b[^,;]*$/i, '');
  }
  return s.trim();
}

/**
 * Where the title says the event happened, among `gz`'s places, or null.
 * Longer names win over the shorter names inside them ("Tres Ríos, Culiacán"
 * over "Culiacán"); among accepted mentions a locative one wins.
 */
export function placeInTitle(title: string, gz: Gazetteer, world?: PlaceWorld): { entry: GazetteerEntry; name: string } | null {
  const hay = withoutPartyNames(normalizeName(placeText(title)));
  if (hay.length < MIN_NAME_LENGTH) return null;
  const matches: Match[] = [];
  for (const entry of gz.entries) {
    if (isCountryName(entry.normalized) || WATERS.test(entry.normalized)) continue;
    for (const alias of new Set([entry.normalized, ...entry.aliases.map(normalizeName)])) {
      if (alias.length < MIN_NAME_LENGTH || GAZETTEER_STOPWORDS.has(alias) || COMMON_WORDS.has(alias) || isCountryName(alias)) continue;
      for (const m of wordMatches(hay, alias)) matches.push({ entry, ...m });
    }
  }
  // Drop a mention inside a longer one.
  const kept = matches.filter((m) => !matches.some((o) => o !== m && o.start <= m.start && o.end >= m.end && o.end - o.start > m.end - m.start));
  const said = world ? countriesSaid(hay) : [];
  let best: { m: Match; score: number } | null = null;
  for (const m of kept) {
    const before = hay.slice(0, m.start).trim().split(' ').filter(Boolean);
    const after = hay.slice(m.end).trim().split(' ').filter(Boolean);
    if (after[0] && (SPEECH.has(after[0]) || ADJECTIVE_OF.has(after[0]))) continue;
    if (!saysWhere(before)) continue;
    if (world && said.length && !said.some((c) => isIn(world, c.code, c.name, m.entry))) continue;
    // "Presidential Palace in Aden": the city says which palace.
    const score = (isGenericName(m.entry.normalized) ? 0 : 100) + (m.end - m.start) - m.start / 1000;
    if (!best || score > best.score) best = { m, score };
  }
  if (!best) return null;
  // "in La Plata" matched "Plata" (buildGazetteer drops a leading article): show it whole.
  const prev = hay.slice(0, best.m.start).trim().split(' ').pop() ?? '';
  const article = ARTICLES.has(prev) && !normalizeName(best.m.entry.name).startsWith(`${prev} `);
  return { entry: best.m.entry, name: article ? `${prev[0].toUpperCase()}${prev.slice(1)} ${best.m.entry.name}` : best.m.entry.name };
}

/** The countries the title sets the event in: "…at National Stadium in Singapore". */
function countriesSaid(hay: string): { code: string; name: string }[] {
  const words = hay.split(' ').filter(Boolean);
  const out: { code: string; name: string }[] = [];
  for (let i = 1; i < words.length; i++) {
    if (words[i - 1] !== 'in' && words[i - 1] !== 'en') continue;
    for (const n of [3, 2, 1]) {
      const name = words.slice(i, i + n).join(' ').replace(/'s?$/, '');
      const next = words[i + n];
      const code = countryCode(name);
      if (code && !(next && ADJECTIVE_OF.has(next))) { out.push({ code, name }); break; }
    }
  }
  return out;
}

/** Whether the words before a place make it the place of the event. */
function saysWhere(before: string[]): boolean {
  for (let k = before.length - 1, skipped = 0; k >= 0 && skipped <= 2; k--) {
    const w = before[k];
    if (LOCATIVE.has(w) || ATTACK.has(w)) return true;
    if ((w === 'of' || w === 'de') && k > 0 && OF_HEADS.has(before[k - 1])) return true;
    if (!MODIFIERS.has(w)) return false;
    skipped++;
  }
  return false;
}

/**
 * What a headline is about, in the order it is asked. `cat` is read in a
 * category's id and English label, `says` in the event's title and type.
 */
const SUBJECTS: { cat: RegExp; says: RegExp }[] = [
  { cat: /\b(shipping|ships?|maritime|naval|piracy|vessels?)\b/, says: /\b(shipping|ships?|tankers?|supertankers?|vessels?|carriers?|seafarers?|maritime|piracy|pirates?|sailors?)\b/ },
  { cat: /\b(energy|oil|refiner(y|ies)|gas)\b/, says: /\b(oil|crude|brent|refiner(y|ies)|gas|lng|pipelines?|power (plant|station|grid|substation)s?|blackouts?)\b/ },
  { cat: /\b(humanitarian|civilians?)\b/, says: /\b(humanitarian|civilians?|aid|famine|hospitals?|children|refugees?|displaced)\b/ },
  { cat: /\b(diplomatic|diplomacy|political|politics|governance)\b/, says: /\b(diplomatic|diplomacy|political|politics|talks|summit|elections?|parliament|ministers?|treaty|mediators?)\b/ },
];
/** A category of attacks or armies has a side, whatever else its name says. */
const SIDED: readonly CategoryFamily[] = ['kinetic', 'military', 'front'];
const wordsOf = (...parts: string[]) => parts.join(' ').toLowerCase().replace(/[-_/]+/g, ' ');

/**
 * The topic's own category an event belongs to, or none. A tanker on a mine in
 * Hormuz goes with shipping, where a reader who picks "Shipping" looks for it;
 * all of them used to be "Placed by headline", which says how the point was
 * made and not what happened. Only when one category answers: a strike in a
 * topic with one category for each side needs to know whose it was.
 */
export function categoryOfEvent(event: { title: string; type?: string }, categories: readonly MapCategoryDef[]): string | undefined {
  const text = wordsOf(event.title, event.type ?? '');
  for (const { cat, says } of SUBJECTS) {
    if (!says.test(text)) continue;
    const own = categories.filter((c) => cat.test(wordsOf(c.id, c.label)) && !SIDED.includes(c.family ?? categoryFamily(c.id, c.label)));
    if (own.length === 1) return own[0].id;
  }
  return undefined;
}

function eventTier(ev: FlatEvent): 1 | 2 | 3 | 4 {
  const tiers = (ev.sources ?? []).map((s) => s.tier).filter((t): t is 1 | 2 | 3 | 4 => t === 1 || t === 2 || t === 3 || t === 4);
  return tiers.length ? (Math.min(...tiers) as 1 | 2 | 3 | 4) : 4;
}

/**
 * The events of the last `days` days (relative to `now`) without a point of
 * their own, placed from their titles. Newest first, at most `max`.
 */
export function placeEvents(input: {
  events: readonly FlatEvent[];
  points: readonly { id: string; lat: number; lon: number; date?: string }[];
  lines?: readonly { id: string }[];
  gazetteer: Gazetteer;
  world?: PlaceWorld;
  now: Date;
  /** The topic's map categories: a placed event joins the one it belongs to. */
  categories?: readonly MapCategoryDef[];
  days?: number;
  max?: number;
}): EventPlace[] {
  const { events, points, lines = [], gazetteer, now } = input;
  const days = input.days ?? EVENT_PLACES_DAYS;
  const max = input.max ?? EVENT_PLACES_MAX;
  if (!gazetteer.entries.length) return [];
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  const own = new Set<string>([...points.map((p) => p.id), ...lines.map((l) => l.id)]);
  const pointsByDay = new Map<string, { lat: number; lon: number }[]>();
  for (const p of points) {
    if (!p.date) continue;
    const list = pointsByDay.get(p.date);
    if (list) list.push(p); else pointsByDay.set(p.date, [p]);
  }
  const out: EventPlace[] = [];
  const recent = events
    .filter((e) => e.resolvedDate >= since && e.resolvedDate <= today && !own.has(e.id))
    .sort((a, b) => b.resolvedDate.localeCompare(a.resolvedDate));
  for (const ev of recent) {
    if (out.length >= max) break;
    const found = placeInTitle(ev.title, gazetteer, input.world);
    if (!found) continue;
    const { entry } = found;
    const sameDay = pointsByDay.get(ev.resolvedDate) ?? [];
    if (sameDay.some((p) => Math.abs(p.lat - entry.lat) < SAME_PLACE_DEG && Math.abs(p.lon - entry.lon) < SAME_PLACE_DEG)) continue;
    const cat = categoryOfEvent(ev, input.categories ?? []);
    out.push({ id: ev.id, lat: entry.lat, lon: entry.lon, place: found.name, date: ev.resolvedDate, tier: eventTier(ev), ...(cat ? { cat } : {}) });
  }
  return out;
}
