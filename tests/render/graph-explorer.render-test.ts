/**
 * /graph/ and /es/graph/ (the graph explorer): the server-rendered shell —
 * heading, method note, starting points as real links, the island, its
 * language — and that the page carries no Cesium or map library.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import Graph from '../../src/pages/graph/index.astro';
import GraphEs from '../../src/pages/es/graph/index.astro';
import { canonicals } from '../helpers/html-head';
import { getExplorerStarters } from '../../src/lib/ontology/explorer-node';

const SITE = 'https://watchboard.dev';
let container: AstroContainer;
const render = (component: unknown, path: string) =>
  container.renderToString(component as never, { request: new Request(`${SITE}${path}`) });

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

describe('graph explorer pages', () => {
  it('English shell: heading, method, starters as links, the island', async () => {
    const html = await render(Graph, '/graph/');
    expect(html).toMatch(/<html[^>]*lang="en"/);
    expect(canonicals(html)).toEqual([`${SITE}/graph/`]);
    expect(html).toMatch(/<h1[^>]*>Explore connections<\/h1>/);
    expect(html).toContain('without a model');
    expect(html).toContain('data-testid="graph-explorer"');
    expect(html).toMatch(/<astro-island[^>]*GraphExplorer/);
    const starters = getExplorerStarters();
    expect(starters.length).toBeGreaterThanOrEqual(10);
    for (const s of starters) expect(html).toContain(`href="/graph/?node=${s.k}:${s.id}"`);
    expect(html).toContain('href="/entity/"');
    expect(html).toContain('href="/es/graph/"');
  });

  it('Spanish shell: lang es, Spanish text, Spanish links', async () => {
    const html = await render(GraphEs, '/es/graph/');
    expect(html).toMatch(/<html[^>]*lang="es"/);
    expect(canonicals(html)).toEqual([`${SITE}/es/graph/`]);
    expect(html).toMatch(/<h1[^>]*>Explorar conexiones<\/h1>/);
    expect(html).toContain('href="/es/entity/"');
    expect(html).toContain('href="/es/graph/?node=e:Q30"');
    expect(html).toContain('Estados Unidos');
  });

  it('loads neither Cesium nor a map library', async () => {
    const html = await render(Graph, '/graph/');
    expect(html).not.toMatch(/cesium/i);
    expect(html).not.toMatch(/leaflet|globe\.gl/i);
  });
});
