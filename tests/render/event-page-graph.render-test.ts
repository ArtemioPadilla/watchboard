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
import { officesHeld } from '../../src/lib/ontology/statements-node';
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
let inOffice: Path;
let inOfficeHtml: string;
let office: { name: string; text: string; source?: { name: string; url: string } };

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
  // The newest event that names somebody whose office the dated statements know.
  const holder = (p: Path) => eventActors(graph, p.params.tracker, p.props.event.id, 'en').find((a) => officesHeld(a.id, p.props.event.resolvedDate).length > 0);
  inOffice = [...paths].sort((a, b) => b.props.event.resolvedDate.localeCompare(a.props.event.resolvedDate)).find((p) => holder(p))!;
  office = { name: holder(inOffice)!.label, ...officesHeld(holder(inOffice)!.id, inOffice.props.event.resolvedDate)[0] };
  inOfficeHtml = clean(await render(inOffice));
}, 240_000);

describe('event page: who they were that day (plan 5.1)', () => {
  it('says the office, since when and according to whom', () => {
    const block = /data-testid="actor-offices"[\s\S]*?<\/div>/.exec(inOfficeHtml)?.[0] ?? '';
    expect(block).toContain('On the day of this event:');
    expect(block).toContain(`<strong>${office.name}.</strong> ${office.text}`);
    expect(office.source?.url).toMatch(/^https:/);
    expect(block).toContain(office.source!.url.replace(/&/g, '&#38;'));
  });
  it('never gives an office before the day it began', () => {
    const sheinbaum = 'Q5771800';
    expect(officesHeld(sheinbaum, '2024-09-30')).toEqual([]);
    expect(officesHeld(sheinbaum, '2024-10-01')[0].text).toBe('Head of state, Mexico, since Oct 1, 2024');
    expect(officesHeld(sheinbaum, '2026-12-22', 'es')[0].text).toBe('Jefatura de Estado, México, desde el 1 oct 2024');
  });
});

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
      expect(block).toContain(`href="/${e.tracker}/events/${eventToSlug(e.date, e.event)}/"`);
      expect(block).toContain(graph.trackerNames.get(e.tracker)!.replace(/&/g, '&amp;')); // "Trump 45 & 47"
      expect(block).toContain(`datetime="${e.date}"`);
    }
    // Every event link points at a page this build creates.
    const built = new Set(paths.map((p) => `/${p.params.tracker}/events/${p.params.slug}/`));
    for (const m of block.matchAll(/<a href="([^"]+)"(?![^>]*data-graph-explore)/g)) expect(built.has(m[1]), m[1]).toBe(true);
    // …and "Explore connections" opens the shared happening in the graph explorer.
    const happening = graph.graph.happeningOfEvent.get(`${shared.params.tracker}/${shared.props.event.id}`);
    expect(block).toContain(`href="/graph/?node=h:${happening}" data-graph-explore`);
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
    // `about` also carries the event itself (an Event with its startDate).
    const things = [...(article.about ?? []), ...(article.mentions ?? [])].filter((t: { '@type': string }) => t['@type'] !== 'Event');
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

// ── Next steps, honesty and canonical URLs (audit 2026-12-19, step 8a) ──

type FullPath = Path & { props: Path['props'] & { allEvents: Array<{ id: string; resolvedDate: string; title: string }>; event: { sources: Array<{ url?: string }>; lastUpdated?: string } } };

