/**
 * The search in the four languages: Pagefind loads the index of the page's
 * `<html lang>`, so the page in a language is what makes its index and its
 * filters reachable. The French and Portuguese ones were built for months with
 * no page that asked them.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import Search from '../../src/pages/search.astro';
import SearchEs from '../../src/pages/es/search.astro';
import SearchFr from '../../src/pages/fr/search.astro';
import SearchPt from '../../src/pages/pt/search.astro';
import { canonicals } from '../helpers/html-head';

const SITE = 'https://watchboard.dev';
let container: AstroContainer;
const render = (component: unknown, path: string) =>
  container.renderToString(component as never, { request: new Request(`${SITE}${path}`) });

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

describe('search pages', () => {
  it.each([
    ['en', Search, '/search/', 'Search', 'Event type', '/entity/'],
    ['es', SearchEs, '/es/search/', 'Buscar', 'Tipo de evento', '/es/entity/'],
    ['fr', SearchFr, '/fr/search/', 'Rechercher', 'Type d’événement', '/entity/'],
    ['pt', SearchPt, '/pt/search/', 'Buscar', 'Tipo de evento', '/entity/'],
  ])('%s: its language, its address, its words and its filters', async (lang, page, path, title, filter, entities) => {
    const html = await render(page, path);
    expect(html).toMatch(new RegExp(`<html[^>]*lang="${lang}"`));
    expect(canonicals(html)).toEqual([`${SITE}${path}`]);
    expect(html).toContain(`<title>${title} | Watchboard</title>`);
    expect(html).toContain(`data-filter="${filter}"`);
    expect(html).toContain(`href="${entities}"`);
    // The menu's own Search is this page, in the reader's language.
    expect(html).toMatch(new RegExp(`href="${path}"[^>]*aria-current="page"`));
    expect(html.includes('data-search-english')).toBe(lang !== 'en');
  });

  it('says how many it found where a screen reader hears it, and folds the filters away until there are some', async () => {
    const html = await render(SearchEs, '/es/search/');
    expect(html).toMatch(/role="status"[^>]*data-search-count/);
    expect(html).toMatch(/<details[^>]*data-search-filters[^>]*hidden/);
  });

  it('no name of a topic is written into the page: they come from /api/', async () => {
    expect((await render(Search, '/search/')).length).toBeLessThan(60_000);
  });
});
