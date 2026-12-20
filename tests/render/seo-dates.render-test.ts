/**
 * Audit round 3 (SEO #3, #4): event pages without any date for search
 * engines, and daily briefings marked NewsArticle with the historical day as
 * their publication date. Props come from the pages' own getStaticPaths.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import * as EventModule from '../../src/pages/[tracker]/events/[...slug].astro';
import * as BriefingModule from '../../src/pages/briefing/[date].astro';
import { SITE_LAUNCH_DAY } from '../../src/lib/event-page';
import { canonicals, robots } from '../helpers/html-head';

type EventPath = { params: { tracker: string; slug: string }; props: { event: { resolvedDate: string; lastUpdated?: string } } & Record<string, unknown> };
type BriefingPath = { params: { date: string }; props: { date: string; groups: { events: unknown[] }[] } & Record<string, unknown> };
const Event = EventModule as unknown as { default: typeof EventModule.default; getStaticPaths: () => EventPath[] };
const Briefing = BriefingModule as unknown as { default: typeof BriefingModule.default; getStaticPaths: () => BriefingPath[] };

const SITE = 'https://watchboard.dev';
let container: AstroContainer;

function jsonLdBlocks(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
}

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
}, 60_000);

describe('event page dates (SEO #3)', () => {
  let paths: EventPath[];
  beforeAll(() => { paths = Event.getStaticPaths(); }, 240_000);

  const render = (p: EventPath) => container.renderToString(Event.default, {
    props: p.props, params: p.params, request: new Request(`${SITE}/${p.params.tracker}/events/${p.params.slug}/`),
  });

  it('a 2026 event without lastUpdated is published on its own day', async () => {
    const p = paths.find((x) => x.props.event.resolvedDate >= SITE_LAUNCH_DAY && !x.props.event.lastUpdated);
    expect(p, 'a recent event without lastUpdated exists').toBeTruthy();
    const html = await render(p!);
    const article = jsonLdBlocks(html).find((b) => b['@type'] === 'NewsArticle')!;
    expect(article.datePublished).toBe(p!.props.event.resolvedDate);
    expect(article.dateModified).toBe(p!.props.event.resolvedDate);
    expect(html).toContain(`<meta property="article:published_time" content="${p!.props.event.resolvedDate}">`);
  });

  it('an event from before the site existed is never published on its own day', async () => {
    const p = paths.find((x) => x.props.event.resolvedDate < '1990-01-01')!;
    expect(p, 'a historical event exists').toBeTruthy();
    const html = await render(p);
    const article = jsonLdBlocks(html).find((b) => b['@type'] === 'NewsArticle')!;
    // lastUpdated when the data has one, else nothing.
    expect(article.datePublished).toBe(p.props.event.lastUpdated && p.props.event.lastUpdated.slice(0, 10) >= p.props.event.resolvedDate ? p.props.event.lastUpdated : undefined);
    expect(html).not.toContain(`content="${p.props.event.resolvedDate}"`);
  });

  it('share of events with a datePublished, partitioned events (measured, not asserted exactly)', () => {
    const recent = paths.filter((x) => x.props.event.resolvedDate >= SITE_LAUNCH_DAY);
    console.log(`event pages: ${paths.length}, dated by their own day or lastUpdated: ${recent.length + paths.filter((x) => x.props.event.resolvedDate < SITE_LAUNCH_DAY && x.props.event.lastUpdated).length}`);
    expect(recent.length).toBeGreaterThan(paths.length / 2);
  });
});

describe('daily briefings (SEO #4)', () => {
  let paths: BriefingPath[];
  beforeAll(() => { paths = Briefing.getStaticPaths(); }, 240_000);

  const render = (p: BriefingPath) => container.renderToString(Briefing.default, {
    props: p.props, params: p.params, request: new Request(`${SITE}/briefing/${p.params.date}/`),
  });

  it('a historical briefing is a noindex CollectionPage, not a NewsArticle, with one canonical', async () => {
    const p = paths.find((x) => x.params.date < '2000-01-01')!;
    const html = await render(p);
    const types = jsonLdBlocks(html).map((b) => b['@type']);
    expect(types).toContain('CollectionPage');
    expect(types).not.toContain('NewsArticle');
    expect(robots(html)).toMatch(/noindex/);
    expect(canonicals(html)).toEqual([`${SITE}/briefing/${p.params.date}/`]);
  });

  it('a busy 2026 briefing stays indexable', async () => {
    const p = paths.find((x) => x.params.date >= '2026-06-01' && x.props.groups.reduce((n, g) => n + g.events.length, 0) >= 10)!;
    const html = await render(p);
    expect(robots(html)).toBeUndefined();
    const collection = jsonLdBlocks(html).find((b) => b['@type'] === 'CollectionPage') as { mainEntity: { itemListElement: { url: string }[] } };
    expect(collection.mainEntity.itemListElement.length).toBeGreaterThan(0);
    expect(collection.mainEntity.itemListElement[0].url).toMatch(new RegExp(`^${SITE}/[a-z0-9-]+/events/`));
  });

  it('says "1 event across 1 tracker", never "1 events"', async () => {
    const p = paths.find((x) => x.props.groups.length === 1 && x.props.groups[0].events.length === 1)!;
    const html = await render(p);
    expect(html).toContain('1 event across 1 tracker on');
    expect(html).not.toContain('1 events');
  });
});
