import { describe, expect, it } from 'vitest';
import { pageConfirms, settleEvent, withoutReadFailure, type LinkDeps } from '../scripts/settle-original-links';

const GN = 'https://news.google.com/rss/articles/CBMi1?oc=5';
const ARTICLE = 'https://www.excelsior.com.mx/nacional/asegura/1755';
const POST = 'https://bsky.app/profile/kyivindependent.com/post/3n5apsbuh3k2c';
const FP7 = 'https://kyivindependent.com/ukraine-fp7-strike/';
const page = (body: string) => ({ status: 200, finalUrl: ARTICLE, html: `<html><head><meta property="og:title" content="t"></head><article><p>${body}</p></article></html>` });
const deps = (over: Partial<LinkDeps> = {}): LinkDeps => ({
  headlines: new Map([['news.google.com/rss/articles/CBMi1', 'Asegura el Ejército 15 áreas de precursores en Sinaloa - Excélsior']]),
  hosts: () => [],
  get: async (url) => (url.endsWith('robots.txt')
    ? { status: 200, text: 'Sitemap: https://www.excelsior.com.mx/news.xml' }
    : { status: 200, text: `<urlset><url><loc>${ARTICLE}</loc><news:title>Asegura el Ejército 15 áreas de precursores en Sinaloa</news:title></url></urlset>` }),
  page: {
    fetchHtml: async () => page('The army disabled 15 chemical precursor sites in Sinaloa between December 13 and 21, in Culiacán and Cosalá, it said.'),
    fetchJson: async () => ({ status: 200, json: { thread: { post: { author: { handle: 'kyivindependent.com' }, record: { text: 'Ukraine used its own missile.' }, embed: { external: { uri: `${FP7}?utm_source=bsky`, title: 'Ukraine uses FP-7' } } } } } }),
  },
  ...over,
});

describe('an event cites the outlet, not where the headline was found', () => {
  it('swaps a Google News link for the article, and drops the note that it could not be opened', async () => {
    const ev = {
      id: 'e', title: 'Army disables 15 chemical precursor sites in Sinaloa', confidenceReason: 'Only a Google News link was available and the page could not be opened.',
      sources: [{ name: 'Excélsior (via Google News)', url: GN, tier: 4 }], media: [{ type: 'article', url: GN }],
    };
    const [swap] = await settleEvent(ev, '2026-12-22', deps());
    expect(swap).toMatchObject({ to: ARTICLE, read: true });
    expect(ev.sources).toEqual([{ name: 'Excélsior', url: ARTICLE, tier: 2 }]);
    expect(ev.media[0].url).toBe(ARTICLE);
    expect(ev).not.toHaveProperty('confidenceReason');
  });
  it('keeps the note when the page says something else', async () => {
    const ev = { id: 'e', title: 'Army disables 15 chemical precursor sites in Sinaloa', confidenceReason: 'The page could not be opened.', sources: [{ name: 'Excélsior (via Google News)', url: GN, tier: 4 }] };
    await settleEvent(ev, '2026-12-22', deps({ page: { ...deps().page, fetchHtml: async () => page('Subscribe to keep reading this and many other stories on our site today.') } }));
    expect(ev.confidenceReason).toBe('The page could not be opened.');
  });
  it('takes the article a post of the outlet links (audit h1b 33)', async () => {
    const ev = { id: 'e', title: 'Zelensky: FP-7 hit its target', sources: [{ name: 'Kyiv Independent (Bluesky)', url: POST, tier: 2 }, { name: 'Ukrinform', url: 'https://www.ukrinform.net/a', tier: 2 }] };
    await settleEvent(ev, '2026-12-22', deps());
    expect(ev.sources[0]).toEqual({ name: 'Kyiv Independent', url: FP7, tier: 2 });
  });
  it('leaves what it cannot find as it was', async () => {
    const ev = { id: 'e', title: 'Army disables 15 sites', sources: [{ name: 'Google News (aggregated headline)', url: 'https://news.google.com/rss/articles/other', tier: 4 }] };
    expect(await settleEvent(ev, '2026-12-22', deps())).toEqual([]);
    expect(ev.sources[0].name).toBe('Google News (aggregated headline)');
  });
  it('reads agreement from the figures and the words', () => {
    expect(pageConfirms('Bomb kills at least 27 in Tirah valley', 'A bomb at a funeral in the Tirah valley kills at least 10 people')).toBe(false);
    expect(withoutReadFailure('The toll is from police. The article could not be opened.')).toBe('The toll is from police.');
  });
});
