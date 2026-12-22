import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import type { FeedMeta } from '../../lib/feed-registry';
import { disclosureLine } from '../../lib/ai-disclosure';
import { editionFeedItem } from '../../lib/edition-feed';
import { buildEditionView, loadEditions } from '../../lib/edition-page';

export const feedMeta: FeedMeta = {
  title: 'Today, in five stories',
  description: 'One item a day: up to five stories with their sources, and the dates ahead.',
  cadence: 'daily, around 12:10 UTC',
  category: 'global',
  path: 'rss/today.xml',
};

const ITEMS = 30;

export function GET(context: APIContext) {
  const base = import.meta.env.BASE_URL || '/';
  const site = context.site!.href;
  return rss({
    title: 'Watchboard — Today',
    description: `${feedMeta.description} ${disclosureLine({ locale: 'en' })}`,
    site: context.site!,
    items: loadEditions().slice(0, ITEMS).map((e) => editionFeedItem(buildEditionView(e, 'en', base), 'en', e.generatedAt, site, base)),
    customData: '<language>en-us</language>',
  });
}
