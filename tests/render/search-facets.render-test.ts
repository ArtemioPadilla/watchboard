/**
 * Search facets (ontology ON-12): an event page, a tracker dashboard (en, es)
 * and an entity page (en, es) carry hidden Pagefind filters — topic, event
 * type, key actor, tracker, period — with values in the page locale. The
 * rendered HTML is then indexed by Pagefind itself (its Node API, the same
 * binary `postbuild` runs) to prove the filters land in the index as written,
 * and that no facet text reaches the indexed content.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { gunzipSync } from 'node:zlib';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import * as pagefind from 'pagefind';
import * as EventModule from '../../src/pages/[tracker]/events/[...slug].astro';
import DashboardEn from '../../src/pages/[tracker]/index.astro';
import DashboardEs from '../../src/pages/es/[tracker]/index.astro';
import EntityEn from '../../src/pages/entity/[id].astro';
import EntityEs from '../../src/pages/es/entity/[id].astro';
import { loadTrackerConfig } from '../../src/lib/tracker-registry';
import { loadTrackerData } from '../../src/lib/data';
import { flattenTimelineEvents, type FlatEvent } from '../../src/lib/timeline-utils';
import { eventToSlug } from '../../src/lib/event-slug';
import { eventActors, pageGraph, trackerActors } from '../../src/lib/ontology/page-graph';
import { getEntityPages } from '../../src/lib/ontology/entity-pages-node';
import { facetEntityIds } from '../../src/lib/search-facets-node';
import { eventTypeValue, facetName, periodOf, topicValues, type FacetKey } from '../../src/lib/search-facets';
import type { Locale } from '../../src/i18n/translations';
import { topicName } from '../../src/lib/local-text';

const SITE = 'https://watchboard.dev';
const SLUG = 'iran-conflict';
const EventPage = EventModule.default;

const decode = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** filter name → values, read from the hidden block. */
function facetsOf(html: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of html.matchAll(/<span data-pagefind-filter="([^"[]+)\[data-value\]" data-value="([^"]*)"/g)) {
    const name = decode(m[1]);
    out.set(name, [...(out.get(name) ?? []), decode(m[2])]);
  }
  return out;
}

const values = (html: string, key: FacetKey, locale: Locale) => facetsOf(html).get(facetName(key, locale)) ?? [];

let container: AstroContainer;
const config = loadTrackerConfig(SLUG)!;
let event: FlatEvent;
const html = new Map<string, string>();
const entityPage = [...getEntityPages().values()][0];

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
  const graph = pageGraph();
  const top = facetEntityIds(graph);
  const allEvents = flattenTimelineEvents(loadTrackerData(SLUG, config.eraLabel).timeline)
    .sort((a, b) => a.resolvedDate.localeCompare(b.resolvedDate));
  // The newest event that names a top entity: present while the corpus is.
  event = [...allEvents].reverse().find((ev) => eventActors(graph, SLUG, ev.id, 'en').some((a) => top.has(a.id)))!;
  const slug = eventToSlug(event.resolvedDate, event.id);
  html.set('event', await container.renderToString(EventPage, {
    props: { config, event, adjacentEvents: { prev: [], next: [] }, allEvents, ogCutoff: null, alsoIn: [] },
    params: { tracker: SLUG, slug },
    request: new Request(`${SITE}/${SLUG}/events/${slug}/`),
  }));
  for (const [locale, Page, prefix] of [['en', DashboardEn, ''], ['es', DashboardEs, 'es/']] as const) {
    html.set(`tracker-${locale}`, await container.renderToString(Page, {
      props: { config },
      params: { tracker: SLUG },
      request: new Request(`${SITE}/${prefix}${SLUG}/`),
    }));
  }
  for (const [locale, Page, prefix] of [['en', EntityEn, ''], ['es', EntityEs, 'es/']] as const) {
    html.set(`entity-${locale}`, await container.renderToString(Page, {
      props: { page: entityPage },
      params: { id: entityPage.id },
      request: new Request(`${SITE}/${prefix}entity/${entityPage.id}/`),
    }));
  }
}, 240_000);

afterAll(async () => {
  await pagefind.close();
});

describe('event page facets', () => {
  it('topic, event type, key actor, tracker and year', () => {
    const page = html.get('event')!;
    expect(values(page, 'topic', 'en')).toEqual(topicValues(config.topics, 'en'));
    expect(values(page, 'topic', 'en')).toContain('Armed conflict');
    expect(values(page, 'type', 'en')).toEqual([eventTypeValue(event.type, 'en')]);
    expect(values(page, 'tracker', 'en')).toEqual([config.shortName]);
    expect(values(page, 'period', 'en')).toEqual([periodOf(Number(event.resolvedDate.slice(0, 4)), 'en')]);
    // Key actors: only top entities, labelled as the page's key actors block labels them.
    const graph = pageGraph();
    const top = facetEntityIds(graph);
    const expected = eventActors(graph, SLUG, event.id, 'en', Infinity).filter((a) => top.has(a.id)).map((a) => a.label);
    expect(values(page, 'entity', 'en')).toEqual(expected.slice(0, 6));
    expect(values(page, 'entity', 'en').length).toBeGreaterThan(0);
  });

  it('keeps the facets out of sight: one hidden block of empty spans', () => {
    const page = html.get('event')!;
    const block = /<div hidden[^>]*data-search-facets="event"[^>]*>([\s\S]*?)<\/div>/.exec(page);
    expect(block, 'hidden facet block').not.toBeNull();
    expect(block![1].replace(/<span [^>]*><\/span>/g, '').trim()).toBe('');
    expect(page.match(/data-search-facets=/g)).toHaveLength(1);
  });
});

