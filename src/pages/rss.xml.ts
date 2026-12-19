import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { loadAllTrackers } from '../lib/tracker-registry';
import { loadTrackerData } from '../lib/data';
import type { FeedMeta } from '../lib/feed-registry';
import { disclosureLine, withDisclosure } from '../lib/ai-disclosure';
import { digestFeedItems } from '../lib/rss-digests';

export const feedMeta: FeedMeta = {
  title: 'All trackers — global digest',
  description: 'Every digest entry from every active tracker, sorted newest-first. The default site-wide feed.',
  cadence: 'on each nightly data update (~daily)',
  category: 'global',
  path: 'rss.xml',
};

export async function GET(context: APIContext) {
  const trackers = loadAllTrackers().filter(t => t.status !== 'draft');
  const base = import.meta.env.BASE_URL || '/';
  const basePath = base.endsWith('/') ? base : `${base}/`;

  // Collect digest entries from all trackers
  const items: { title: string; pubDate: Date; description: string; link: string; customData: string }[] = [];

  for (const tracker of trackers) {
    try {
      const data = loadTrackerData(tracker.slug, tracker.eraLabel);
      // Links the digest's event page (else the dashboard), dated by
      // generatedAt, hollow digests left out (src/lib/rss-digests.ts).
      for (const item of digestFeedItems(tracker.slug, data.digests, data.timeline ?? [], basePath, context.site!)) {
        items.push({
          title: item.title,
          pubDate: item.pubDate,
          // E6-01: every AI-written item carries the label line.
          description: withDisclosure(item.digest.summary),
          link: item.link,
          customData: item.customData,
        });
      }
    } catch {
      // Tracker may not have data or digests yet
    }
  }

  // Sort by date descending
  items.sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime());

  return rss({
    title: 'Watchboard — Intelligence Dashboard Updates',
    description: `Latest data updates across all Watchboard trackers. ${disclosureLine()}`,
    site: context.site!,
    items: items.slice(0, 50),
    customData: '<language>en-us</language>',
  });
}
