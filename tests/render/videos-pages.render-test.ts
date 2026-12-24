/** The videos on the site: /videos/, /es/videos/ and the edition of the day, each in its own language, and nothing where there is none. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import type { SiteVideo } from '../../src/lib/site-videos';

const mocked = vi.hoisted(() => ({ videos: [] as unknown[] }));
vi.mock('../../src/lib/site-videos-node', () => ({ loadSiteVideos: () => mocked.videos }));

const video = (lang: 'en' | 'es', over: Partial<SiteVideo> = {}): SiteVideo => ({
  version: 1, format: 'brief', date: '2026-12-24', lang, seconds: 51.3,
  stories: [{ slug: 'mexico', name: 'Mexico', headline: `Headline ${lang}` }, { slug: 'no-such-topic', name: 'Gone', headline: 'Of a topic that is gone' }],
  script: [`Spoken ${lang}.`], ...over,
});
let container: AstroContainer;
const render = async (load: () => Promise<{ default: unknown }>, path: string) =>
  container.renderToString((await load()).default as never, { request: new Request(`https://watchboard.dev${path}`) });
const en = () => render(() => import('../../src/pages/videos.astro'), '/videos/');
const es = () => render(() => import('../../src/pages/es/videos.astro'), '/es/videos/');

beforeAll(async () => { container = await AstroContainer.create(); });
beforeEach(() => { mocked.videos = [video('en'), video('es'), video('en', { format: 'deepdive', title: 'One story, explained', stories: [{ slug: 'mexico', name: 'Mexico', headline: 'One story, explained' }] })]; });

describe('/videos/', () => {
  it('plays the English ones, loading nothing before the press', async () => {
    const html = await en();
    expect(html.match(/<video /g)).toHaveLength(2);
    expect(html).toContain('src="/_videos/brief-2026-12-24.en.mp4"');
    expect(html).toContain('poster="/_videos/deepdive-2026-12-24.en.jpg"');
    expect(html).not.toMatch(/<video(?![^>]*preload="none")/);
    expect(html).not.toMatch(/<video[^>]*autoplay/);
    expect(html).not.toContain('.es.mp4');
    expect(html).toContain('One story, explained');
    expect(html).toContain('Spoken en.');
  });

  it('links the topics that have a page, and only those', async () => {
    const html = await en();
    expect(html).toContain('href="/mexico/"');
    expect(html).toContain('Of a topic that is gone');
    expect(html).not.toContain('href="/no-such-topic/"');
  });

  it('the Spanish page plays the Spanish cut and points at the English page', async () => {
    const html = await es();
    expect(html.match(/<video /g)).toHaveLength(1);
    expect(html).toContain('src="/_videos/brief-2026-12-24.es.mp4"');
    expect(html).toContain('href="/es/mexico/"');
    expect(html).toContain('hreflang="en"');
  });

  it('says so when there is none', async () => {
    mocked.videos = [];
    const html = await es();
    expect(html).not.toContain('<video');
    expect(html).toContain('data-testid="videos-none"');
  });
});
