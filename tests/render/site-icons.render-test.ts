/**
 * The site mark: every page links the favicon set, and every file the head,
 * the web app manifest and the event pages' JSON-LD (publisher logo,
 * favicon.svg — a 404 until 2026-12-18) point at exists in public/.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import Methodology from '../../src/pages/methodology.astro';

let container: AstroContainer;
beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

describe('site icons', () => {
  it('the head links favicon.ico, the small SVG mark and the Apple touch icon, and each file exists', async () => {
    const html = await container.renderToString(Methodology as never, { request: new Request('https://watchboard.dev/methodology/') });
    const hrefs = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual(['/favicon.ico', '/favicon-small.svg', '/apple-touch-icon.png']);
    for (const h of hrefs) expect(existsSync(`public${h}`), h).toBe(true);
    expect(html).not.toMatch(/<link rel="icon" href="data:/);
  });

  it('the manifest icons and the JSON-LD publisher logo exist', () => {
    const manifest = JSON.parse(readFileSync('public/manifest.json', 'utf8')) as { icons: { src: string }[] };
    for (const i of manifest.icons) expect(existsSync(`public${i.src}`), i.src).toBe(true);
    // The NewsArticle publisher logo is a PNG (Google does not take an SVG there).
    expect(readFileSync('src/pages/[tracker]/events/[...slug].astro', 'utf8')).toContain('icons/icon-512.png');
    expect(existsSync('public/icons/icon-512.png')).toBe(true);
    expect(existsSync('public/favicon.svg')).toBe(true);
  });
});
