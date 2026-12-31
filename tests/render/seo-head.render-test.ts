/**
 * Renders BaseLayout and the 404 page with Astro's container API and checks
 * the SEO head they emit (F-03, F-09, E6-03) — the layout's real output, at
 * the URLs that were wrong, without a 25-minute build. The thin-tracker case
 * reads the real trackers/ index, the same one the sitemap filter uses.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import BaseLayout from '../../src/layouts/BaseLayout.astro';
import NotFound from '../../src/pages/404.astro';
import { getSeoIndex } from '../../src/lib/seo-index';
import { canonicals, fullHreflangSet, hreflangs, robots, title } from '../helpers/html-head';

const SITE = 'https://watchboard.dev';
let container: AstroContainer;

async function layoutAt(path: string, props: Record<string, unknown> = {}): Promise<string> {
  return container.renderToString(BaseLayout, {
    props: { title: 'Iran — Intel Dashboard', ...props },
    request: new Request(`${SITE}${path}`),
  });
}

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

describe('BaseLayout SEO head', () => {
  it('the canonical of /es/x/ is /es/x/, with the full hreflang set', async () => {
    for (const loc of ['', 'es/', 'fr/', 'pt/']) {
      const html = await layoutAt(`/${loc}iran-conflict/`, { trackerSlug: 'iran-conflict', locale: loc.slice(0, 2) || 'en' });
      expect(canonicals(html)).toEqual([`${SITE}/${loc}iran-conflict/`]);
      expect(hreflangs(html)).toEqual(fullHreflangSet(SITE, '/iran-conflict/'));
      expect(robots(html)).toBeUndefined();
    }
  });

  it('home pages in every locale carry the full hreflang set', async () => {
    for (const loc of ['', 'es/', 'fr/', 'pt/']) {
      const html = await layoutAt(`/${loc}`, { title: 'Watchboard — Home' });
      expect(canonicals(html)).toEqual([`${SITE}/${loc}`]);
      expect(hreflangs(html)).toEqual(fullHreflangSet(SITE, '/'));
    }
  });

  it('English-only pages point the canonical at themselves, not at the dashboard', async () => {
    const html = await layoutAt('/iran-conflict/events/2026-03-01-some-event/', { trackerSlug: 'iran-conflict' });
    expect(canonicals(html)).toEqual([`${SITE}/iran-conflict/events/2026-03-01-some-event/`]);
    expect(hreflangs(html)).toEqual({});
  });

  it('emits ONE og:image: the page card when given, the tracker card otherwise', async () => {
    const metas = (html: string, attr: string) =>
      [...html.matchAll(new RegExp(`<meta[^>]+${attr}[^>]*content="([^"]+)"`, 'g'))].map((m) => m[1]);
    const card = `${SITE}/og/iran-conflict/2026-03-01-some-event.png`;
    const ev = await layoutAt('/iran-conflict/events/2026-03-01-some-event/', { trackerSlug: 'iran-conflict', ogImage: card, ogType: 'article' });
    expect(metas(ev, 'property="og:image"')).toEqual([card]);
    expect(metas(ev, 'name="twitter:image"')).toEqual([card]);
    expect(metas(ev, 'property="og:type"')).toEqual(['article']);
    const dash = await layoutAt('/iran-conflict/', { trackerSlug: 'iran-conflict' });
    expect(metas(dash, 'property="og:image"')).toEqual([expect.stringMatching(/\/og\/iran-conflict\.png\?v=\d{8}$/)]);
    expect(metas(dash, 'property="og:type"')).toEqual(['website']);
  });

  it('the event page passes its card to the layout instead of adding a second og:image', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/components/static/EventPage.astro', 'utf8');
    expect(src).toMatch(/<BaseLayout[^>]*ogImage=\{ogImageUrl\}[^>]*ogType="article"/);
    expect(src).not.toMatch(/<meta[^>]+(og:image|twitter:image|og:type)/);
  });

  it('puts the brand in the document title', async () => {
    expect(title(await layoutAt('/iran-conflict/'))).toBe('Iran — Intel Dashboard | Watchboard');
  });

  // Needs a thin tracker in today's data (two as of Dec 2026); the rule itself
  // is unit-tested in src/lib/seo.test.ts, this proves the layout applies it.
  const thin = [...getSeoIndex().trackers.values()].find((t) => t.thin);
  if (!thin) console.warn('[seo-head] no thin tracker in trackers/ — noindex wiring test skipped');
  it.skipIf(!thin)('thin trackers are noindex on every page and locale', async () => {
    for (const path of [`/${thin!.slug}/`, `/es/${thin!.slug}/`, `/${thin!.slug}/about/`]) {
      expect(robots(await layoutAt(path, { trackerSlug: thin!.slug })), path).toBe('noindex, follow');
    }
  });
});

describe('404 page', () => {
  it('is noindex and has no canonical or hreflang', async () => {
    const html = await container.renderToString(NotFound, { request: new Request(`${SITE}/404/`) });
    expect(robots(html)).toMatch(/noindex/);
    expect(canonicals(html)).toEqual([]);
    expect(hreflangs(html)).toEqual({});
  });

  it('keeps ready, and hidden, the way back from an event that is only in English', async () => {
    const html = await container.renderToString(NotFound, { request: new Request(`${SITE}/404/`) });
    expect(html).toMatch(/<div class="not-found-event" data-missing-event hidden[ >]/);
  });

  it('has its menu, its words and its search in the four languages, English in sight', async () => {
    const html = await container.renderToString(NotFound, { request: new Request(`${SITE}/404/`) });
    for (const [l, today, search] of [['en', '/today/', '/search/'], ['es', '/es/hoy/', '/es/search/'], ['fr', '/fr/', '/fr/search/'], ['pt', '/pt/', '/pt/search/']]) {
      const [menu, words] = html.split(`data-missing-lang="${l}"`).slice(1);
      // Its button opens its own panel, not the first one of the page.
      expect(menu, l).toContain(`popovertarget="site-more-${l}"`);
      expect(menu.slice(0, 5000), l).toContain(`href="${today}"`);
      expect(words.slice(0, 1500), l).toContain(`action="${search}"`);
      expect(/^[^>]*\bhidden/.test(menu), l).toBe(l !== 'en');
      expect(/^[^>]*\bhidden/.test(words), l).toBe(l !== 'en');
    }
    // The menu in Spanish is on a page in Spanish: from it the reader goes to the other three.
    expect(html.split('data-missing-lang="es"')[1].slice(0, 5000)).toMatch(/href="\/"[^>]*hreflang="en"/);
  });
});
