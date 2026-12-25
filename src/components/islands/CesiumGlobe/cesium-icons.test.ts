import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { getIconDataUri, iconTypeForCategory } from './cesium-icons';
import { buildCategoryIndex, type CategoryFamily } from '../../../lib/map-style';

/** Tags the canvas renderer in cesium-icons.ts knows how to draw. */
const DRAWN = /<(circle|rect|polygon|polyline|line|ellipse|path)\b/;

function svgOf(uri: HTMLCanvasElement | string): string {
  expect(typeof uri).toBe('string'); // no `document` under node: the SVG fallback
  return Buffer.from(String(uri).split(',')[1], 'base64').toString('utf8');
}

describe('iconTypeForCategory', () => {
  it('keeps the drawn icons for the categories that have one', () => {
    expect(iconTypeForCategory('strike', 'kinetic')).toBe('strike');
    expect(iconTypeForCategory('front', 'front')).toBe('front');
  });

  it('gives any other category its family marker', () => {
    expect(iconTypeForCategory('trial', 'place')).toBe('family_place');
    expect(iconTypeForCategory('gigafactory', 'infrastructure')).toBe('family_infrastructure');
  });
});

describe('getIconDataUri', () => {
  it.each<CategoryFamily>(['kinetic', 'front', 'military', 'civilian', 'infrastructure', 'political', 'place'])(
    'draws a %s marker in the category colour',
    (family) => {
      const svg = svgOf(getIconDataUri(`family_${family}`, '#12ab34'));
      expect(svg).toMatch(DRAWN);
      expect(svg).toContain('#12ab34');
    },
  );

  it('draws an approximate place hollow, in its category\'s shape and colour', () => {
    const svg = svgOf(getIconDataUri('family_kinetic', '#12ab34', 2, true));
    expect(svg).toContain('fill-opacity="0.15"');
    expect(svg).toContain('stroke="#12ab34"');
    expect(svgOf(getIconDataUri('family_kinetic', '#12ab34', 2))).not.toContain('fill-opacity="0.15"');
  });

  // Before: the globe asked for an icon named after the category id, got an
  // empty SVG for any id but four, and drew nothing — mRNA's 25 points, BTS,
  // Artemis… This walks every category of every tracker.
  it('draws something for every category of every tracker', () => {
    const root = path.resolve('trackers');
    const blank: string[] = [];
    for (const slug of fs.readdirSync(root)) {
      const cfgPath = path.join(root, slug, 'tracker.json');
      if (!fs.existsSync(cfgPath)) continue;
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const cats = cfg.map?.categories ?? [];
      const index = buildCategoryIndex(cats);
      for (const c of cats) {
        const r = index.resolve(c.id);
        const svg = svgOf(getIconDataUri(iconTypeForCategory(c.id, r.family), r.color));
        if (!DRAWN.test(svg)) blank.push(`${slug}:${c.id}`);
      }
    }
    expect(blank).toEqual([]);
  });
});
