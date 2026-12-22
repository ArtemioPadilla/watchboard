/**
 * Google News sitemap body (`/sitemap-news.xml`): the event pages of the last
 * 48 hours. Pure, so the route stays a thin loader and the rules are tested.
 *
 *  - every `<loc>` is the page's canonical URL, trailing slash included
 *    (`eventPermalink`): the slash-less form answered 301 for all 89 URLs on
 *    2026-12-19;
 *  - events of a thin tracker are left out: their pages carry `noindex`
 *    (`isNoindexPath`, the same index BaseLayout and the main sitemap use),
 *    and 7 of the 89 URLs were such pages;
 *  - an event with a page in Spanish has an entry of its own for it (plan 3.2).
 */
import { eventPermalink, spanishBase } from './event-slug';
import { isNoindexPath, type SeoIndex } from './seo';

export interface NewsSitemapEvent {
  id: string;
  title: string;
  /** Its title in Spanish, when it is translated. */
  titleEs?: string;
  resolvedDate: string;
}

export interface NewsSitemapTracker {
  slug: string;
  events: readonly NewsSitemapEvent[];
}

export const NEWS_WINDOW_HOURS = 48;

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildNewsSitemap(opts: {
  siteUrl: string;
  basePath: string;
  now: Date;
  index: SeoIndex;
  trackers: readonly NewsSitemapTracker[];
}): string {
  const { siteUrl, basePath, now, index } = opts;
  const cutoffStr = new Date(now.getTime() - NEWS_WINDOW_HOURS * 3_600_000).toISOString().slice(0, 10);
  const entries: string[] = [];
  for (const t of opts.trackers) {
    for (const ev of t.events) {
      if (ev.resolvedDate < cutoffStr) continue;
      const path = eventPermalink(t.slug, ev.resolvedDate, ev.id, basePath);
      if (isNoindexPath(path, basePath, index)) continue;
      const pages = [{ path, language: 'en', title: ev.title }];
      if (ev.titleEs && index.spanishEvents?.has(eventPermalink(t.slug, ev.resolvedDate, ev.id))) {
        pages.push({ path: eventPermalink(t.slug, ev.resolvedDate, ev.id, spanishBase(basePath)), language: 'es', title: ev.titleEs });
      }
      entries.push(...pages.map((page) => `  <url>
    <loc>${escapeXml(`${siteUrl}${page.path}`)}</loc>
    <news:news>
      <news:publication>
        <news:name>Watchboard</news:name>
        <news:language>${page.language}</news:language>
      </news:publication>
      <news:publication_date>${ev.resolvedDate}</news:publication_date>
      <news:title>${escapeXml(page.title)}</news:title>
    </news:news>
  </url>`));
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
${entries.join('\n')}
</urlset>`;
}
