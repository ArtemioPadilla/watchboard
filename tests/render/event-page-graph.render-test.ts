/**
 * Event pages show the ontology graph (ON-09): "Also in" for an event that
 * belongs to a happening several trackers tell, "Key actors" from
 * ontology/event-entities, and `about`/`mentions` with Wikidata `sameAs` in
 * the NewsArticle JSON-LD. Props come from the page's own getStaticPaths, so
 * the two-pass link check is exercised too; the event is picked from the
 * real graph so a regenerated ontology does not break the test.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import * as EventModule from '../../src/pages/[tracker]/events/[...slug].astro';
import { eventActors, pageGraph, wikidataUrl } from '../../src/lib/ontology/page-graph';
import { entityPath, hasEntityPage } from '../../src/lib/ontology/entity-path';
import { eventToSlug } from '../../src/lib/event-slug';

type Path = {
  params: { tracker: string; slug: string };
  props: { event: { id: string; title: string; resolvedDate: string }; alsoIn: Array<{ tracker: string; event: string; date: string; hasPage: boolean }> } & Record<string, unknown>;
};
const { default: EventPage, getStaticPaths } = EventModule as unknown as {
  default: typeof EventModule.default;
  getStaticPaths: () => Path[];
};

const SITE = 'https://watchboard.dev';
const clean = (html: string) => html.replace(/ data-astro-cid-\w+/g, '');

let paths: Path[];
let shared: Path;
let html: string;
let lone: Path;
let loneHtml: string;

beforeAll(async () => {
  const container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
  paths = getStaticPaths();
  const graph = pageGraph();
  // The newest event of a happening whose every member has a page, with entities.
  shared = paths
    .filter((p) => p.props.alsoIn.length > 0 && p.props.alsoIn.every((e) => e.hasPage))
    .filter((p) => eventActors(graph, p.params.tracker, p.props.event.id, 'en').length > 0)
    .sort((a, b) => b.props.event.resolvedDate.localeCompare(a.props.event.resolvedDate))[0];
  lone = paths.find((p) => p.params.tracker === shared.params.tracker && p.props.alsoIn.length === 0)!;
  const render = (p: Path) => container.renderToString(EventPage, {
    props: p.props,
    params: p.params,
    request: new Request(`${SITE}/${p.params.tracker}/events/${p.params.slug}/`),
  });
  html = clean(await render(shared));
  loneHtml = clean(await render(lone));
}, 240_000);

describe('event page: also in (ON-09)', () => {
  it('getStaticPaths gives "Also in" only to events of a shared happening, never naming its own tracker', () => {
    const graph = pageGraph();
    const withAlso = paths.filter((p) => p.props.alsoIn.length > 0);
    expect(withAlso.length).toBeGreaterThan(100);
    for (const p of withAlso) {
      expect(graph.graph.happeningOfEvent.has(`${p.params.tracker}/${p.props.event.id}`)).toBe(true);
      expect(p.props.alsoIn.map((e) => e.tracker)).not.toContain(p.params.tracker);
    }
  });

  it('links each other tracker\'s event to its own event page, with tracker name and date', () => {
    const block = /<section class="also-in"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(block).toContain('Also in');
    const graph = pageGraph();
    for (const e of shared.props.alsoIn) {
      expect(block).toContain(`href="/${e.tracker}/events/${eventToSlug(e.date, e.event)}"`);
      expect(block).toContain(graph.trackerNames.get(e.tracker)!);
      expect(block).toContain(`datetime="${e.date}"`);
    }
    // Every link points at a page this build creates.
    const built = new Set(paths.map((p) => `/${p.params.tracker}/events/${p.params.slug}`));
    for (const m of block.matchAll(/href="([^"]+)"/g)) expect(built.has(m[1]), m[1]).toBe(true);
  });

  it('renders no "Also in" block for an event no happening groups', () => {
    expect(loneHtml).not.toContain('class="also-in"');
  });
});

describe('event page: key actors and JSON-LD (ON-09)', () => {
  it('lists the event\'s entities, linked to their entity pages when they have one', () => {
    const actors = eventActors(pageGraph(), shared.params.tracker, shared.props.event.id, 'en');
    const block = /<section class="key-actors"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(block).toContain('Key actors');
    expect(actors.length).toBeLessThanOrEqual(6);
    for (const a of actors) expect(block).toContain(`data-entity-id="${a.id}"`);
    // An actor with an entity page (ON-10) links to it; one below the SEO guard stays plain text.
    for (const a of actors) {
      if (hasEntityPage(a.id)) expect(block, a.id).toContain(`href="${entityPath(a.id, 'en')}"`);
      else expect(block, a.id).not.toContain(`href="${entityPath(a.id, 'en')}"`);
    }
    expect(actors.some((a) => hasEntityPage(a.id))).toBe(true);
  });

  it('adds about/mentions with Wikidata sameAs to a NewsArticle that still parses', () => {
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    const article = blocks.find((b) => b['@type'] === 'NewsArticle');
    expect(article).toBeDefined();
    expect(article.headline).toBe(shared.props.event.title);
    const things = [...(article.about ?? []), ...(article.mentions ?? [])];
    const actors = eventActors(pageGraph(), shared.params.tracker, shared.props.event.id, 'en');
    expect(things.length).toBe(actors.length);
    const qids = actors.map((a) => wikidataUrl(a.id)).filter(Boolean);
    expect(qids.length).toBeGreaterThan(0);
    for (const url of qids) expect(things.map((t: { sameAs?: string }) => t.sameAs)).toContain(url);
    for (const thing of things) {
      expect(['Person', 'Organization', 'Country', 'Place', 'Thing']).toContain(thing['@type']);
      expect(typeof thing.name).toBe('string');
    }
  });
});
