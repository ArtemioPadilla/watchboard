import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildGazetteer, normalizeName } from './gazetteer';
import { withReviewed } from './known-places';
import { categoryOfEvent, isCountryName, isGenericName, placeEvents, placeInTitle, placeText, sharedPlaces, trackerGazetteer } from './event-places';
import { withEventPlaces, isApprox, EVENT_PLACE_CATEGORY } from './event-places-view';
import type { FlatEvent } from './timeline-utils';

const ukraine = trackerGazetteer(
  { slug: 'ukraine-war' },
  [
    { label: 'Kyiv', lat: 50.45, lon: 30.52 },
    { label: 'Zaporizhzhia — Strike (Day 12)', lat: 47.84, lon: 35.14 },
    { label: 'Black Sea', lat: 43.4, lon: 34.0 },
    { label: 'Ukraine', lat: 49, lon: 31 },
  ],
);
const where = (title: string) => placeInTitle(title, ukraine)?.name ?? null;

describe('placeInTitle', () => {
  it('takes a place after a locative, an attack word or "west of"', () => {
    expect(where('Car bomb in central Kyiv kills four')).toBe('Kyiv');
    expect(where('Russia strikes Kyiv days after the meeting')).toBe('Kyiv');
    expect(where('Bombardments of Zaporizhzhia wound at least nine people')).toBe('Zaporizhzhia');
  });

  it('never takes the speaker, a bare mention, a country or an adjective', () => {
    expect(where('Kyiv says it has no intention of extending the war')).toBeNull();
    expect(where('Russia warns it will respond if Kyiv keeps striking')).toBeNull();
    expect(where('Fighting continues in Ukraine')).toBeNull();
    expect(where('US urges progress on Kyiv peace plan')).toBeNull();
  });

  it('cuts the attribution before looking ("…, Jerusalem Post reports")', () => {
    expect(placeText('Ben-Gvir accuses the government of hiding attacks, Jerusalem Post reports')).toBe('Ben-Gvir accuses the government of hiding attacks');
    expect(placeText('Day 782: Man shot dead in Escuinapa')).toBe('Man shot dead in Escuinapa');
    expect(placeText('Strike near the port, according to Al Jazeera')).toBe('Strike near the port');
  });

  it('prefers the longer name and shows a dropped article', () => {
    const gz = trackerGazetteer({ slug: 'x' }, [
      { label: 'Culiacán', lat: 24.8, lon: -107.4 },
      { label: 'Tres Ríos, Culiacán', lat: 24.81, lon: -107.38 },
      { label: 'La Plata', lat: -34.92, lon: -57.95 },
    ]);
    expect(placeInTitle('Gunmen storm restaurant in Tres Ríos, Culiacán', gz)?.name).toBe('Tres Ríos, Culiacán');
    expect(placeInTitle('BTS close their run in La Plata', gz)?.name).toBe('La Plata');
  });
});

