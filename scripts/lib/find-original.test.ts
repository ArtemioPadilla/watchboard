import { describe, expect, it } from 'vitest';
import { findOriginal, hostsOfOutlet, readSitemap, sameHeadline, type Getter } from './find-original';

const news = `<?xml version="1.0"?><urlset>
<url><loc>https://www.excelsior.com.mx/otra/1</loc><news:news><news:publication_date>2026-12-22T01:00:00Z</news:publication_date><news:title><![CDATA[Otra cosa pasa en Sinaloa hoy]]></news:title></news:news></url>
<url><loc>https://www.excelsior.com.mx/nacional/asegura-inhabilita-ejercito/1755</loc><news:news><news:publication_date>2026-12-21T19:42:00-06:00</news:publication_date><news:title><![CDATA[Asegura e inhabilita el Ej&eacute;rcito 15 &aacute;reas de concentraci&oacute;n de precursores en Sinaloa]]></news:title></news:news></url>
</urlset>`;
const site = (pages: Record<string, string>): { get: Getter; asked: string[] } => {
  const asked: string[] = [];
  return { asked, get: async (url) => { asked.push(url); return pages[url] ? { status: 200, text: pages[url] } : { status: 404, text: '' }; } };
};
const HEADLINE = 'Asegura e inhabilita el Ejército 15 áreas de concentración de precursores en Sinaloa';

describe('the outlet page behind a Google News link (audit h5a 23)', () => {
  it('finds it by its headline in the news sitemap the outlet declares, with its date', async () => {
    const { get, asked } = site({
      'https://www.excelsior.com.mx/robots.txt': 'User-agent: *\nSitemap: https://www.excelsior.com.mx/sitemap-video.xml\nSitemap: https://www.excelsior.com.mx/sitemap-google-news.xml\n',
      'https://www.excelsior.com.mx/sitemap-google-news.xml': news,
    });
    expect(await findOriginal(HEADLINE, ['excelsior.com.mx'], get)).toEqual({ url: 'https://www.excelsior.com.mx/nacional/asegura-inhabilita-ejercito/1755', title: HEADLINE, publishedAt: '2026-12-21T19:42:00-06:00' });
    expect(asked.some((u) => u.includes('video'))).toBe(false);
  });
  it('follows an index to the month of the story', async () => {
    const { get } = site({
      'https://www.jpost.com/robots.txt': 'Sitemap: https://www.jpost.com/index.xml',
      'https://www.jpost.com/index.xml': '<sitemapindex><sitemap><loc>https://www.jpost.com/map-2025-01.xml</loc></sitemap><sitemap><loc>https://www.jpost.com/map-2026-12.xml</loc></sitemap></sitemapindex>',
      'https://www.jpost.com/map-2026-12.xml': '<urlset><url><loc>https://www.jpost.com/news/idf-kills-hamas-naval-officer-implicated-in-abduction</loc></url></urlset>',
    });
    expect((await findOriginal('IDF kills Hamas naval officer implicated in abduction of soldiers', ['jpost.com'], get, { around: '2026-12-24' }))?.url).toContain('idf-kills-hamas');
  });
  it('takes no other story, no other host and no answer to a site that refuses', async () => {
    expect(sameHeadline('Strike kills 12 in northern Gaza refugee camp', { url: 'https://x.com/a', title: 'Strike kills 4 in northern Gaza refugee camp' })).toBe(false);
    const { get } = site({
      'https://www.a.com/robots.txt': 'Sitemap: https://www.a.com/news.xml',
      'https://www.a.com/news.xml': news,
    });
    expect(await findOriginal(HEADLINE, ['a.com'], get)).toBeNull();
    expect(await findOriginal(HEADLINE, ['refuses.com'], async () => ({ status: 403, text: 'Just a moment...' }))).toBeNull();
    expect(await findOriginal(HEADLINE, ['excelsior.com.mx'], site({ 'https://www.excelsior.com.mx/robots.txt': 'Sitemap: https://www.excelsior.com.mx/n.xml', 'https://www.excelsior.com.mx/n.xml': news }).get, { around: '2026-12-10' })).toBeNull();
    expect(await findOriginal('Four dead', ['a.com'], get)).toBeNull();
  });
  it('knows an outlet by the name Google News gives', () => {
    expect(hostsOfOutlet('Haaretz (via Google News)')).toEqual(['haaretz.com']);
    expect(hostsOfOutlet('Khao Sod', () => ['khaosod.co.th'])).toEqual(['khaosod.co.th']);
    expect(readSitemap(news).entries).toHaveLength(2);
  });
});
