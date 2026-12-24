#!/usr/bin/env tsx
/**
 * build-known-places.ts — writes src/data/known-places.json, the list of
 * places the offline check (scripts/lib/place-check.ts) and the headline
 * placer (src/lib/event-places.ts) know the position of.
 *
 * Source: GeoNames (CC BY 4.0). Every city of 15,000 people or more, plus
 * every populated place of any size whose name a map label of ours uses, and
 * the names of the first-level regions (a state is not the village called like it).
 * Run by hand when many new topics came in: villages it does not know are
 * simply not checked.
 *
 *   curl -O https://download.geonames.org/export/dump/cities15000.zip
 *   curl -O https://download.geonames.org/export/dump/admin1CodesASCII.txt
 *   curl -O https://download.geonames.org/export/dump/allCountries.zip   # 420 MB
 *   unzip them, then:
 *   npx tsx scripts/geo/build-known-places.ts cities15000.txt admin1CodesASCII.txt allCountries.txt
 */
import { createReadStream, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { placeKey, type KnownSpot } from '../../src/lib/known-places.js';
import { bareName, labelEnds, labelPlaces } from '../lib/place-names.js';

const OUT = 'src/data/known-places.json';
/** From this size on, the list says how large the city is, in this unit. */
const BIG_CITY = 100_000;
/** A name with more places than this identifies none. */
const MAX_NAMESAKES = 40;

function wantedNames(): Set<string> {
  const out = new Set<string>();
  for (const slug of readdirSync('trackers')) {
    const read = (f: string): { label: string }[] => {
      try { return JSON.parse(readFileSync(`trackers/${slug}/data/${f}`, 'utf8')); } catch { return []; }
    };
    const labels = read('map-points.json').map((p) => p.label);
    for (const l of read('map-lines.json')) {
      const ends = labelEnds(l.label);
      if (ends) labels.push(ends.from, ends.to);
    }
    for (const { subject, within, after } of labels.map(labelPlaces)) {
      for (const n of [...subject, ...within, ...after]) out.add(n).add(bareName(n));
    }
  }
  return out;
}

async function rows(file: string, each: (c: string[]) => void): Promise<void> {
  for await (const line of createInterface({ input: createReadStream(file, 'utf8') })) each(line.split('\t'));
}

const [cities, regions, all] = process.argv.slice(2);
if (!all) {
  console.error('usage: build-known-places.ts <cities15000.txt> <admin1CodesASCII.txt> <allCountries.txt>');
  process.exit(2);
}
const places = new Map<string, Map<string, KnownSpot>>();
const add = (name: string, c: string[]): void => {
  if (name.length < 3) return;
  const at: KnownSpot = [c[8], Math.round(Number(c[4]) * 100) / 100, Math.round(Number(c[5]) * 100) / 100];
  if (Number(c[14]) >= BIG_CITY) at.push(Math.round(Number(c[14]) / BIG_CITY));
  const spots = places.get(name) ?? new Map();
  // One village per tenth of a degree is enough: the check asks "is one of them near?".
  const key = `${at[0]} ${at[1].toFixed(1)} ${at[2].toFixed(1)}`;
  if ((at[3] ?? 0) > (spots.get(key)?.[3] ?? 0) || !spots.has(key)) spots.set(key, at);
  places.set(name, spots);
};
await rows(cities, (c) => { for (const n of new Set([placeKey(c[1]), placeKey(c[2])])) add(n, c); });
const regionNames = new Set<string>();
await rows(regions, (c) => { regionNames.add(placeKey(c[1])).add(placeKey(c[2])); });
const wanted = wantedNames();
await rows(all, (c) => {
  if (c[6] !== 'P') return;
  const names = new Set([placeKey(c[1]), placeKey(c[2]), ...c[3].split(',').map(placeKey)]);
  for (const n of names) if (wanted.has(n)) add(n, c);
});
// "San José" is hundreds of villages: being near one of them says nothing.
// Such a name keeps its cities, to tell which one is meant, and is listed as common.
const common: string[] = [];
for (const [n, spots] of places) {
  if (spots.size <= MAX_NAMESAKES) continue;
  common.push(n);
  places.set(n, new Map([...spots].filter(([, s]) => s[3])));
}
const body = [...places].sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, s]) => `${JSON.stringify(n)}:${JSON.stringify([...s.values()])}`);
writeFileSync(OUT, `{"_provenance":{"source":"GeoNames","url":"https://www.geonames.org/","license":"CC BY 4.0","builtBy":"scripts/geo/build-known-places.ts"},\n"regions":${JSON.stringify([...regionNames].sort())},\n"common":${JSON.stringify(common.sort())},\n"places":{\n${body.join(',\n')}\n}}\n`);
console.log(`${places.size} names → ${OUT}`);