describe('a namesake is not the place (step 3.2)', () => {
  const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
  const world = { known: withReviewed(read('src/data/known-places.json'), read('src/data/reviewed-places.json')), countries: read('public/geo/countries-110m.json') };
  const shared = sharedPlaces(buildGazetteer([
    { slug: 'chile', points: [{ label: 'National Stadium', lat: -33.46, lon: -70.61 }, { label: 'Valencia', lat: 10.16, lon: -68.0 }] },
    { slug: 'sudan', points: [{ label: 'Presidential Palace', lat: 15.6, lon: 32.54 }, { label: 'Port Sudan', lat: 19.62, lon: 37.22 }] },
    { slug: 'japan', points: [{ label: 'Tokyo', lat: 35.69, lon: 139.69 }] },
  ]));
  const at = (tracker: Parameters<typeof trackerGazetteer>[0], points: Parameters<typeof trackerGazetteer>[1], title: string) =>
    placeInTitle(title, trackerGazetteer(tracker, points, shared, world), world)?.name ?? null;

  it('does not draw a stadium or a palace of another city', () => {
    expect(at({ slug: 'bts', country: 'KR' }, [], 'BTS open four-night Singapore run at the National Stadium')).toBeNull();
    expect(at({ slug: 'yemen', country: 'YE' }, [{ label: 'Aden', lat: 12.79, lon: 45.02 }], 'Houthi Missiles Strike Presidential Palace in Aden, Killing Five')).toBe('Aden');
    expect(at({ slug: 'yemen', country: 'YE' }, [{ label: 'Presidential Palace', lat: 15.35, lon: 44.2 }, { label: 'Aden', lat: 12.79, lon: 45.02 }], 'Strike on Presidential Palace in Aden')).toBe('Aden');
  });

  it('refuses a place outside the country the title names', () => {
    expect(at({ slug: 'x' }, [], 'Fire near Port Sudan')).toBe('Port Sudan');
    expect(at({ slug: 'x' }, [], 'Concert in Valencia')).toBeNull();
    expect(at({ slug: 'x', country: 'VE' }, [], 'Concert in Valencia')).toBe('Valencia');
    expect(at({ slug: 'x' }, [], 'Tournament in Singapore ends as fans march in Tokyo')).toBeNull();
    expect(at({ slug: 'x' }, [], 'Meeting in Tokyo ends')).toBe('Tokyo');
  });

  it('never makes one spot of a whole sea', () => {
    expect(at({ slug: 'yemen' }, [{ label: 'Red Sea', lat: 14.5, lon: 42.5 }], 'Houthis hit tanker off key Saudi oil terminal in Red Sea, TradeWinds News reports')).toBeNull();
    expect(isGenericName('presidential palace')).toBe(true);
    expect(isGenericName('port sudan')).toBe(false);
  });
});

describe('sharedPlaces', () => {
  it('keeps a name that means one place and drops one that means two', () => {
    const gz = buildGazetteer([
      { slug: 'a', points: [{ label: 'Abuja', lat: 9.07, lon: 7.4 }, { label: 'Georgia', lat: 32.6, lon: -83.4 }] },
      { slug: 'b', points: [{ label: 'Abuja', lat: 9.1, lon: 7.45 }, { label: 'Springfield', lat: 39.8, lon: -89.6 }] },
      { slug: 'c', points: [{ label: 'Springfield', lat: 37.2, lon: -93.3 }] },
    ]);
    const names = sharedPlaces(gz).map((e) => e.normalized);
    expect(names).toContain('abuja');
    expect(names).not.toContain('springfield');
    expect(names).not.toContain('georgia');
  });
});

describe('isCountryName', () => {
  it('covers every country on the site world map', () => {
    const world = JSON.parse(readFileSync('public/geo/countries-110m.json', 'utf8')) as { features: { properties: { NAME: string } }[] };
    const missing = world.features.map((f) => f.properties.NAME).filter((n) => !isCountryName(normalizeName(n)));
    expect(missing).toEqual([]);
  });
});

describe('placeEvents', () => {
  const ev = (id: string, resolvedDate: string, title: string, tier = 2): FlatEvent =>
    ({ id, resolvedDate, year: resolvedDate, title, detail: '', type: 'military', sources: [{ name: 's', tier }] } as unknown as FlatEvent);
  const now = new Date('2026-12-21T12:00:00Z');

  it('places recent events without a point of their own, newest first', () => {
    const places = placeEvents({
      events: [
        ev('a', '2026-12-20', 'Russia strikes Kyiv overnight', 1),
        ev('b', '2026-12-19', 'Drone attack in Zaporizhzhia kills two'),
        ev('c', '2026-12-18', 'Car bomb in Kyiv', 3),
        ev('old', '2026-08-01', 'Strike on Kyiv'),
        ev('talk', '2026-12-20', 'Kyiv says talks stalled'),
      ],
      points: [{ id: 'c', lat: 50.45, lon: 30.52, date: '2026-12-18' }],
      gazetteer: ukraine,
      now,
    });
    expect(places.map((p) => p.id)).toEqual(['a', 'b']);
    expect(places[0]).toMatchObject({ place: 'Kyiv', date: '2026-12-20', tier: 1, lat: 50.45 });
  });

  it('skips an event whose place already has a point that day, and a future-dated one', () => {
    const places = placeEvents({
      events: [ev('a', '2026-12-20', 'Russia strikes Kyiv'), ev('f', '2026-12-30', 'Strike on Kyiv')],
      points: [{ id: 'other', lat: 50.5, lon: 30.6, date: '2026-12-20' }],
      gazetteer: ukraine,
      now,
    });
    expect(places).toEqual([]);
  });
});

