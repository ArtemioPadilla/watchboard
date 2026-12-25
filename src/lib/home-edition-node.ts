/** home-edition-node.ts — the top of the home page from the files on disk. Build only. */
import type { Locale } from '../i18n/translations';
import { buildEditionView, editionTracker, loadEditions } from './edition-page';
import { homeEdition, homeTopics, type HomeLead } from './home-edition';
import { siteMenu } from './site-menu';
import { loadTopicRows } from './topics-node';

export function loadHomeLead(locale: Locale, basePath: string): HomeLead | null {
  const text = locale === 'es' ? 'es' : 'en';
  const [latest] = loadEditions();
  if (latest) return homeEdition(buildEditionView(latest, text, basePath), locale, basePath, (slug) => editionTracker(slug, locale)?.name);
  const topics = siteMenu(locale, basePath).items.find((i) => i.id === 'topics')!.href;
  return homeTopics(loadTopicRows(locale, basePath), locale, basePath, topics);
}
