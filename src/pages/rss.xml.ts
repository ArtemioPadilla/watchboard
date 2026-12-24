import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { loadAllTrackers } from '../lib/tracker-registry';
import { loadTrackerData } from '../lib/data';
import type { FeedMeta } from '../lib/feed-registry';
import { disclosureLine } from '../lib/ai-disclosure';
import { topicFeedItems, type FeedItem } from '../lib/rss-digests';

export const feedMeta: FeedMeta = {
  title: 'Every topic',
  description: 'What changed in every topic in the last three days, newest first. The default site-wide feed.',
  cadence: 'several times a day',
  category: 'global',
  path: 'rss.xml',
};

/** A busy day files 200 events: a cut at 50 lost what a reader who looks once a day had not seen. */
const DAYS = 3;
const MAX_ITEMS = 500;

export async function GET(context: APIContext) {
  const trackers = loadAllTrackers().filter(t => t.status !== 'draft');
  const base = import.meta.env.BASE_URL || '/';
  const basePath = base.endsWith('/') ? base : `${base}/`;

  const items: FeedItem[] = [];
  for (const tracker of trackers) {
    try {
      const data = loadTrackerData(tracker.slug, tracker.eraLabel);
      items.push(...topicFeedItems(tracker.slug, data.digests, data.timeline ?? [], basePath, context.site!, { days: DAYS }));
    } catch {
      // Tracker may not have data or digests yet
    }
  }

  // Sort by date descending
  items.sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime());

  return rss({
    title: 'Watchboard — every topic',
    description: `What changed in every topic. ${disclosureLine()}`,
    site: context.site!,
    items: items.slice(0, MAX_ITEMS),
    customData: '<language>en-us</language>',
  });
}
