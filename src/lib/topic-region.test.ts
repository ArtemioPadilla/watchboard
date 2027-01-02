import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inside } from '../../scripts/geo/build-country-shapes';
import { OG_HEIGHT, OG_LEFT_PANEL_END, OG_WIDTH, ogMapWindow, type MapBounds } from './og-card';
import { outlineColor, regionOverlay, topicCountries, type CountryShapes } from './topic-region';

const { shapes } = JSON.parse(readFileSync('src/data/country-shapes.json', 'utf8')) as { shapes: CountryShapes };
const topics = readdirSync('trackers').map((s) => JSON.parse(readFileSync(`trackers/${s}/tracker.json`, 'utf8')) as { slug: string; status: string; country?: string; color?: string; map?: { bounds?: MapBounds } }).filter((t) => t.status !== 'draft');
const holds = (iso: string, p: [number, number]) => shapes[iso].some((r) => inside(p, Array.from({ length: r.length / 2 }, (_, i) => [r[2 * i], r[2 * i + 1]] as [number, number])));

describe('the region on a share card', () => {
  it('every country a topic names has a shape', () => {
    expect(topics.flatMap((t) => topicCountries(t).filter((c) => !shapes[c]).map((c) => `${t.slug}: ${c}`))).toEqual([]);
  });

  it('every topic with a country and a map shows its outline right of the words', () => {
    const missing = topics.filter((t) => t.map?.bounds && topicCountries(t).length).filter((t) => {
      const svg = regionOverlay(topicCountries(t), shapes, ogMapWindow(t.map!.bounds!), t.color);
      const pts = [...(svg ?? '').matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
      return !pts.some(([x, y]) => x > OG_LEFT_PANEL_END && x < OG_WIDTH && y > 0 && y < OG_HEIGHT);
    }).map((t) => t.slug);
    expect(missing).toEqual([]);
  });

  it('Crimea is in Ukraine and Gaza in Palestine', () => {
    expect([holds('UA', [34.2, 45.2]), holds('RU', [34.2, 45.2]), holds('PS', [34.35, 31.4]), holds('PS', [35.1, 31.5])]).toEqual([true, false, true, true]);
  });

  it('a topic of the whole world has no country outlined', () => {
    expect(topicCountries({ slug: 'world-war-2', country: 'DE' })).toEqual([]);
    expect(topicCountries({ slug: 'climate-solutions' })).toEqual([]);
    expect(regionOverlay([], shapes, ogMapWindow({ lonMin: -180, lonMax: 180, latMin: -60, latMax: 70 }), '#fff')).toBeNull();
  });

  it('a country of a few pixels gets a ring, a large one does not', () => {
    const win = ogMapWindow({ lonMin: -10, lonMax: 40, latMin: 30, latMax: 60 });
    expect(regionOverlay(['VA'], shapes, win, '#8e44ad')).toContain('<circle');
    expect(regionOverlay(['FR'], shapes, win, '#8e44ad')).not.toContain('<circle');
  });

  it('a dark colour is lightened, a missing one is the site blue', () => {
    expect(outlineColor('#000000')).toBe('#595959');
    expect(outlineColor(undefined)).toBe('#92c5ff');
  });
});
