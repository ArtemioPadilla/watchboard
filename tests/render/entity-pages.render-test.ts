/**
 * Entity pages (ontology ON-10), rendered with Astro's container API from the
 * real ontology/ and trackers/ files: content, links that keep the locale,
 * canonical + en/es/x-default hreflang, JSON-LD with the QID, and that the
 * routes generate exactly the entities over the SEO guard.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import * as enRoute from '../../src/pages/entity/[id].astro';
import * as esRoute from '../../src/pages/es/entity/[id].astro';
import EntityIndexEn from '../../src/pages/entity/index.astro';
import EntityIndexEs from '../../src/pages/es/entity/index.astro';
import { loadGraph } from '../../src/lib/ontology/graph-node';
import { entityPageIndexable } from '../../src/lib/ontology/graph';
import { getEntityPages } from '../../src/lib/ontology/entity-pages-node';
import { entitySchemaType, type EntityPage } from '../../src/lib/ontology/entity-pages';
import { eventTitle } from '../../src/lib/event-link';
import { decodeEntities } from '../../src/lib/html-entities';
import { canonicals, hreflangs, robots } from '../helpers/html-head';

const SITE = 'https://watchboard.dev';
let container: AstroContainer;

type Path = { params: { id: string }; props: { page: EntityPage } };
// astro-modules.d.ts types an .astro import as its default export only.
const paths = (route: unknown) => (route as { getStaticPaths: () => Path[] }).getStaticPaths();
const EntityPageEn = enRoute.default;
const EntityPageEs = esRoute.default;

function jsonLdBlocks(html: string): Array<Record<string, unknown>> {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
}

function hrefs(html: string): string[] {
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  return [...main.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);
}

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

describe('which entity pages exist', () => {
  const { graph } = loadGraph(process.cwd());
  const indexable = [...graph.entities.values()]
    .filter((e) => entityPageIndexable({ facts: e.facts, trackers: e.trackers.length }))
    .map((e) => e.id)
    // A name we follow has its topic's page instead.
    .filter((id) => !getEntityPages().get(id)?.topic)
    .sort();

  it('the routes generate exactly the entities over the guard, in both locales', () => {
    expect(indexable.length).toBeGreaterThan(0);
    expect(paths(enRoute).map((p) => p.params.id).sort()).toEqual(indexable);
    expect(paths(esRoute).map((p) => p.params.id).sort()).toEqual(indexable);
  });

  it('an entity below the guard gets no page', () => {
    const below = [...graph.entities.values()].find((e) => !e.page.indexable);
    expect(below, 'no entity below the guard in today’s data').toBeDefined();
    expect(paths(enRoute).some((p) => p.params.id === below!.id)).toBe(false);
    expect(getEntityPages().has(below!.id)).toBe(false);
  });
});

describe('an entity page', () => {
  // The entity with the most facts: always present while the corpus exists.
  const page = [...getEntityPages().values()].find((p) => !p.topic)!;

  async function render(locale: 'en' | 'es'): Promise<string> {
    const Page = locale === 'en' ? EntityPageEn : EntityPageEs;
    const prefix = locale === 'en' ? '' : 'es/';
    return container.renderToString(Page, {
      props: { page },
      params: { id: page.id },
      request: new Request(`${SITE}/${prefix}entity/${page.id}/`),
    });
  }

  it('in English: label, Wikidata link, trackers, latest facts, AI label', async () => {
    const html = await render('en');
    expect(html).toContain('<html lang="en"');
    expect(html).toContain(`>${page.labels.en}</h1>`);
    expect(html).toContain(`href="https://www.wikidata.org/wiki/${page.id}"`);
    expect(html).toContain('AI-generated summary from cited sources');
    const links = hrefs(html);
    // Trackers in English, events at their (English-only) permalink.
    expect(links).toContain(`/${page.trackers[0].slug}/`);
    const first = page.items[0].events[0];
    expect(links).toContain(`/${first.tracker}/events/${first.slug}/`);
    expect(links).toContain('/es/entity/' + page.id + '/');
    expect(links.filter((h) => h.includes('/events/')).length).toBeGreaterThan(0);
    expect(html.match(/class="entity-item /g)?.length).toBe(page.items.length);
    expect(page.items.length).toBeLessThanOrEqual(40);
  });

  it('in Spanish: Spanish label, tracker links keep /es/, event titles marked English', async () => {
    const html = await render('es');
    expect(html).toContain('<html lang="es"');
    expect(html).toContain(`>${page.labels.es ?? page.labels.en}</h1>`);
    expect(html).toContain('Lo más reciente');
    expect(html).toContain('Resumen generado con IA a partir de fuentes citadas');
    expect(html).toContain('href="/es/methodology/"');
    const links = hrefs(html);
    const trackerLinks = links.filter((h) => page.trackers.some((t) => h.endsWith(`/${t.slug}/`)));
    expect(trackerLinks.length).toBeGreaterThan(0);
    expect(trackerLinks.every((h) => h.startsWith('/es/'))).toBe(true);
    // Marked English where the title has no Spanish, and only there. Any day all of them may have it.
    const titles = [...html.matchAll(/<(?:a|span)([^>]*class="entity-item-title"[^>]*)>([\s\S]*?)<\/(?:a|span)>/g)].map(([, attrs, text]) => ({ text: decodeEntities(text).trim(), english: /\blang="en"/.test(attrs) }));
    expect(titles.length).toBeGreaterThan(0);
    const told = new Map(page.items.flatMap((i) => [i.title, ...i.events.map((e) => e.title)]).map((x) => { const s = eventTitle(x, 'es'); return [s.text.trim(), !!s.lang]; }));
    for (const x of titles) expect(told.get(x.text), x.text).toBe(x.english);
  });

  it('canonical is the page itself, with an en/es/x-default hreflang set', async () => {
    for (const locale of ['en', 'es'] as const) {
      const html = await render(locale);
      const own = `${SITE}/${locale === 'en' ? '' : 'es/'}entity/${page.id}/`;
      expect(canonicals(html)).toEqual([own]);
      expect(hreflangs(html)).toEqual({
        en: `${SITE}/entity/${page.id}/`,
        es: `${SITE}/es/entity/${page.id}/`,
        'x-default': `${SITE}/entity/${page.id}/`,
      });
      expect(robots(html)).toBeUndefined();
    }
  });

  it('JSON-LD parses, names the entity by kind and points sameAs at Wikidata', async () => {
    const blocks = jsonLdBlocks(await render('en'));
    const entity = blocks.find((b) => b.sameAs);
    expect(entity).toBeDefined();
    expect(entity!['@type']).toBe(entitySchemaType(page.kind));
    expect(['Person', 'Organization', 'Country', 'Place']).toContain(entity!['@type']);
    expect(entity!.sameAs).toEqual([`https://www.wikidata.org/wiki/${page.id}`]);
    expect(entity!.identifier).toBe(page.id);
    expect(entity!.url).toBe(`${SITE}/entity/${page.id}/`);
    const es = jsonLdBlocks(await render('es')).find((b) => b.sameAs);
    expect(es!.url).toBe(`${SITE}/es/entity/${page.id}/`);
  });
});

describe('a profile answers who it is before anything else (plan 8.3)', () => {
  const pages = getEntityPages();
  const render = (id: string) => container.renderToString(EntityPageEs, { props: { page: pages.get(id)! }, params: { id }, request: new Request(`${SITE}/es/entity/${id}/`) });

  it('the Jalisco cartel: plain Spanish, then what is happening in its topic, before the list of topics', async () => {
    const html = await render('Q6126837');
    const at = (x: string) => { const i = html.indexOf(x, html.indexOf('<main')); expect(i, x).toBeGreaterThan(0); return i; };
    expect(html).not.toMatch(/narco-?terrorist/i);
    expect(at('Organización criminal mexicana')).toBeLessThan(at('data-testid="entity-now"'));
    expect(at('data-testid="entity-now"')).toBeLessThan(at('id="entity-trackers"'));
    expect(html.slice(at('data-testid="entity-now"'), at('id="entity-trackers"'))).toContain(`href="/es/${pages.get('Q6126837')!.mainTopic}/"`);
  });

  it('a person says what they head and since when; a country, who heads it', async () => {
    expect(await render('Q22686')).toMatch(/data-testid="entity-office"[^>]*>Jefatura de Estado, Estados Unidos, desde el \d+ \w+ \d{4}/);
    // Israel is one we follow: its topic says it (PoliticalGrid.astro); the profile of any other country does too.
    expect((await render('Q801')).replace(/<[^>]+>/g, '')).toMatch(/Jefatura de gobierno: \S.{3,40}, desde el \d+ \w+ \d{4}/);
  });
});

describe('the entity index', () => {
  it('links every entity page in the page locale, grouped by kind', async () => {
    const pages = [...getEntityPages().values()];
    for (const [Index, prefix] of [[EntityIndexEn, ''], [EntityIndexEs, '/es']] as const) {
      const html = await container.renderToString(Index, { request: new Request(`${SITE}${prefix}/entity/`) });
      const links = new Set(hrefs(html));
      for (const p of pages) expect(links.has(p.topic ? `${prefix}/${p.topic}/` : `${prefix}/entity/${p.id}/`), p.id).toBe(true);
      expect(html).toContain('id="kind-person"');
      expect(Object.keys(hreflangs(html)).sort()).toEqual(['en', 'es', 'x-default']);
    }
  });
});
