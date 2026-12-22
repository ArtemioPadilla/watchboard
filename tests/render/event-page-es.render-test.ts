/**
 * An event's page in Spanish (plan 3.2). The paths come from the page's own
 * getStaticPaths and the event from the real corpus, so what is checked is
 * what a build writes: a page only for an event whose text is translated, the
 * same address under /es/, its pair in hreflang, and every link to another
 * event going to its Spanish page when there is one and marked when there is
 * not. No count is pinned: bots add and translate events every day.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react/container-renderer';
import * as EnModule from '../../src/pages/[tracker]/events/[...slug].astro';
import * as EsModule from '../../src/pages/es/[tracker]/events/[...slug].astro';
import * as CardModule from '../../src/pages/og/es/[tracker]/[eventSlug].png';
import { getSeoIndex } from '../../src/lib/seo-index';
import { canonicals, hreflangs } from '../helpers/html-head';

interface Path { params: { tracker: string; slug: string }; props: { event: { id: string; title: string; detail: string; resolvedDate: string; lang?: string } } & Record<string, unknown> }
type Page = { default: typeof EsModule.default; getStaticPaths: () => Path[] };
const en = EnModule as unknown as Page;
const es = EsModule as unknown as Page;

const SITE = 'https://watchboard.dev';
const address = (p: Path) => `/${p.params.tracker}/events/${p.params.slug}/`;
const clean = (html: string) => html.replace(/ data-astro-cid-\w+/g, '');

let english: Map<string, Path>;
let spanish: Map<string, Path>;
let picked: Path;
let html: string;

beforeAll(async () => {
  english = new Map(en.getStaticPaths().map((p) => [address(p), p]));
  spanish = new Map(es.getStaticPaths().map((p) => [address(p), p]));
  // The newest one with a neighbour in Spanish and another in English, so both kinds of link are on the page.
  picked = [...spanish.values()].sort((a, b) => b.props.event.resolvedDate.localeCompare(a.props.event.resolvedDate))[0];
  const container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
  html = clean(await container.renderToString(es.default, { props: picked.props, params: picked.params, request: new Request(`${SITE}/es${address(picked)}`) }));
}, 240_000);

describe('event pages in Spanish', () => {
  it('exist for the events the index says are translated, each beside its English page', () => {
    expect(spanish.size).toBeGreaterThan(0);
    expect(new Set(spanish.keys())).toEqual(getSeoIndex().spanishEvents);
    for (const [at, p] of spanish) {
      const pair = english.get(at);
      expect(pair, at).toBeDefined();
      expect(p.props.event.lang, at).toBeUndefined();
      expect(p.props.event.detail.length > 0, at).toBe(pair!.props.event.detail.length > 0);
    }
    // Their text is not the English one (a title made of names may be).
    const same = [...spanish].filter(([at, p]) => p.props.event.detail.length > 80 && p.props.event.detail === english.get(at)!.props.event.detail);
    expect(same.map(([at]) => at)).toEqual([]);
  });

  it('is a page in Spanish at its own address, paired with the English one', () => {
    expect(html).toMatch(/<html lang="es"/);
    expect(canonicals(html)).toEqual([`${SITE}/es${address(picked)}`]);
    expect(hreflangs(html)).toEqual({ en: SITE + address(picked), es: `${SITE}/es${address(picked)}`, 'x-default': SITE + address(picked) });
    const article = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).find((b) => b['@type'] === 'NewsArticle');
    expect(article).toMatchObject({ headline: picked.props.event.title, inLanguage: 'es', url: `${SITE}/es${address(picked)}` });
  });

  it('names a share card in Spanish that the card route draws', () => {
    const cards = new Set((CardModule.getStaticPaths() as { params: { tracker: string; eventSlug: string } }[]).map((p) => `${SITE}/og/es/${p.params.tracker}/${p.params.eventSlug}.png`));
    const image = /<meta property="og:image" content="([^"]+)"/.exec(html)![1];
    expect(cards.has(image), image).toBe(true);
  });

  it('links other events in Spanish where they have a page, and marks the English ones', () => {
    const main = /<main[\s\S]*<\/main>/.exec(html)![0];
    const links = [...main.matchAll(/<a [^>]*href="(\/(?:es\/)?[a-z0-9-]+\/events\/[^"#?]+)"[^>]*>/g)].map((m) => ({ tag: m[0], href: m[1] }));
    expect(links.length).toBeGreaterThan(3);
    for (const { tag, href } of links) {
      const at = href.replace(/^\/es\//, '/');
      expect(english.has(at), href).toBe(true);
      if (href.startsWith('/es/')) expect(spanish.has(at), href).toBe(true);
      else expect([spanish.has(at), tag.includes('hreflang="en"')], href).toEqual([false, true]);
    }
  });
});
