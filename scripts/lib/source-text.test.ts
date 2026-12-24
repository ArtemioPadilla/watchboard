import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  blueskyThreadUrl,
  cleanText,
  extractBodyText,
  extractMeta,
  imageGate,
  parseBlueskyPostUrl,
  readBlueskyThread,
  renderSourceTexts,
  SOURCE_TEXT_TOTAL_MAX,
  sourceKindOf,
  type SourceRead,
} from './source-text';
import { findCorroborators, renderCorroborators } from './corroboration';
import { feedSummary } from '../hourly-types';
import { run, type Deps } from '../ci/prefetch-sources';

// The getPostThread answer for a Reuters post of 2026-12-16 (trimmed), as the
// public AppView returned it on 2026-12-20.
const AVATAR = 'https://cdn.bsky.app/img/avatar/plain/did:plc:jbvnehrrdqoulco4rf5gxg5r/bafkreibl5c@jpeg';
const CARD_THUMB = 'https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:jbvnehrrdqoulco4rf5gxg5r/bafkreig3h3@jpeg';
const THREAD = {
  thread: {
    post: {
      author: { handle: 'reuters.com', displayName: 'Reuters', avatar: AVATAR },
      record: {
        createdAt: '2026-12-16T16:15:20Z',
        text: "Yemen's Houthi media say 13 killed in attack on Bedouin tents; report is unconfirmed reut.rs/4D4iRAB",
      },
      embed: {
        $type: 'app.bsky.embed.external#view',
        external: {
          uri: 'https://reut.rs/4D4iRAB',
          title: "Yemen's Houthi media say 13 killed in attack on Bedouin tents; report is unconfirmed",
          description: 'Thirteen people were killed, including eight children and \u200bthree women, in \u2060what Yemen\'s Houthi-run health ministry said was a Saudi attack.',
          thumb: CARD_THUMB,
        },
      },
    },
  },
};

describe('Bluesky', () => {
  it('parses a post URL and builds the AppView request', () => {
    const p = parseBlueskyPostUrl('https://bsky.app/profile/reuters.com/post/3n4seegyvc52p');
    expect(p).toEqual({ handle: 'reuters.com', rkey: '3n4seegyvc52p' });
    expect(blueskyThreadUrl(p!)).toBe(
      'https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=at%3A%2F%2Freuters.com%2Fapp.bsky.feed.post%2F3n4seegyvc52p&depth=0&parentHeight=0',
    );
    expect(parseBlueskyPostUrl('https://bsky.app/profile/reuters.com')).toBeNull();
    expect(parseBlueskyPostUrl('https://example.com/profile/a/post/b')).toBeNull();
  });

  it('reads text, date and the link card, never the author avatar', () => {
    const post = readBlueskyThread(THREAD)!;
    expect(post.createdAt).toBe('2026-12-16T16:15:20Z');
    expect(post.external?.uri).toBe('https://reut.rs/4D4iRAB');
    expect(post.external?.thumb).toBe(CARD_THUMB);
    expect(post.external?.description).not.toMatch(/[\u200b\u2060]/);
    expect(JSON.stringify(post)).not.toContain('avatar');
  });

  it('reads the pictures of an image post and of a quote post with media', () => {
    const images = { $type: 'app.bsky.embed.images#view', images: [{ fullsize: 'https://cdn.bsky.app/img/feed_fullsize/plain/x/y@jpeg', thumb: 'https://cdn.bsky.app/img/feed_thumbnail/plain/x/y@jpeg', alt: 'Smoke over Sanaa' }] };
    expect(readBlueskyThread({ thread: { post: { record: { text: 't' }, embed: images } } })!.images[0].alt).toBe('Smoke over Sanaa');
    const quote = { $type: 'app.bsky.embed.recordWithMedia#view', media: images, record: {} };
    expect(readBlueskyThread({ thread: { post: { record: { text: 't' }, embed: quote } } })!.images).toHaveLength(1);
    expect(readBlueskyThread({})).toBeNull();
  });
});

