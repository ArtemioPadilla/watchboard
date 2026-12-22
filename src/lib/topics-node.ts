/** topics-node.ts — the rows of /topics/, from the same payload the home page shows. Build only. */
import { homepageTracker } from './homepage-trackers';
import { trackerNameEs } from './tracker-names-es';
import { loadAllTrackers } from './tracker-registry';
import { topicState, type TopicRow } from './topics-page';

export function loadTopicRows(locale: 'en' | 'es', basePath: string, now = Date.now()): TopicRow[] {
  const today = new Date(now).toISOString().slice(0, 10);
  return loadAllTrackers().filter((t) => t.status !== 'draft').map((t): TopicRow => {
    const h = homepageTracker(t, locale, now);
    const headline = locale === 'es' && h.headlineEs ? { text: h.headlineEs } : h.headline ? { text: h.headline, ...(locale === 'es' ? { lang: 'en' as const } : {}) } : undefined;
    return {
      slug: t.slug,
      name: (locale === 'es' ? trackerNameEs(t.slug) : null) ?? t.shortName,
      ...(t.icon ? { icon: t.icon } : {}),
      href: `${basePath}${locale === 'es' ? 'es/' : ''}${t.slug}/`,
      domain: t.domain ?? 'tracker',
      ...(headline ? { headline } : {}),
      updated: (h.lastUpdated ?? t.startDate).slice(0, 10),
      state: topicState(t, today),
      activity: h.activity?.score ?? 0,
    };
  });
}
