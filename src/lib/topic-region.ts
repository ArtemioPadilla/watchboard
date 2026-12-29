/**
 * topic-region.ts — the countries a topic is about, outlined on its share
 * card (topic-og-card.ts). The card's map was centred on the right place and
 * nothing said which one it was (a reader, 28 Dec 2026). Pure.
 */
import { OG_HEIGHT, OG_LEFT_PANEL_END, OG_WIDTH, type MapWindow } from './og-card';

/** Rings per country (ISO 3166-1 alpha-2), each `[lon, lat, lon, lat, …]`: src/data/country-shapes.json. */
export type CountryShapes = Record<string, number[][]>;

const EU = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' ');

/**
 * Topics about more than their own `country`, or whose country is only where
 * they are filed. `geoSecondary` is not used: for Ukraine it names Russia, and
 * an outline round both says nothing.
 */
const REGIONS: Record<string, string[]> = {
  'afghanistan-pakistan-war': ['AF', 'PK'],
  brics: 'BR RU IN CN ZA EG ET IR AE ID'.split(' '),
  'europe-climate-crisis-2026': 'ES FR IT PT GR RO'.split(' '),
  'european-union': EU,
  'horn-of-africa-drought': 'ET SO KE DJ ER'.split(' '),
  'india-pakistan-conflict': ['IN', 'PK'],
  'israel-palestine': ['IL', 'PS'],
  'lebanon-war-2026': ['LB', 'IL'],
  'mecca-defense-pact': ['SA', 'PK', 'TR'],
  'mexico-us-conflict': ['MX', 'US'],
  'nato-airspace-incursions': 'PL RO EE LV LT DE'.split(' '),
  'sahel-insurgency': ['ML', 'BF', 'NE'],
  'thailand-cambodia-border-war': ['TH', 'KH'],
  'usmca-trade-rupture': ['US', 'CA', 'MX'],
  'world-cup-2026': ['US', 'CA', 'MX'],
  // Of a continent or the whole world: one country outlined would be wrong.
  bts: [],
  'shield-of-the-americas': [],
  'southeast-asia-escalation': [],
  'super-el-nino-2026': [],
  'usa-latam-interventions': [],
  'world-war-1': [],
  'world-war-2': [],
};

export function topicCountries(t: { slug: string; country?: string }): string[] {
  return REGIONS[t.slug] ?? (t.country ? [t.country.toUpperCase()] : []);
}

/** The outline has to be seen on a dark blue map, whatever the topic's colour: part of the way to white. */
export function outlineColor(hex: string | undefined): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? '');
  const rgb = m ? m.slice(1).map((x) => parseInt(x, 16)) : [88, 166, 255];
  return `#${rgb.map((c) => Math.round(c + (255 - c) * 0.35).toString(16).padStart(2, '0')).join('')}`;
}

/** A country that covers less than a square this wide gets a ring round it: Israel is tall, and still easy to miss. */
const SMALL_PX = 58;

/** An SVG the size of the card with the outlines where `win` puts them; null when there is nothing to draw. */
export function regionOverlay(countries: readonly string[], shapes: CountryShapes, win: MapWindow, color: string | undefined): string | null {
  const middle = win.lonLeft + (OG_WIDTH / 2) * win.degPerPx;
  let d = '';
  const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const iso of countries) for (const ring of shapes[iso] ?? []) {
    // The whole ring moves together to the turn of the earth nearest the card's middle.
    const turn = 360 * Math.round((middle - ring[0]) / 360);
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < ring.length; i += 2) pts.push([(ring[i] + turn - win.lonLeft) / win.degPerPx, (win.latTop - ring[i + 1]) / win.degPerPx]);
    if (pts.every(([x]) => x < 0) || pts.every(([x]) => x > OG_WIDTH) || pts.every(([, y]) => y < 0) || pts.every(([, y]) => y > OG_HEIGHT)) continue;
    d += pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('') + 'Z';
    for (const [x, y] of pts) Object.assign(box, { x0: Math.min(box.x0, x), x1: Math.max(box.x1, x), y0: Math.min(box.y0, y), y1: Math.max(box.y1, y) });
  }
  if (!d) return null;
  const c = outlineColor(color);
  const [w, h] = [box.x1 - box.x0, box.y1 - box.y0];
  const small = Math.sqrt(w * h) < SMALL_PX
    ? `<circle cx="${((box.x0 + box.x1) / 2).toFixed(1)}" cy="${((box.y0 + box.y1) / 2).toFixed(1)}" r="${(Math.max(w, h) / 2 + 16).toFixed(1)}" fill="none" stroke="${c}" stroke-width="3"/>` : '';
  // Nothing behind the panel's words.
  const clip = `<clipPath id="map"><rect x="${OG_LEFT_PANEL_END}" width="${OG_WIDTH - OG_LEFT_PANEL_END}" height="${OG_HEIGHT}"/></clipPath>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}">${clip}<g clip-path="url(#map)"><path d="${d}" fill="${c}" fill-opacity=".3" stroke="${c}" stroke-width="3" stroke-linejoin="round"/>${small}</g></svg>`;
}