describe('dashboard facets', () => {
  for (const locale of ['en', 'es'] as const) {
    it(`${locale}: topics, key actors and tracker in the page locale, the years it covers, no event type`, () => {
      const page = html.get(`tracker-${locale}`)!;
      expect(values(page, 'topic', locale)).toEqual(topicValues(config.topics, locale));
      expect(values(page, 'topic', locale)).toContain(locale === 'en' ? 'Armed conflict' : 'Conflicto armado');
      expect(values(page, 'tracker', locale)).toEqual([topicName(config.slug, config.shortName, locale)]);
      if (locale === 'es') expect(values(page, 'tracker', locale)).toEqual(['Conflicto con Irán']);
      const graph = pageGraph();
      const top = facetEntityIds(graph);
      const actors = trackerActors(graph, SLUG, locale, Infinity).filter((a) => top.has(a.id)).slice(0, 6);
      expect(actors.length).toBeGreaterThan(0);
      expect(values(page, 'entity', locale)).toEqual(actors.map((a) => a.label));
      // Started 2026-02-28 and still open: 2026 only.
      expect(values(page, 'period', locale)).toContain('2026');
      expect(values(page, 'type', locale)).toEqual([]);
    });
  }

  it('es: the filter names are Spanish too, so the es index never mixes languages', () => {
    const names = [...facetsOf(html.get('tracker-es')!).keys()];
    expect(names).toEqual(expect.arrayContaining(['Asunto', 'Actor clave', 'Tema', 'Periodo']));
    expect(names).not.toContain('Subject');
  });
});

describe('entity page facets', () => {
  for (const locale of ['en', 'es'] as const) {
    it(`${locale}: the entity in the page locale, its main trackers, the periods of its facts`, () => {
      const page = html.get(`entity-${locale}`)!;
      const label = locale === 'es' ? entityPage.labels.es ?? entityPage.labels.en : entityPage.labels.en;
      expect(values(page, 'entity', locale)).toEqual([label]);
      const trackers = values(page, 'tracker', locale);
      expect(trackers.length).toBeGreaterThan(0);
      expect(trackers.length).toBeLessThanOrEqual(6);
      const busiest = [...entityPage.trackers].sort((a, b) => b.events - a.events)[0];
      // One name per topic in an index: the dashboards' own.
      expect(trackers).toContain(topicName(busiest.slug, busiest.name, locale));
      expect(values(page, 'period', locale)).toContain(periodOf(Number(entityPage.items[0].date.slice(0, 4)), locale));
      expect(values(page, 'topic', locale)).toEqual([]);
    });
  }
});

describe('what Pagefind indexes', () => {
  /** Index pages with the real Pagefind binary and read back each page's fragment. */
  async function indexed(pages: Array<{ url: string; html: string }>) {
    const { index } = await pagefind.createIndex({});
    if (!index) throw new Error('pagefind createIndex failed');
    for (const p of pages) {
      const r = await index.addHTMLFile({ url: p.url, content: p.html });
      expect(r.errors).toEqual([]);
    }
    const { files } = await index.getFiles();
    const fragments = new Map<string, { content: string; filters: Record<string, string[]> }>();
    for (const f of files.filter((x) => x.path.startsWith('fragment/'))) {
      const text = gunzipSync(Buffer.from(f.content)).toString('utf8');
      const json = JSON.parse(text.slice(text.indexOf('{')));
      fragments.set(json.url, json);
    }
    await index.deleteIndex();
    return fragments;
  }

  it('reads every facet as a filter, per language, and none of it as page text', async () => {
    const frags = await indexed([
      { url: '/event/', html: html.get('event')! },
      { url: '/tracker/', html: html.get('tracker-en')! },
      { url: '/es/tracker/', html: html.get('tracker-es')! },
      { url: '/es/entity/', html: html.get('entity-es')! },
    ]);
    const ev = frags.get('/event/')!;
    expect(ev.filters['Subject']).toEqual(values(html.get('event')!, 'topic', 'en'));
    expect(ev.filters['Event type']).toEqual([eventTypeValue(event.type, 'en')]);
    expect(ev.filters['Topic']).toEqual([config.shortName]);
    expect(ev.filters['Key actor']?.length).toBeGreaterThan(0);
    expect(ev.filters['Period']).toHaveLength(1);
    expect(frags.get('/tracker/')!.filters['Subject']).toContain('Armed conflict');
    expect(frags.get('/es/tracker/')!.filters['Asunto']).toContain('Conflicto armado');
    expect(frags.get('/es/entity/')!.filters['Actor clave']).toHaveLength(1);
    // The hidden spans are empty, so no facet value becomes searchable text
    // by itself (a topic label may still appear in the page's own prose).
    expect(ev.content).not.toContain('data-value');
  });
});