describe('web pages', () => {
  const html = `<!doctype html><html><head><title>Fallback</title>
    <meta content="Israel protests turn violent" property="og:title">
    <meta property="og:description" content="Demonstrators clashed with police, injuring 29 officers.">
    <meta property="og:image" content="/img/protest.jpg?w=1200&amp;h=630">
    <meta property="article:published_time" content="2026-12-19T22:07:00+00:00">
    <meta property="og:site_name" content="SCMP">
    <link rel="canonical" href="https://www.scmp.com/news/article/3378731">
    </head><body><nav><p>Home News World Sport Business Opinion and more links</p></nav>
    <article><p>Demonstrators in Tel Aviv clashed with police on Friday night, hurling stones and injuring 29 officers.</p>
    <p>Short.</p><figure><p>Caption text that is long enough to count but sits in a figure.</p></figure>
    <p>Prime Minister Benjamin Netanyahu called for the government to be toppled, &ldquo;by any lawful means&rdquo;.</p>
    <p>Subscribe to our newsletter for more.</p></article><script>var p = "<p>not text from a script tag at all</p>";</script></body></html>`;

  it('reads og: and article: meta in any attribute order, and resolves the image', () => {
    expect(extractMeta(html, 'https://www.scmp.com/news/x')).toEqual({
      title: 'Israel protests turn violent',
      description: 'Demonstrators clashed with police, injuring 29 officers.',
      image: 'https://www.scmp.com/img/protest.jpg?w=1200&h=630',
      publishedAt: '2026-12-19T22:07:00.000Z',
      publishedTime: '2026-12-19T22:07:00Z',
      siteName: 'SCMP',
      canonical: 'https://www.scmp.com/news/article/3378731',
    });
  });

  it('takes the article paragraphs, not navigation, captions, scripts or boilerplate', () => {
    const body = extractBodyText(html);
    expect(body).toBe(
      'Demonstrators in Tel Aviv clashed with police on Friday night, hurling stones and injuring 29 officers. Prime Minister Benjamin Netanyahu called for the government to be toppled, “by any lawful means”.',
    );
    expect(extractBodyText(`<article>${'<p>A paragraph long enough to be kept by the extractor here.</p>'.repeat(100)}</article>`, 200).length).toBeLessThanOrEqual(201);
  });

  it('cleans entities, zero-width characters and whitespace', () => {
    expect(cleanText(' a&amp;b\u200b  c&#39;d&#x2014; ')).toBe("a&b c'd—");
  });
});

describe('imageGate', () => {
  it('refuses avatars, logos, page URLs and live blogs; accepts a picture', () => {
    expect(imageGate(AVATAR, [])).toEqual({ ok: false, reason: 'logo' });
    expect(imageGate('https://www.example.com/logo.png', [])).toMatchObject({ ok: false });
    expect(imageGate('https://www.example.com/news/a', ['https://www.example.com/news/a'])).toMatchObject({ ok: false });
    expect(imageGate('https://www.middleeasteye.net/sites/default/files/AFP__WestBank.jpg', ['https://www.middleeasteye.net/live-blog/live-sanaa'])).toEqual({ ok: false, reason: 'live-blog' });
    expect(imageGate(CARD_THUMB, ['https://bsky.app/profile/reuters.com/post/x'])).toEqual({ ok: true });
    expect(imageGate(null, [])).toEqual({ ok: false, reason: 'none' });
  });
});

describe('sourceKindOf and rendering', () => {
  it('sorts URLs by how they can be read', () => {
    expect(sourceKindOf('https://news.google.com/rss/articles/CBMi1')).toBe('aggregator');
    expect(sourceKindOf('https://bsky.app/profile/apnews.com/post/3abc')).toBe('bluesky');
    expect(sourceKindOf('https://www.bbc.com/news/articles/x')).toBe('page');
  });

  it('bounds the SOURCE TEXT block and marks unread sources', () => {
    const big: SourceRead = { url: 'https://a.example/x', kind: 'page', ok: true, title: 't', body: 'word '.repeat(2000), image: null };
    const text = renderSourceTexts(Array.from({ length: 10 }, (_, i) => ({ ...big, url: `https://a.example/${i}` })));
    expect(text.length).toBeLessThanOrEqual(SOURCE_TEXT_TOTAL_MAX);
    expect(text).toMatch(/more source\(s\) left out/);
    expect(renderSourceTexts([{ url: 'https://b.example/x', kind: 'page', ok: false, status: 403, image: null }])).toMatch(/could not be read \(HTTP 403\)/);
    expect(renderSourceTexts([])).toMatch(/no source URL/);
  });
});

describe('feedSummary', () => {
  it('keeps a real description as plain text, bounded', () => {
    expect(feedSummary('<p>Rescuers searched for <b>survivors</b> after the landslide on Tuesday.</p>', 'Landslide in Peru')).toBe(
      'Rescuers searched for survivors after the landslide on Tuesday.',
    );
    expect(feedSummary('x'.repeat(1000))!.length).toBe(400);
  });
  it('drops an empty one and a Google News echo of the headline', () => {
    expect(feedSummary(undefined)).toBeUndefined();
    expect(feedSummary('<a href="https://news.google.com/x">Kerch bridge hit by Ukrainian strike</a>&nbsp;&nbsp;<font>Kyiv Post</font>', 'Kerch bridge hit by Ukrainian strike - Kyiv Post')).toBeUndefined();
  });
});

