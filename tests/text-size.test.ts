import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Nothing a reader sees is under 12 px (plan 6.1). `e2e/readable.spec.ts`
 * measures 28 pages as they open; what opens on a press (a selection card, a
 * panel) is not on them, and nine sizes of the selection card were left
 * behind. This reads the style sheets instead.
 */
const MIN_PX = 12;
const SIZE = /font-?size['"]?\s*:\s*['"]?(\d*\.?\d+)(rem|px)?(?![\d.]*(?:em|%|vw|ch))/gi;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return files(path);
    return /\.(css|astro|tsx)$/.test(e.name) && !/\.test\./.test(e.name) ? [path] : [];
  });
}

describe('text size', () => {
  it('no style sheet or component sets text under 12 px', () => {
    const small: string[] = [];
    for (const path of files('src')) {
      readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
        for (const [whole, n, unit] of line.matchAll(SIZE)) {
          const px = Number(n) * (unit === 'rem' ? 16 : 1);
          if (px > 0 && px < MIN_PX) small.push(`${path}:${i + 1} ${whole}`);
        }
      });
    }
    expect(small).toEqual([]);
  });
});
