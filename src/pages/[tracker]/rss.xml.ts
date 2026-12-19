import rss from '@astrojs/rss';
import type { APIContext, GetStaticPaths } from 'astro';
import { loadAllTrackers } from '../../lib/tracker-registry';
import { loadTrackerData } from '../../lib/data';
import { disclosureLine, withDisclosure } from '../../lib/ai-disclosure';
import { digestFeedItems } from '../../lib/rss-digests';

export const getStaticPaths: GetStaticPaths = () => {
  const trackers = loadAllTrackers().filter(t => t.status !== 'draft');
  return trackers.map(t => ({
    params: { tracker: t.slug },
    props: { config: t },
  }));
};

export async function GET(context: APIContext) {
  const { config } = context.props as { config: ReturnType<typeof loadAllTrackers>[number] };
  const base = import.meta.env.BASE_URL || '/';
  const basePath = base.endsWith('/') ? base : `${base}/`;
  const data = loadTrackerData(config.slug, config.eraLabel);

  // Links the digest's event page (else the dashboard), dated by
  // generatedAt, hollow digests left out (src/lib/rss-digests.ts).
  const items = digestFeedItems(config.slug, data.digests, data.timeline ?? [], basePath, context.site!)
    .map((item) => ({
      title: item.title,
      pubDate: item.pubDate,
      // E6-01: every AI-written item carries the label line.
      description: withDisclosure(item.digest.summary),
      link: item.link,
      customData: item.customData,
    }))
    .sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime())
    .slice(0, 50);

  return rss({
    title: `${config.name} — Watchboard Updates`,
    description: `Latest data updates for ${config.name}. ${disclosureLine()}`,
    site: context.site!,
    items,
    customData: '<language>en-us</language>',
  });
}
