import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { loadAllTrackers } from '../../lib/tracker-registry';
import { loadTrackerData } from '../../lib/data';
import type { FeedMeta } from '../../lib/feed-registry';
import { disclosureLine, withDisclosure } from '../../lib/ai-disclosure';
import { digestFeedItems } from '../../lib/rss-digests';

export const feedMeta: FeedMeta = {
  title: 'Breaking news',
  description: 'Only digest entries flagged as breaking by the heavy-scan AI triage pipeline.',
  cadence: 'every 6h (heavy scan cron)',
  category: 'breaking',
  path: 'rss/breaking.xml',
};

export async function GET(context: APIContext) {
  const trackers = loadAllTrackers().filter(t => t.status !== 'draft');
  const base = import.meta.env.BASE_URL || '/';
  const basePath = base.endsWith('/') ? base : `${base}/`;

  // Collect breaking digest entries from all trackers
  const items: { title: string; pubDate: Date; description: string; link: string; customData: string }[] = [];

  for (const tracker of trackers) {
    try {
      const data = loadTrackerData(tracker.slug, tracker.eraLabel);
      const breaking = digestFeedItems(tracker.slug, data.digests, data.timeline ?? [], basePath, context.site!, (d) => d.source === 'breaking');
      for (const item of breaking) {
        items.push({
          title: item.title,
          pubDate: item.pubDate,
          // E6-01: every AI-written item carries the label line.
          description: withDisclosure(item.digest.summary),
          link: item.link,
          customData: item.customData.replace(/<category>[^<]*<\/category>/, '<category>breaking</category>'),
        });
      }
    } catch {
      // Tracker may not have data or digests yet
    }
  }

  // Sort by date descending
  items.sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime());

  return rss({
    title: 'Watchboard — Breaking News',
    description: `Breaking news updates across all Watchboard trackers. ${disclosureLine()}`,
    site: context.site!,
    items: items.slice(0, 50),
    customData: '<language>en-us</language>',
  });
}
