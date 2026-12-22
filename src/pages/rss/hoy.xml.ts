import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import type { FeedMeta } from '../../lib/feed-registry';
import { disclosureLine } from '../../lib/ai-disclosure';
import { editionFeedItem } from '../../lib/edition-feed';
import { buildEditionView, loadEditions } from '../../lib/edition-page';

export const feedMeta: FeedMeta = {
  title: 'Hoy, en cinco historias (español)',
  description: 'Una entrada al día: hasta cinco historias con sus fuentes, y las fechas que vienen.',
  cadence: 'daily, around 12:10 UTC',
  category: 'global',
  path: 'rss/hoy.xml',
};

const ITEMS = 30;

export function GET(context: APIContext) {
  const base = import.meta.env.BASE_URL || '/';
  const site = context.site!.href;
  return rss({
    title: 'Watchboard — Hoy',
    description: `${feedMeta.description} ${disclosureLine({ locale: 'es' })}`,
    site: context.site!,
    items: loadEditions().slice(0, ITEMS).map((e) => editionFeedItem(buildEditionView(e, 'es', base), 'es', e.generatedAt, site, base)),
    customData: '<language>es-mx</language>',
  });
}