describe('event page: next steps and canonical URLs (step 8a)', () => {
  let ww2: FullPath;
  let ww2Html: string;
  let plain: FullPath;
  let plainHtml: string;

  beforeAll(async () => {
    const container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
    const render = (p: Path) => container.renderToString(EventPage, {
      props: p.props,
      params: p.params,
      request: new Request(`${SITE}/${p.params.tracker}/events/${p.params.slug}/`),
    });
    ww2 = (paths as FullPath[]).find((p) => p.params.tracker === 'world-war-2' && p.props.event.resolvedDate.startsWith('1940'))!;
    ww2Html = clean(await render(ww2));
    plain = (paths as FullPath[]).find((p) => p.props.event.sources.some((s) => !s.url) && p.props.event.sources.some((s) => s.url))!;
    plainHtml = clean(await render(plain));
  }, 120_000);

  const jsonLdBlocks = (h: string) => [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

  it('carries the AI label with the methodology link, the site menu and the site footer', () => {
    for (const h of [html, ww2Html]) {
      expect(h).toContain('AI-generated summary from cited sources');
      expect(h).toContain('href="/methodology/"');
      expect(h).toMatch(/<header class="sh">[\s\S]*?href="\/"[\s\S]*?href="\/search\/"/);
      expect(h).toContain('<footer class="site-footer"');
    }
  });

  it('lists the tracker\'s five newest events (not same-day neighbours), each at its slash URL', () => {
    const block = /<section class="event-latest"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    const expected = [...(shared as FullPath).props.allEvents]
      .filter((e) => e.id !== shared.props.event.id)
      .sort((a, b) => b.resolvedDate.localeCompare(a.resolvedDate))
      .slice(0, 5);
    const hrefs = [...block.matchAll(/class="latest-link" href="([^"]+)"|href="([^"]+)" class="latest-link"/g)].map((m) => m[1] ?? m[2]);
    expect(hrefs).toHaveLength(5);
    for (const e of expected) expect(hrefs).toContain(`/${shared.params.tracker}/events/${eventToSlug(e.resolvedDate, e.id)}/`);
  });

  it('links "More about" to entity pages, and offers the dashboard, Telegram and the tracker RSS', () => {
    const actors = eventActors(pageGraph(), shared.params.tracker, shared.props.event.id, 'en').filter((a) => hasEntityPage(a.id));
    const block = /<section class="event-more-about"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(block).toContain(`href="${entityPath(actors[0].id, 'en')}"`);
    expect(html).toContain('data-event-cta="inline"');
    expect(html).toMatch(/class="event-sticky-cta" data-event-cta="sticky"|href="\/[^"]+\/" class="event-sticky-cta"/);
    expect(html).toContain('href="https://t.me/watchboard_dev"');
    expect(html).toContain(`href="/${shared.params.tracker}/rss.xml"`);
  });

  it('uses the canonical slash URL in JSON-LD, the breadcrumb, Share and every event link', () => {
    const canonical = `${SITE}/${shared.params.tracker}/events/${shared.params.slug}/`;
    expect(html).toContain(`<link rel="canonical" href="${canonical}"`);
    const blocks = jsonLdBlocks(html);
    const article = blocks.find((b) => b['@type'] === 'NewsArticle');
    expect(article.url).toBe(canonical);
    expect(article.mainEntityOfPage['@id']).toBe(canonical);
    const crumbs = blocks.find((b) => b['@type'] === 'BreadcrumbList');
    expect(crumbs.itemListElement.at(-1).item).toBe(canonical);
    expect(html).toContain(`data-share-url="${canonical}"`);
    // No event link anywhere on the page without its trailing slash.
    for (const m of html.matchAll(/href="(\/[^"]*\/events\/[^"]+)"/g)) expect(m[1], m[1]).toMatch(/\/$/);
  });

  it('dates the article by when it was written, never the 1940 event day; PNG publisher logo', () => {
    const article = jsonLdBlocks(ww2Html).find((b) => b['@type'] === 'NewsArticle');
    expect(ww2.props.event.resolvedDate.startsWith('1940')).toBe(true);
    if (article.datePublished !== undefined) expect(article.datePublished.slice(0, 4)).not.toBe('1940');
    expect(article.about.find((t: { '@type': string }) => t['@type'] === 'Event').startDate).toBe(ww2.props.event.resolvedDate);
    expect(ww2Html).not.toContain(`property="article:published_time" content="${ww2.props.event.resolvedDate}"`);
    expect(article.publisher.logo.url).toBe(`${SITE}/icons/icon-512.png`);
  });

  it('cuts the meta description and title at a word', () => {
    for (const h of [html, ww2Html, plainHtml]) {
      const desc = /<meta name="description" content="([^"]*)"/.exec(h)?.[1] ?? '';
      expect(desc.length).toBeLessThanOrEqual(160);
      const title = /<title>([^<]*)<\/title>/.exec(h)?.[1] ?? '';
      expect(title.length).toBeLessThanOrEqual(90);
    }
  });

  it('renders a source without a URL as plain text, not a card', () => {
    expect(plainHtml).toContain('data-source-linked="false"');
    const unlinked = [...plainHtml.matchAll(/<li class="([^"]*)" data-source-linked="false">/g)].map((m) => m[1]);
    expect(unlinked.length).toBeGreaterThan(0);
    for (const cls of unlinked) expect(cls).toContain('source-item-plain');
  });

  it('stays light: the page is under 120 KB of HTML', () => {
    for (const h of [html, ww2Html]) expect(h.length).toBeLessThan(120_000);
  });
});

