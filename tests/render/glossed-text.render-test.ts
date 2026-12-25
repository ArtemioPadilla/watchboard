/**
 * Acronyms explained where they first appear (plan 5.1), rendered with Astro's
 * container API: each button opens a note that is on the page once, and the
 * text around it stays, letter by letter, the author's.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import { loadTrackerConfig } from '../../src/lib/tracker-registry';

vi.mock('../../src/lib/data', () => ({ loadTrackerData: () => ({ timeline: [] }) }));

let container: AstroContainer;
const render = async (load: () => Promise<{ default: unknown }>, props: Record<string, unknown>, path = '/x/') =>
  (await container.renderToString((await load()).default as never, { props, request: new Request(`https://watchboard.dev${path}`) }))
    .replace(/ data-astro-(?:cid|source)-?[\w-]*(?:="[^"]*")?/g, '');
const buttons = (html: string) => [...html.matchAll(/<button type="button" class="gloss" popovertarget="([^"]+)"[^>]*>([^<]*)<\/button>/g)].map((m) => [m[1], m[2]]);
const notes = (html: string) => [...html.matchAll(/<div popover[^>]*\sid="(gloss-[^"]+)"[^>]*>/g)].map((m) => m[1]);
const plain = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").trim();

beforeAll(async () => {
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

const EVENT = {
  id: 'an-event', year: 'Dec 21, 2026', resolvedDate: '2026-12-21', type: 'conflict', title: 'UNIFIL and the IDF trade blame',
  detail: "UNIFIL's post was hit, according to OCHA (not the IDF-led panel).", sources: [{ name: 'Reuters', url: 'https://www.reuters.com/x', tier: 2 }],
};

describe('an event page', () => {
  let html = '';
  beforeAll(async () => {
    html = await render(() => import('../../src/components/static/EventPage.astro'), {
      config: loadTrackerConfig('lebanon-war-2026'), event: EVENT, adjacentEvents: { prev: [], next: [] }, allEvents: [EVENT], ogCutoff: null, why: 'OCHA pays for the UNHCR shelters there.',
    });
  });
  it('explains each acronym once, in reading order, with its note on the page', () => {
    expect(buttons(html)).toEqual([['gloss-unifil', 'UNIFIL'], ['gloss-idf', 'IDF'], ['gloss-ocha', 'OCHA'], ['gloss-unhcr', 'UNHCR']]);
    expect(notes(html)).toEqual(['gloss-unifil', 'gloss-idf', 'gloss-ocha', 'gloss-unhcr']);
    expect(html).toContain('<strong>UN Interim Force in Lebanon</strong>');
  });
  it('keeps the text as it was written, with no space around the acronym', () => {
    expect(plain(/<h1 class="event-title">([\s\S]*?)<\/h1>/.exec(html)![1])).toBe(EVENT.title);
    expect(html.replace(/<div popover[\s\S]*?<\/div>/g, '').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'")).toContain(EVENT.detail);
    expect(html).toContain('"headline":"UNIFIL and the IDF trade blame"');
  });
  it('keeps the notes out of the search index', () => {
    for (const [tag] of html.matchAll(/<div popover[^>]*>/g)) expect(tag).toContain('data-pagefind-ignore');
  });
});

describe("a topic's opening", () => {
  const props = (extra: Record<string, unknown>) => ({
    slug: 'sudan-conflict', name: 'Sudan', locale: 'es', basePath: '/', domain: 'Conflicto', state: 'open',
    meta: { heroHeadline: 'The RSF takes a town', heroSubtitle: 'The RSF took it on Sunday, and OCHA counts 4,000 people on the road.', lastUpdated: '2026-12-21T00:00:00Z' }, ...extra,
  });
  const load = () => import('../../src/components/static/TopicOpening.astro');
  it('explains English text on a Spanish page in Spanish, and says so', async () => {
    const html = await render(load, props({ fallback: { meta: true } }));
    expect(buttons(html).map((b) => b[1])).toEqual(['RSF', 'OCHA']);
    expect(html).toMatch(/<div popover id="gloss-rsf-sudan"[^>]*lang="es"[^>]*>\s*<strong>Fuerzas de Apoyo Rápido<\/strong>/);
  });
  it('puts no button inside a headline that is a link', async () => {
    const html = await render(load, props({ locale: 'en', toldHref: '/sudan-conflict/events/2026-12-21-x/' }));
    expect(html).toContain('<a href="/sudan-conflict/events/2026-12-21-x/">The RSF takes a town</a>');
    expect(buttons(html).map((b) => b[1])).toEqual(['RSF', 'OCHA']);
  });
  it('says nothing in French, whose acronyms the glossary does not hold', async () => {
    expect(buttons(await render(load, props({ locale: 'fr' })))).toEqual([]);
  });
});
