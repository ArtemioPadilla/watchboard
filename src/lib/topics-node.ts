/** topics-node.ts — the rows of /topics/, from the same payload the home page shows. Build only. */
import { localePrefix, type Locale } from '../i18n/translations';
import { localizedHeadline } from './fallback-lang';
import { homepageTracker } from './homepage-trackers';
import { topicName } from './local-text';
import { loadAllTrackers } from './tracker-registry';
import { topicState, type TopicRow } from './topics-page';

export function loadTopicRows(locale: Locale, basePath: string, now = Date.now()): TopicRow[] {
  const today = new Date(now).toISOString().slice(0, 10);
  return loadAllTrackers().filter((t) => t.status !== 'draft').map((t): TopicRow => {
    const h = homepageTracker(t, locale, now);
    const { text, lang } = localizedHeadline(locale, h.headline, h.ownHeadline);
    const headline = text ? { text, ...(lang ? { lang } : {}) } : undefined;
    return {
      slug: t.slug,
      name: topicName(t.slug, t.shortName, locale),
      ...(t.icon ? { icon: t.icon } : {}),
      href: `${basePath}${localePrefix(locale)}${t.slug}/`,
      domain: t.domain ?? 'tracker',
      ...(t.region ? { region: t.region } : {}),
      ...(headline ? { headline } : {}),
      updated: (h.lastUpdated ?? t.startDate).slice(0, 10),
      state: topicState(t, today),
      activity: h.activity?.score ?? 0,
    };
  });
}
