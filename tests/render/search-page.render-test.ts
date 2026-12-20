/**
 * /search/ and /es/search/ (ON-12 follow-up): Pagefind loads the index of
 * the page's `<html lang>`, so the Spanish page is what makes the Spanish
 * index and its localised filters reachable.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import Search from '../../src/pages/search.astro';
import SearchEs from '../../src/pages/es/search.astro';
import { canonicals } from '../helpers/html-head';

const SITE = 'https://watchboard.dev';
let container: AstroContainer;
const render = (component: unknown, path: string) =>
  container.renderToString(component as never, { request: new Request(`${SITE}${path}`) });

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

describe('search pages', () => {
  it('English: lang en, English index, entity index link', async () => {
    const html = await render(Search, '/search/');
    expect(html).toMatch(/<html[^>]*lang="en"/);
    expect(canonicals(html)).toEqual([`${SITE}/search/`]);
    expect(html).toContain('Search All Trackers');
    expect(html).toContain('href="/entity/"');
    expect(html).toContain('pagefind-ui.js');
    // The SearchAction every page declares (/search/?q=) runs the query and
    // the URL keeps it for Back (audit round 3, SEO #9).
    expect(html).toContain("new URLSearchParams(window.location.search).get('q')");
    expect(html).toContain('ui.triggerSearch(q)');
    expect(html).toMatch(/url\.searchParams\.set\('q', input\.value\)/);
  });

  it('Spanish: lang es (Pagefind loads the Spanish index), Spanish text and links', async () => {
    const html = await render(SearchEs, '/es/search/');
    expect(html).toMatch(/<html[^>]*lang="es"/);
    expect(canonicals(html)).toEqual([`${SITE}/es/search/`]);
    expect(html).toContain('Buscar en todos los trackers');
    expect(html).toContain('<title>Buscar — Watchboard</title>');
    expect(html).toContain('href="/es/entity/"');
    expect(html).toMatch(/class="search-home-link" href="\/es\/"/);
    expect(html).toContain('pagefind-ui.js');
    // The meta description was the site's English default (audit 2026-12-19).
    const desc = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '';
    expect(desc).toMatch(/^Busca en los eventos/);
    expect(desc).not.toContain('Verifiable context');
  });
});
