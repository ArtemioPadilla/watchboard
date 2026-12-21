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
 * Places come from the tracker's own map (its map-point names, its city and
 * state at map.center) and from other trackers' map points whose name means
 * one place only (`sharedPlaces`); never a country centroid.
 *
 * The marker is drawn in its own category, never in a tracker category the
 * event was not filed under, and its card says the place came from the title.
 */
import { buildGazetteer, normalizeName, withoutPartyNames, MIN_NAME_LENGTH, GAZETTEER_STOPWORDS, COMMON_WORDS, type Gazetteer, type GazetteerEntry } from './gazetteer';
import { COUNTRY_ALIASES, COUNTRY_NAMES } from './country-names';
import type { FlatEvent } from './timeline-utils';
import type { EventPlaceRecord } from './event-places-view';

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
    if (e.kind === 'country' || isCountryName(e.normalized)) continue;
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
  tracker: { slug: string; city?: string; state?: string; map?: { center?: { lat: number; lon: number } } },
  points: readonly { label: string; lat: number; lon: number }[],
  shared: readonly GazetteerEntry[] = [],
): Gazetteer {
  const gz = buildGazetteer([{ slug: tracker.slug, city: tracker.city, state: tracker.state, map: tracker.map, points: [...points] }]);
  const own = gz.entries.filter((e) => e.kind !== 'country' && e.trackers.includes(tracker.slug));
  const ownNames = new Set(own.map((e) => e.normalized));
  return { ...gz, entries: [...own, ...shared.filter((e) => !ownNames.has(e.normalized))] };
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
export function placeInTitle(title: string, gz: Gazetteer): { entry: GazetteerEntry; name: string } | null {
  const hay = withoutPartyNames(normalizeName(placeText(title)));
  if (hay.length < MIN_NAME_LENGTH) return null;
  const matches: Match[] = [];
  for (const entry of gz.entries) {
    if (isCountryName(entry.normalized)) continue;
    for (const alias of new Set([entry.normalized, ...entry.aliases.map(normalizeName)])) {
      if (alias.length < MIN_NAME_LENGTH || GAZETTEER_STOPWORDS.has(alias) || COMMON_WORDS.has(alias) || isCountryName(alias)) continue;
      for (const m of wordMatches(hay, alias)) matches.push({ entry, ...m });
    }
  }
  // Drop a mention inside a longer one.
  const kept = matches.filter((m) => !matches.some((o) => o !== m && o.start <= m.start && o.end >= m.end && o.end - o.start > m.end - m.start));
  let best: { m: Match; score: number } | null = null;
  for (const m of kept) {
    const before = hay.slice(0, m.start).trim().split(' ').filter(Boolean);
    const after = hay.slice(m.end).trim().split(' ').filter(Boolean);
    if (after[0] && (SPEECH.has(after[0]) || ADJECTIVE_OF.has(after[0]))) continue;
    if (!saysWhere(before)) continue;
    const score = (m.end - m.start) - m.start / 1000;
    if (!best || score > best.score) best = { m, score };
  }
  if (!best) return null;
  // "in La Plata" matched "Plata" (buildGazetteer drops a leading article): show it whole.
  const prev = hay.slice(0, best.m.start).trim().split(' ').pop() ?? '';
  const article = ARTICLES.has(prev) && !normalizeName(best.m.entry.name).startsWith(`${prev} `);
  return { entry: best.m.entry, name: article ? `${prev[0].toUpperCase()}${prev.slice(1)} ${best.m.entry.name}` : best.m.entry.name };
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
  now: Date;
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
    const found = placeInTitle(ev.title, gazetteer);
    if (!found) continue;
    const { entry } = found;
    const sameDay = pointsByDay.get(ev.resolvedDate) ?? [];
    if (sameDay.some((p) => Math.abs(p.lat - entry.lat) < SAME_PLACE_DEG && Math.abs(p.lon - entry.lon) < SAME_PLACE_DEG)) continue;
    out.push({ id: ev.id, lat: entry.lat, lon: entry.lon, place: found.name, date: ev.resolvedDate, tier: eventTier(ev) });
  }
  return out;
}
