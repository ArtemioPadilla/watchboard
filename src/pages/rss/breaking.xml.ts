import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { loadAllTrackers } from '../../lib/tracker-registry';
import { loadTrackerData } from '../../lib/data';
import type { FeedMeta } from '../../lib/feed-registry';
import { disclosureLine } from '../../lib/ai-disclosure';
import { breakingFeedItems, type FeedItem } from '../../lib/rss-digests';

export const feedMeta: FeedMeta = {
  title: 'Breaking news',
  description: 'The events that went into the topics as urgent news, minutes to hours after they were reported.',
  cadence: 'several times a day',
  category: 'breaking',
  path: 'rss/breaking.xml',
};

export async function GET(context: APIContext) {
  const trackers = loadAllTrackers().filter(t => t.status !== 'draft');
  const base = import.meta.env.BASE_URL || '/';
  const basePath = base.endsWith('/') ? base : `${base}/`;

  const items: FeedItem[] = [];
  for (const tracker of trackers) {
    try {
      const data = loadTrackerData(tracker.slug, tracker.eraLabel);
      items.push(...breakingFeedItems(tracker.slug, data.digests, data.timeline ?? [], basePath, context.site!));
    } catch {
      // Tracker may not have data or digests yet
    }
  }

  // Sort by date descending
  items.sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime());

  return rss({
    title: 'Watchboard — urgent news',
    description: `Urgent news in every topic. ${disclosureLine()}`,
    site: context.site!,
    items: items.slice(0, 100),
    customData: '<language>en-us</language>',
  });
}
