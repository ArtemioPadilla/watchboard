import rss from '@astrojs/rss';
import type { APIContext, GetStaticPaths } from 'astro';
import { loadAllTrackers } from '../../lib/tracker-registry';
import { loadTrackerData } from '../../lib/data';
import { disclosureLine } from '../../lib/ai-disclosure';
import { topicFeedItems } from '../../lib/rss-digests';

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

  // The events of "What changed" (src/lib/rss-digests.ts).
  const items = topicFeedItems(config.slug, data.digests, data.timeline ?? [], basePath, context.site!, { atLeast: 30 }).slice(0, 200);

  return rss({
    title: `${config.shortName} — Watchboard`,
    description: `What changed in ${config.shortName}. ${disclosureLine()}`,
    site: context.site!,
    items,
    customData: '<language>en-us</language>',
  });
}
