/**
 * place-check.ts — whether a map point stands where its own label says
 * (step 3.2). On 2026-12-24 Sarf Umra was drawn 371 km from Sarf Umra, Aden's
 * palace in Khartoum and one Sudanese town three times with three armies in
 * control. No network: names come from GeoNames (src/data/known-places.json)
 * and borders from public/geo/countries-110m.json.
 *
 * Three findings, on points and on the two ends of a "Bara → Kosti" line:
 *  - far: the place the label names is known in this country and none
 *    of its namesakes is within FAR_KM. A neighbourhood
 *    ("Miraflores, La Paz") passes when its city is near.
 *  - country: "Spa, Belgium" is outside Belgium.
 *  - twin: two points of the tracker name one place and are FAR_KM apart.
 *
 * What a person looked at and found right goes to src/data/reviewed-places.json,
 * as a place (its true spot) or as a point (with the reason). A village GeoNames does not know is not checked.
 */
import { countriesAt } from '../../src/lib/country-at.js';
import { haversineKm } from '../../src/lib/dossier.js';
import { GAZETTEER_STOPWORDS } from '../../src/lib/gazetteer.js';
import { countryCode, spotsOf, type KnownPlaces, type KnownSpot } from '../../src/lib/known-places.js';
import type { CountryCollection } from '../../src/lib/tracker-static-map.js';
import { bareName, labelEnds, labelPlaces } from './place-names.js';

/** Farther than this from every place of its name, a point is on another town. */
export const FAR_KM = 25;
/** A city's airport, by the city's name. */
const AIRPORT_KM = 60;
/** A village this far away is a namesake, unless it is a big city. */
const NAMESAKE_KM = 400;
/** Water, islands and ranges are not in one spot. */
const WIDE = /\b(?:strait|gulf|sea|ocean|bay|island|islands|river|valley|mountains|hills|desert|front)\b/;
/** What surrounds a neighbourhood: its city may be this far. */
const AROUND_KM = 40;
/** How far off a coast or border a country's own sites still are, in degrees. */
const OFFSHORE_DEG = 2;

export interface PlacedItem { id: string; label: string; lat: number; lon: number }
export interface PlacedLine { id: string; label: string; from: readonly number[]; to: readonly number[] }
export interface PlaceIssue { id: string; kind: 'far' | 'country' | 'twin'; km?: number; message: string }
export interface PlaceWorld { known: KnownPlaces; countries: CountryCollection }

const sets = new WeakMap<KnownPlaces, Record<'regions' | 'common', Set<string>>>();
function listed(known: KnownPlaces, list: 'regions' | 'common', name: string): boolean {
  let s = sets.get(known);
  if (!s) sets.set(known, (s = { regions: new Set(known.regions), common: new Set(known.common) }));
  return s[list].has(name);
}

function lookup(known: KnownPlaces, name: string): KnownSpot[] {
  // Near which of forty towns called Concordia it stands says nothing.
  const spots = (n: string) => (listed(known, 'common', n) ? [] : spotsOf(known, n));
  const whole = spots(name);
  return whole.length ? whole : spots(bareName(name));
}

const reach = (label: string): number => (/\bairport\b/i.test(label) ? AIRPORT_KM : FAR_KM);

function checkOne(item: PlacedItem, home: string | undefined, w: PlaceWorld): Omit<PlaceIssue, 'id'> | null {
  const { subject, within, after } = labelPlaces(item.label);
  const km = (s: KnownSpot) => haversineKm(item.lat, item.lon, s[1], s[2]);
  const named = within.flatMap((n) => countryCode(n) ?? []).filter((c) => w.countries.features.some((f) => f.properties?.ISO_A2 === c));
  const around = countriesAt(w.countries, item.lat, item.lon, OFFSHORE_DEG);
  if (named.length && !named.some((c) => around.has(c))) return { kind: 'country', message: `its label says ${named.join(', ')}, and the point is outside it` };

  const here = countriesAt(w.countries, item.lat, item.lon);
  if (home) here.add(home);
  const far = reach(item.label);
  let worst: { km: number; message: string } | null = null;
  for (const name of subject) {
    if (countryCode(name)) return null;
    const spots = lookup(w.known, name);
    if (!spots.length) continue;
    const near = spots.reduce((a, b) => (km(b) < km(a) ? b : a));
    if (km(near) <= far) return null;
    // A state, not the village called like it.
    if (listed(w.known, 'regions', name) && !spots.some((s) => s[3] && here.has(s[0]))) return null;
    if (!spots.some((s) => here.has(s[0]) && (s[3] || km(s) <= NAMESAKE_KM))) continue;
    if (!worst || km(near) < worst.km) worst = { km: km(near), message: `${Math.round(km(near))} km from the nearest "${name}", at ${near[1]}, ${near[2]} (${near[0]})` };
  }
  if (!worst || [...within, ...after].some((name) => !countryCode(name) && spotsOf(w.known, name).some((s) => km(s) <= AROUND_KM))) return null;
  return { kind: 'far', km: Math.round(worst.km), message: worst.message };
}

export function checkPlaces(input: { points: readonly PlacedItem[]; lines?: readonly PlacedLine[]; country?: string; exceptions?: Record<string, string> }, w: PlaceWorld): PlaceIssue[] {
  const { points, lines = [], country, exceptions = {} } = input;
  const out: PlaceIssue[] = [];
  const add = (id: string, issue: Omit<PlaceIssue, 'id'> | null) => {
    if (issue && !Object.hasOwn(exceptions, id)) out.push({ id, ...issue });
  };
  const first = new Map<string, PlacedItem>();
  for (const p of points) {
    const issue = checkOne(p, country, w);
    add(p.id, issue);
    const { subject, within, after } = labelPlaces(p.label);
    const name = subject.length === 1 ? bareName(subject[0]) : '';
    // "AFRICOM Strike — Saacow" is no place; a label that is only a name is one, known or not.
    const isPlace = !within.length && !after.length || lookup(w.known, name).length > 0;
    if (issue || !name || !isPlace || countryCode(name) || listed(w.known, 'regions', name) || GAZETTEER_STOPWORDS.has(name) || WIDE.test(name)) continue;
    const twin = first.get(name);
    if (!twin) { first.set(name, p); continue; }
    const km = haversineKm(p.lat, p.lon, twin.lat, twin.lon);
    if (km > reach(p.label + twin.label)) add(p.id, { kind: 'twin', km: Math.round(km), message: `${Math.round(km)} km from "${twin.id}", which names the same place` });
  }
  for (const l of lines) {
    const ends = labelEnds(l.label);
    if (!ends) continue;
    for (const [end, name] of [[l.from, ends.from], [l.to, ends.to]] as const) {
      add(l.id, checkOne({ id: l.id, label: name, lon: end[0], lat: end[1] }, country, w));
    }
  }
  return out;
}
