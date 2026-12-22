import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Plan 6.1: the site had 35 animations that never ended — dots blinking on
 * things that had not changed. What may repeat for ever now is what says
 * "loading", which leaves the page when the wait ends. The rings of the home
 * globe are drawn by globe.gl, only on topics with breaking news of 48 h.
 */
const MAY_REPEAT = new Map([
  ['src/components/islands/MetricsDashboard.tsx', 1], // the ring while the runs load
  ['src/components/islands/CommandCenter/CommandCenter.tsx', 1], // the globe while its code loads
  ['src/components/islands/CommandCenter/GlobePanel.tsx', 1], // the ring while its textures load
  ['src/styles/broadcast.css', 1], // the grey line in place of a text on its way
  ['src/lib/pwa-refresh.ts', 2], // the icon and the bar while the page refreshes
]);

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.(css|astro|tsx?)$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
  });
}

describe('animations that never end', () => {
  it('are only the ones that say something is loading', () => {
    const found = new Map<string, number>();
    for (const f of files('src')) {
      const n = fs.readFileSync(f, 'utf8').split('\n').filter((l) => /animation(-iteration-count)?\s*:.*\binfinite\b/.test(l)).length;
      if (n) found.set(f, n);
    }
    expect(Object.fromEntries([...found].sort())).toEqual(Object.fromEntries([...MAY_REPEAT].sort()));
  });
});
