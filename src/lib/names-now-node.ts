/** names-now-node.ts — /api/names/{id}.json: a name in a line, for who follows one (plan 4.1). Build only. */
import { eventTitle } from './event-link';
import { NOW_IDS, type TopicNow } from './followed-topics';
import { entityLabel } from './ontology/entity-pages';
import { getEntityPages } from './ontology/entity-pages-node';

export function loadNamesNow(): TopicNow[] {
  // The names a topic is about too: who followed one before the topic took its page still gets its news.
  return [...getEntityPages().values()].flatMap((p): TopicNow[] => {
    const newest = p.items[0];
    if (!newest) return [];
    const name = entityLabel(p.labels, 'en');
    const es = entityLabel(p.labels, 'es');
    const title = eventTitle(newest.title, 'es');
    return [{
      slug: p.id, name, ...(es !== name ? { nameEs: es } : {}),
      headline: newest.title, ...(title.lang ? {} : { headlineEs: title.text }),
      day: newest.date,
      ids: p.items.slice(0, NOW_IDS).map((i) => i.id),
    }];
  });
}