// ── The order of the page: what happened, why, how we know, before and next (plan 3.1) ──

type StoryPath = FullPath & { props: FullPath['props'] & {
  story: { before: { tracker: string; event: string; date: string }[]; after: { tracker: string; event: string; date: string }[] };
  storyline?: { href: string };
  place?: { label: string }; config: { slug: string };
} };

describe('event page: the story around the event (plan 3.1)', () => {
  let container: AstroContainer;
  let linked: StoryPath;
  let placed: StoryPath;
  const render = async (p: StoryPath, props: Record<string, unknown> = {}) => clean(await container.renderToString(EventPage, {
    props: { ...p.props, ...props }, params: p.params, request: new Request(`${SITE}/${p.params.tracker}/events/${p.params.slug}/`),
  }));
  beforeAll(async () => {
    container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
    const all = [...paths as StoryPath[]].sort((a, b) => b.props.event.resolvedDate.localeCompare(a.props.event.resolvedDate));
    linked = all.find((p) => p.props.story.before.length > 0 && p.props.story.after.length > 0)!;
    placed = all.find((p) => p.props.place && p.props.story.before.length + p.props.story.after.length === 0)!;
  }, 120_000);

  it('tells it in the order a reader asks', async () => {
    const h = await render(linked, { why: 'It is the only rail link left between the two shores.' });
    const at = (needle: string) => { const i = h.indexOf(needle); expect(i, needle).toBeGreaterThan(0); return i; };
    const order = [at('class="event-title"'), at('class="event-detail"'), at('data-testid="event-why"'), at('data-sourcing="'), at('data-testid="event-story"'), at('data-testid="latest-in-tracker"'), at('data-event-cta="inline"')];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(h.match(/<h1[ >]/g)).toHaveLength(1);
  });

  it('links each step to its own page, and says "before" only of the same story', async () => {
    const built = new Set(paths.map((p) => `/${p.params.tracker}/events/${p.params.slug}/`));
    const h = await render(linked);
    const block = /<section class="event-story"[\s\S]*?<\/section>/.exec(h)![0];
    expect(block).toContain('What came before');
    expect(block).toContain('What happened next');
    const all = [...block.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    // One of a storyline (plan 5.2) also links the story itself.
    const hrefs = all.filter((x) => !x.startsWith('/storylines/'));
    expect(all.filter((x) => x.startsWith('/storylines/'))).toEqual(linked.props.storyline ? [linked.props.storyline.href] : []);
    expect(hrefs).toHaveLength(linked.props.story.before.length + linked.props.story.after.length);
    for (const x of hrefs) expect(built.has(x), x).toBe(true);

    const near = /<section class="event-story"[\s\S]*?<\/section>/.exec(await render(placed))?.[0] ?? '';
    expect(near).toContain('data-story="by-date"');
    expect(near).not.toContain('What came before');
  });

  it('says when an event rests on one source, and leaves out what it does not know', async () => {
    const h = await render(linked, { event: { ...linked.props.event, sources: [{ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/x' }] }, place: undefined, why: undefined });
    expect(h).toContain('Only one source is cited: Reuters (tier 2');
    expect(h).toContain('data-sourcing="one"');
    expect(h).not.toContain('data-testid="event-why"');
    expect(h).not.toContain('data-testid="event-place"');
  });

  it('marks where it happened on the topic\'s map, and can be cited', async () => {
    const h = await render(placed);
    const block = /<section class="event-place"[\s\S]*?<\/section>/.exec(h)![0];
    expect(block).toContain('#sec-map"');
    // With a picture, the mark is on it; a place off the picture keeps its link.
    if (block.includes('<img')) {
      expect(block).toContain(`/maps/${placed.params.tracker}-plain.svg`);
      expect(block).toMatch(/class="place-dot" style="left:[\d.]+%;top:[\d.]+%"/);
    }
    expect(h).toContain(`${SITE}/${placed.params.tracker}/events/${placed.params.slug}/</p>`);
    expect(h).toContain('data-copy-citation');
  });
});

// ── Media through usableMedia (audit round 2, #2) ──

type MediaPath = FullPath & { props: FullPath['props'] & { event: FullPath['props']['event'] & { media?: Array<{ type: string; url: string; thumbnail?: string; suspect?: boolean }> } } };

describe('event page: media the other surfaces would not show stay off it', () => {
  const SUSPECT = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Suspect_collage.jpg/330px-Suspect_collage.jpg';
  const ARTICLE = 'https://example.com/news/2026/12/story-123';
  const GOOD = 'https://cdn.example.com/pictures/good-photo.jpg';
  let synthetic: string;
  let real: MediaPath | undefined;
  let realHtml = '';

  beforeAll(async () => {
    const container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
    const render = (p: Path) => container.renderToString(EventPage, {
      props: p.props,
      params: p.params,
      request: new Request(`${SITE}/${p.params.tracker}/events/${p.params.slug}/`),
    });
    const base = shared as MediaPath;
    const media = [
      { type: 'image', url: 'https://en.wikipedia.org/wiki/Napoleonic_Wars', thumbnail: SUSPECT, suspect: true, caption: 'suspect' },
      { type: 'article', url: ARTICLE, thumbnail: ARTICLE, caption: 'page as thumbnail' },
      { type: 'image', url: ARTICLE, caption: 'page as image' },
      { type: 'image', url: ARTICLE, thumbnail: GOOD, caption: 'good' },
    ];
    synthetic = clean(await render({ ...base, props: { ...base.props, event: { ...base.props.event, sources: [{ name: 'Example', tier: 3, url: ARTICLE }], media } } } as Path));
    // A real event whose first media item is suspect, when the corpus has one.
    real = (paths as MediaPath[]).find((p) => p.props.event.media?.[0]?.suspect === true && !!p.props.event.media[0].thumbnail);
    if (real) realHtml = clean(await render(real));
  }, 120_000);

  const imgSrcs = (h: string) => {
    const block = /<section class="event-media"[\s\S]*?<\/section>/.exec(h)?.[0] ?? '';
    return [...block.matchAll(/<img[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  };
  const articleImage = (h: string) => [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((m) => JSON.parse(m[1])).find((b) => b['@type'] === 'NewsArticle')?.image;

  it('puts only real pictures in an <img>; suspect items vanish and page URLs become links', () => {
    expect(imgSrcs(synthetic)).toEqual([GOOD]);
    expect(synthetic).not.toContain(SUSPECT);
    expect(synthetic).toContain('Read article');
    expect(articleImage(synthetic)).toBe(GOOD);
  });

  it('never names a suspect thumbnail in the NewsArticle image; the OG card stands in', () => {
    if (!real) return;
    const suspect = real.props.event.media![0].thumbnail!;
    expect(realHtml).not.toContain(`src="${suspect}"`);
    const image = articleImage(realHtml);
    expect(image).not.toBe(suspect);
    expect(typeof image).toBe('string');
  });
});
