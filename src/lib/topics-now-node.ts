/** topics-now-node.ts — /api/topics-now.json: every topic in a line, with its newest event and, for a country, what others tell of it. Build only. */
import { countryNews, newestEvents, newestOf } from './country-topics-node';
import { NOW_IDS, type TopicNow } from './followed-topics';
import { homepageTracker } from './homepage-trackers';
import { topicName } from './local-text';
import { topicOpen } from './page-frame';
import type { Translated } from './topic-facts';
import { hasSpanishPage } from './event-link';
import type { TrackerConfig } from './tracker-config';
import { loadAllTrackers } from './tracker-registry';

const LOCALES = [['es', 'Es'], ['fr', 'Fr'], ['pt', 'Pt']] as const;
const named = (t: TrackerConfig): Pick<TopicNow, 'name'> => ({
  name: t.shortName,
  ...Object.fromEntries(LOCALES.map(([l, L]) => [`name${L}`, topicName(t.slug, t.shortName, l)]).filter(([, n]) => n !== t.shortName)),
});
const told = (title: Translated): Pick<TopicNow, 'headline'> => ({ headline: title.text, ...Object.fromEntries(LOCALES.flatMap(([l, L]) => (title[l] ? [[`headline${L}`, title[l]]] : []))) });

/** Which event it tells, so that its headline opens that story and not the top of the topic. */
const story = (tracker: string, e: { id: string; day: string }): Pick<TopicNow, 'event' | 'esPage'> => ({ event: e.id, ...(hasSpanishPage({ tracker, id: e.id, day: e.day }) ? { esPage: true as const } : {}) });

export function loadTopicsNow(now = Date.now()): TopicNow[] {
  const today = new Date(now).toISOString().slice(0, 10);
  return loadAllTrackers().filter((t) => t.status !== 'draft').map((t): TopicNow => {
    const newest = newestOf(t);
    const also = countryNews(t);
    // With no event yet, its opening text and the day that was written.
    const opening = newest ? undefined : homepageTracker(t, 'es', now);
    return {
      slug: t.slug,
      ...named(t),
      ...(t.icon ? { icon: t.icon } : {}),
      ...(t.domain ? { domain: t.domain } : {}),
      ...(t.region ? { region: t.region } : {}),
      ...(t.status === 'active' && topicOpen(t, today) ? { open: true as const } : {}),
      ...(newest ? told(newest.title) : opening?.headline ? told({ text: opening.headline, es: opening.ownHeadline }) : {}),
      ...(newest ? story(t.slug, newest) : {}),
      day: newest?.day ?? (opening?.lastUpdated ?? t.startDate).slice(0, 10),
      ...(also ? { also: { slug: also.topic.slug, ...named(also.topic), ...told(also.title) as { headline: string }, ...story(also.topic.slug, also), day: also.day } } : {}),
      ids: newestEvents(t).slice(0, NOW_IDS).map((e) => e.id),
    };
  });
}
