import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { isOsmTile, osmTileUrl, thumbReferrerPolicy } from './map-tile';

describe('map-tile', () => {
  it('builds the tile that contains the point', () => {
    // Asunción, Paraguay at zoom 5.
    expect(osmTileUrl(-25.3, -57.6)).toBe('https://tile.openstreetmap.org/5/10/18.png');
    expect(osmTileUrl(0, 0, 1)).toBe('https://tile.openstreetmap.org/1/1/1.png');
  });

  it('sends a Referer to the tile servers and none to news photos', () => {
    expect(thumbReferrerPolicy(osmTileUrl(10, 10))).toBe('strict-origin-when-cross-origin');
    expect(thumbReferrerPolicy('https://ichef.bbci.co.uk/news/640/x.jpg')).toBe('no-referrer');
    expect(thumbReferrerPolicy(undefined)).toBe('no-referrer');
    expect(isOsmTile('not a url')).toBe(false);
  });

  // A tile requested without a Referer comes back as a 200 "Access blocked"
  // picture, which no onError catches. Every component that can put a tile in
  // an <img> must take its policy from thumbReferrerPolicy().
  it.each([
    'src/components/islands/TrackerDirectory.tsx',
    'src/components/islands/CommandCenter/SidebarPanel.tsx',
    'src/components/islands/CommandCenter/BroadcastOverlay.tsx',
    'src/components/islands/CommandCenter/MobileStoryCarousel.tsx',
  ])('%s draws tiles with the tile referrer policy', (file) => {
    const src = readFileSync(file, 'utf8');
    expect(src).toMatch(/from '[./]+(lib\/)?map-tile'/);
    expect(src).not.toMatch(/tile\.openstreetmap\.org/);
    expect(src).not.toMatch(/function (map|osm)TileUrl/);
  });
});
