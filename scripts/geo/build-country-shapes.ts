/**
 * build-country-shapes.ts — writes src/data/country-shapes.json, the country
 * outlines the share cards draw (src/lib/topic-region.ts). Run by hand when
 * the outlines change:
 *
 *   npx tsx scripts/geo/build-country-shapes.ts <ne_50m_admin_0_countries.geojson>
 *
 * Source: Natural Earth 1:50m admin-0, v5.1.2, public domain
 * (nvkelso/natural-earth-vector, geojson/). The 1:110m file the maps use is
 * too coarse here: its coast is ten pixels off the card's, and Palestine has
 * no Gaza in it.
 *
 * One correction: Natural Earth draws Crimea by who controls it, inside
 * Russia. The card says what a country is, so it goes with Ukraine, as in UN
 * General Assembly resolution 68/262.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

type Ring = Array<[number, number]>;
interface Feature { properties: Record<string, string>; geometry: { type: string; coordinates: unknown } }

/** Points nearer than this (degrees) to the last one kept are dropped: a card is never closer than 0.065 a pixel. */
const STEP = 0.1;
/** Pieces smaller than this (square degrees) are left out, unless the country is nothing else. Gaza is 0.03. */
const MIN_AREA = 0.02;
const IN_CRIMEA: [number, number] = [34.2, 45.2];

export const area = (r: Ring): number => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

export function inside([x, y]: [number, number], r: Ring): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, ay] = r[i];
    const [bx, by] = r[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) c = !c;
  }
  return c;
}

/** Fewer points, two decimals. */
export function thin(r: Ring): Ring {
  const out: Ring = [];
  for (const [x, y] of r) {
    const last = out.at(-1);
    if (last && Math.hypot(x - last[0], y - last[1]) < STEP) continue;
    out.push([Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
  }
  return out.length >= 3 ? out : r.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
}

export function countryShapes(features: Feature[]): Record<string, number[][]> {
  const all: Record<string, Ring[]> = {};
  for (const f of features) {
    const own = /^[A-Z]{2}$/.test(f.properties.ISO_A2) ? f.properties.ISO_A2 : f.properties.ISO_A2_EH;
    if (!/^[A-Z]{2}$/.test(own) || own === 'AQ') continue;
    const polys = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) as Ring[][];
    // Outer rings only: an enclave of a few pixels is noise at this size.
    for (const [outer] of polys) (all[own === 'RU' && inside(IN_CRIMEA, outer) ? 'UA' : own] ??= []).push(outer);
  }
  return Object.fromEntries(Object.entries(all).sort(([a], [b]) => a.localeCompare(b)).map(([iso, rings]) => {
    const big = rings.filter((r) => area(r) >= MIN_AREA);
    return [iso, (big.length ? big : rings).map((r) => thin(r).flat())];
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const features = (JSON.parse(readFileSync(process.argv[2], 'utf8')) as { features: Feature[] }).features;
  const shapes = countryShapes(features);
  const head = JSON.stringify({ source: 'Natural Earth 1:50m admin-0 v5.1.2', license: 'public domain', changed: 'Crimea with Ukraine (UN General Assembly resolution 68/262); outer rings only, thinned to 0.1°' });
  writeFileSync('src/data/country-shapes.json', `{"_provenance":${head},\n"shapes":{\n${Object.entries(shapes).map(([k, v]) => `"${k}":${JSON.stringify(v)}`).join(',\n')}\n}}\n`);
  console.log(`${Object.keys(shapes).length} countries`);
}
