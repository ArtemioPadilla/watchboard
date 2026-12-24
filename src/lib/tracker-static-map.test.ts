import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { clipToSquare, renderStaticMap, viewFor, MAX_STATIC_MAP_BYTES, STATIC_MAP_SIZE, type CountryCollection } from './tracker-static-map';

const countries = JSON.parse(readFileSync('public/geo/countries-110m.json', 'utf8')) as CountryCollection;

function trackers(): Array<{ slug: string; map?: { center?: { lat: number; lon: number }; bounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number } }; country?: string; color?: string; status?: string }> {
  return readdirSync('trackers').flatMap((slug) => {
    try {
      return [{ slug, ...JSON.parse(readFileSync(`trackers/${slug}/tracker.json`, 'utf8')) }];
    } catch {
      return [];
    }
  });
}

describe('clipToSquare', () => {
  it('keeps an inside polygon and cuts one that crosses the edge', () => {
    const inside: Array<[number, number]> = [[10, 10], [20, 10], [20, 20]];
    expect(clipToSquare(inside, 100, 0)).toEqual(inside);
    const crossing = clipToSquare([[50, 50], [150, 50], [150, 60], [50, 60]], 100, 0);
    expect(Math.max(...crossing.map((p) => p[0]))).toBe(100);
    expect(clipToSquare([[200, 200], [300, 200], [300, 300]], 100, 0)).toEqual([]);
  });
});

describe('renderStaticMap', () => {
  it('draws land, the home country and a marker in the tracker colour, centred', () => {
    const svg = renderStaticMap({ center: { lat: -23.4, lon: -58.4 }, country: 'PY', color: '#e74c3c' }, countries);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain(`cx="${STATIC_MAP_SIZE / 2}"`);
    expect(svg).toContain('fill="#e74c3c"');
    expect((svg.match(/<path /g) ?? []).length).toBe(2);
  });

  it('never lets a colour inject markup', () => {
    const svg = renderStaticMap({ center: { lat: 0, lon: 0 }, color: '"/><script>alert(1)</script>' }, countries);
    expect(svg).not.toContain('<script');
  });

  it('draws across the antimeridian without a world-wide smear', () => {
    const svg = renderStaticMap({ center: { lat: -17.8, lon: 178 } }, countries);
    const xs = [...svg.matchAll(/M(-?\d+) /g)].map((m) => Number(m[1]));
    expect(xs.every((x) => x >= -3 && x <= STATIC_MAP_SIZE + 3)).toBe(true);
  });

  it('zooms between the minimum and maximum span', () => {
    const city = viewFor({ center: { lat: 19.4, lon: -99.1 }, bounds: { lonMin: -99.3, lonMax: -98.9, latMin: 19.2, latMax: 19.6 } });
    const world = viewFor({ center: { lat: 30, lon: 15 }, bounds: { lonMin: -180, lonMax: 180, latMin: -60, latMax: 75 } });
    expect(city.k).toBeGreaterThan(world.k);
  });

  it(`stays under ${MAX_STATIC_MAP_BYTES} bytes for every tracker with a map`, () => {
    const sizes = trackers()
      .filter((t) => t.status !== 'draft' && t.map?.center)
      .map((t) => ({ slug: t.slug, bytes: renderStaticMap({ center: t.map!.center!, bounds: t.map!.bounds, country: t.country, color: t.color }, countries).length }));
    expect(sizes.length).toBeGreaterThan(50);
    for (const s of sizes) expect(s.bytes, s.slug).toBeLessThanOrEqual(MAX_STATIC_MAP_BYTES);
  });
});

describe('/maps/[tracker].svg endpoint', () => {
  it('builds one SVG per non-draft tracker with a map centre', async () => {
    const mod = await import('../pages/maps/[tracker].svg');
    const paths = (await mod.getStaticPaths({} as never)) as Array<{ params: { tracker: string }; props: { config: unknown } }>;
    expect(paths.length).toBeGreaterThan(50);
    const first = paths[0];
    const res = await mod.GET({ props: first.props, params: first.params } as never);
    expect(res.headers.get('content-type')).toContain('image/svg+xml');
    const marked = await res.text();
    expect(marked.startsWith('<svg')).toBe(true);
    // An event page draws its own mark: its map carries none, and is a path of its own.
    const plain = paths.find((x) => x.params.tracker === `${first.params.tracker}-plain`)!;
    const text = await (await mod.GET({ props: plain.props, params: plain.params } as never)).text();
    expect(marked).toContain('<circle');
    expect(text).not.toContain('<circle');
  });
});
