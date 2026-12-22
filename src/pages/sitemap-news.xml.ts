/**
 * Google News sitemap — lists events published in the last 48 hours.
 * The rules (canonical URLs, thin trackers left out) live in
 * src/lib/news-sitemap.ts.
 */
import type { APIRoute } from 'astro';
import { loadAllTrackers } from '../lib/tracker-registry';
import { loadTrackerData } from '../lib/data';
import { flattenTimelineEvents } from '../lib/timeline-utils';
import { eventTitle } from '../lib/event-link';
import { getSeoIndex } from '../lib/seo-index';
import { buildNewsSitemap, type NewsSitemapTracker } from '../lib/news-sitemap';

export const GET: APIRoute = ({ site }) => {
  const siteUrl = site?.toString().replace(/\/$/, '') || 'https://watchboard.dev';
  const base = import.meta.env.BASE_URL || '/';
  const basePath = base.endsWith('/') ? base : `${base}/`;
  const trackers: NewsSitemapTracker[] = [];
  for (const t of loadAllTrackers().filter(t => t.status !== 'draft')) {
    try {
      const data = loadTrackerData(t.slug, t.eraLabel);
      trackers.push({ slug: t.slug, events: flattenTimelineEvents(data.timeline).map((ev) => {
        const es = eventTitle(ev.title, 'es');
        return { id: ev.id, title: ev.title, resolvedDate: ev.resolvedDate, ...(es.lang ? {} : { titleEs: es.text }) };
      }) });
    } catch {
      continue;
    }
  }

  const xml = buildNewsSitemap({ siteUrl, basePath, now: new Date(), index: getSeoIndex(), trackers });
  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