describe('findCorroborators', () => {
  const NOW = new Date('2026-12-20T12:00:00Z');
  const target = { title: 'Six police officers injured in Tel Aviv protests, Israeli police say', url: 'https://www.scmp.com/news/x' };
  const pool = [
    { title: 'Six police injured as protests in Tel Aviv turn violent', url: 'https://www.theguardian.com/world/2026/dec/19/x', timestamp: '2026-12-19T23:00:00Z' },
    { title: 'Tel Aviv protests: six police injured, says Israeli police', url: 'https://www.theguardian.com/world/2026/dec/19/y', timestamp: '2026-12-19T23:30:00Z' },
    { title: 'Police injured in Tel Aviv protests - Reuters', url: 'https://news.google.com/rss/articles/CBMi', timestamp: '2026-12-19T23:10:00Z' },
    { title: 'Six police injured in Tel Aviv protests', url: 'https://bsky.app/profile/someone.bsky.social/post/1', timestamp: '2026-12-19T23:00:00Z' },
    { title: 'Six police injured in Tel Aviv protests', url: 'https://www.scmp.com/news/other', timestamp: '2026-12-19T23:00:00Z' },
    { title: 'Six police injured in Tel Aviv protests', url: 'https://www.aljazeera.com/news/2026/12/10/old', timestamp: '2026-12-10T10:00:00Z' },
    { title: 'Floods hit Jakarta suburbs', url: 'https://www.bbc.com/news/x', timestamp: '2026-12-19T23:00:00Z' },
  ];

  it('offers each other publisher once, tier ≤ 3, same story, within 72 h', () => {
    const list = findCorroborators([target], pool, NOW);
    expect(list.map((c) => c.publisher)).toEqual(['The Guardian', 'Reuters via Google News']);
    expect(renderCorroborators(list)).toMatch(/\[1\] The Guardian \(tier 2/);
    expect(renderCorroborators([])).toMatch(/none found/);
  });
});

describe('prefetch-sources run (fake network)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prefetch-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('writes the four outputs; a Bluesky post gets its card picture, not the avatar; a 403 is reported', async () => {
    const probed: string[] = [];
    const deps: Deps = {
      fetchJson: async () => ({ status: 200, json: THREAD }),
      fetchHtml: async (url) =>
        url.includes('reut.rs') ? { status: 401, html: '', finalUrl: url } : { status: 403, html: '', finalUrl: url },
      probe: async (url) => {
        probed.push(url);
        return { ok: true };
      },
    };
    const entry = {
      events: [{ summary: 'Houthi media say 13 killed', sources: ['https://bsky.app/profile/reuters.com/post/3n4seegyvc52p', 'https://www.bbc.com/news/articles/x'] }],
    };
    const pool = [
      { title: "Yemen's Houthi media say 13 killed in attack on Bedouin tents", url: 'https://www.aljazeera.com/news/2026/12/16/houthi-13-killed-bedouin-tents', timestamp: '2026-12-16T18:00:00Z' },
    ];
    const { reads } = await run({ entry, pool, outDir: dir, deps, now: new Date('2026-12-17T00:00:00Z'), log: () => {} });
    expect(reads.map((r) => [r.kind, r.ok])).toEqual([['bluesky', true], ['page', false]]);
    const media = JSON.parse(readFileSync(join(dir, 'media-prefetch.json'), 'utf8'));
    expect(media[0]).toMatchObject({ thumbnail: CARD_THUMB, found: true });
    expect(media[1]).toMatchObject({ thumbnail: null, found: false });
    expect(probed).not.toContain(AVATAR);
    expect(readFileSync(join(dir, 'source-text.txt'), 'utf8')).toMatch(/Thirteen people were killed/);
    expect(readFileSync(join(dir, 'corroboration.txt'), 'utf8')).toMatch(/Al Jazeera/);
    expect(JSON.parse(readFileSync(join(dir, 'source-fetch.json'), 'utf8'))).toEqual([
      { url: 'https://bsky.app/profile/reuters.com/post/3n4seegyvc52p', kind: 'bluesky', ok: true, status: 200 },
      { url: 'https://www.bbc.com/news/articles/x', kind: 'page', ok: false, status: 403 },
    ]);
  });
});