describe('categoryOfEvent', () => {
  const hormuz = JSON.parse(readFileSync('trackers/hormuz-food-security-crisis/tracker.json', 'utf8')).map.categories;
  const war = JSON.parse(readFileSync('trackers/ukraine-war/tracker.json', 'utf8')).map.categories;
  it.each([
    ['IRGC says three tankers exploded after hitting mines in the Strait of Hormuz', 'shipping', 'shipping-disruption'],
    ['Iran\'s army announces explosions on two oil tankers in the Strait of Hormuz', 'military', 'shipping-disruption'],
    ['Oil heads for roughly 20% November drop as Iran claims new mine strikes in Hormuz', 'economic', 'energy-flashpoint'],
    ['UN reports \'clear progress\' in talks with Iran on a Strait of Hormuz mechanism', 'talks', 'policy-response'],
    ['US F-16 pilot rescued after crash near Strait of Hormuz', 'military', undefined],
  ])('%s → %s', (title, type, cat) => expect(categoryOfEvent({ title, type }, hormuz)).toBe(cat));
  it('never says whose strike it was', () => {
    expect(categoryOfEvent({ title: 'Drone attack on an oil refinery in Ryazan', type: 'strike' }, war)).toBeUndefined();
  });
});

describe('withEventPlaces', () => {
  it('adds the places as points of one extra category, titled from the events', () => {
    const events = [{ id: 'a', title: 'Ataque en Kiev', resolvedDate: '2026-12-20' }] as FlatEvent[];
    const out = withEventPlaces([], [{ id: 'strike', label: 'Strike', color: '#f00' }],
      [{ id: 'a', lat: 1, lon: 2, place: 'Kyiv', date: '2026-12-20', tier: 2 }, { id: 'gone', lat: 0, lon: 0, place: 'X', date: '2026-12-20', tier: 2 }],
      events, 'es');
    expect(out.points).toHaveLength(1);
    expect(out.points[0]).toMatchObject({ id: 'a', cat: EVENT_PLACE_CATEGORY, label: 'Ataque en Kiev', date: '2026-12-20' });
    expect(out.points[0].sub).toContain('Kyiv');
    expect(out.categories.map((c) => c.id)).toEqual(['strike', EVENT_PLACE_CATEGORY]);
  });

  it('files a place under the category it belongs to and marks it approximate, with no extra category', () => {
    const events = [{ id: 'a', title: 'Dos petroleros arden en Ormuz', resolvedDate: '2026-12-23' }] as FlatEvent[];
    const out = withEventPlaces([], [{ id: 'shipping-disruption', label: 'Barcos', color: '#f00' }],
      [{ id: 'a', lat: 26.5, lon: 56.2, place: 'Strait of Hormuz', date: '2026-12-23', tier: 2, cat: 'shipping-disruption' }], events, 'es');
    expect(out.points[0].cat).toBe('shipping-disruption');
    expect(isApprox(out.points[0])).toBe(true);
    expect(out.categories.map((c) => c.id)).toEqual(['shipping-disruption']);
  });

  it('changes nothing without places', () => {
    const out = withEventPlaces([], [{ id: 'strike', label: 'Strike', color: '#f00' }], undefined, [], 'en');
    expect(out.categories).toHaveLength(1);
  });
});
