/**
 * The OG cards were drawn against satori 0.26's defaults (every element a
 * flex container, `position: relative`, `box-sizing: border-box`). Satori
 * 0.37–0.42 moved to CSS's initial values, under which a card root of
 * `width: 100%` plus padding is wider than the image and its footer falls out
 * of the frame. SATORI_LEGACY_DEFAULTS restates the old ones; these tests lay
 * out a miniature card with the real satori and read the boxes it computed.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import satori from 'satori';
import type { ReactNode } from 'react';
import { SATORI_LEGACY_DEFAULTS } from '../src/lib/satori-defaults';

const font = readFileSync('public/fonts/JetBrainsMono-Regular.ttf');
const W = 400;
const H = 200;

interface Box { key: string; left: number; top: number; width: number; height: number }

async function layout(base: Record<string, unknown>): Promise<Record<string, Box>> {
  const node = (key: string, style: Record<string, unknown>, children: unknown = []) => ({
    type: 'div',
    key,
    props: { style: { ...base, ...style }, children },
  });
  const tree = node('root', { width: '100%', height: '100%', padding: '40px 50px', flexDirection: 'column' }, [
    node('accent', { position: 'absolute', top: 0, left: 0, width: '100%', height: 4, backgroundColor: '#f00' }),
    node('header', { justifyContent: 'space-between' }, [
      node('name', {}, 'MEXICO'),
      node('badge', { padding: '8px 20px', border: '1px solid #333' }, 'OCT 17, 2026'),
    ]),
    node('body', { flex: 1 }, 'Headline'),
    node('footer', { height: 30 }, 'WATCHBOARD'),
  ]);
  const boxes: Record<string, Box> = {};
  await satori(tree as unknown as ReactNode, {
    width: W,
    height: H,
    fonts: [{ name: 'JetBrains Mono', data: font, weight: 400, style: 'normal' }],
    onNodeDetected: (n) => {
      if (typeof n.key === 'string') boxes[n.key] = { key: n.key, left: n.left, top: n.top, width: n.width, height: n.height };
    },
  });
  return boxes;
}

const inside = (b: Box) => b.left >= 0 && b.top >= 0 && b.left + b.width <= W && b.top + b.height <= H;

describe('SATORI_LEGACY_DEFAULTS', () => {
  it('keeps a padded full-size card, its badge and its footer inside the image', async () => {
    const b = await layout(SATORI_LEGACY_DEFAULTS);
    expect(b.root).toMatchObject({ left: 0, top: 0, width: W, height: H });
    expect(inside(b.badge)).toBe(true);
    expect(inside(b.footer)).toBe(true);
    // The badge's padding and border count inside its box, so its right edge
    // sits on the root's 50px padding.
    expect(b.badge.left + b.badge.width).toBe(W - 50);
    expect(b.footer.top + b.footer.height).toBe(H - 40);
    // The absolutely placed accent bar spans the top edge of the card.
    expect(b.accent).toMatchObject({ left: 0, top: 0, width: W, height: 4 });
  });

  it('is needed: with only display:flex the same card overflows the image', async () => {
    const b = await layout({ display: 'flex' });
    expect(b.root.width).toBeGreaterThan(W);
    expect(inside(b.footer)).toBe(false);
  });
});
