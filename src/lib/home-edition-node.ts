/** home-edition-node.ts — the top of the home page from the files on disk. Build only. */
import type { Locale } from '../i18n/translations';
import { buildEditionView, loadEditions } from './edition-page';
import { homeEdition, homeTopics, type HomeLead } from './home-edition';
import { siteMenu } from './site-menu';
import { loadTopicRows } from './topics-node';

export function loadHomeLead(locale: Locale, basePath: string): HomeLead | null {
  const text = locale === 'es' ? 'es' : 'en';
  const [latest] = loadEditions();
  if (latest) return homeEdition(buildEditionView(latest, text, basePath), locale, basePath);
  const topics = siteMenu(locale, basePath).items.find((i) => i.id === 'topics')!.href;
  const rows = loadTopicRows(text, basePath).map((r) => (r.headline && (locale === 'fr' || locale === 'pt') ? { ...r, headline: { text: r.headline.text, lang: 'en' as const } } : r));
  return homeTopics(rows, locale, basePath, topics);
}
