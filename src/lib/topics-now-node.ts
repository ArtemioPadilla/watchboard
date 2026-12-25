/** topics-now-node.ts — /api/topics-now.json: every topic in a line, with its newest event and, for a country, what others tell of it. Build only. */
import { countryNews, newestEvents, newestOf } from './country-topics-node';
import { NOW_IDS, type TopicNow } from './followed-topics';
import { homepageTracker } from './homepage-trackers';
import { topicName } from './local-text';
import { topicOpen } from './page-frame';
import type { TrackerConfig } from './tracker-config';
import { loadAllTrackers } from './tracker-registry';

const named = (t: TrackerConfig): { name: string; nameEs?: string } => {
  const es = topicName(t.slug, t.shortName, 'es');
  return { name: t.shortName, ...(es !== t.shortName ? { nameEs: es } : {}) };
};

export function loadTopicsNow(now = Date.now()): TopicNow[] {
  const today = new Date(now).toISOString().slice(0, 10);
  return loadAllTrackers().filter((t) => t.status !== 'draft').map((t): TopicNow => {
    const newest = newestOf(t);
    const also = countryNews(t);
    const told = (title: { text: string; es?: string }) => ({ headline: title.text, ...(title.es ? { headlineEs: title.es } : {}) });
    // With no event yet, its opening text and the day that was written.
    const opening = newest ? undefined : homepageTracker(t, 'es', now);
    return {
      slug: t.slug,
      ...named(t),
      ...(t.icon ? { icon: t.icon } : {}),
      ...(t.domain ? { domain: t.domain } : {}),
      ...(t.region ? { region: t.region } : {}),
      ...(t.status === 'active' && topicOpen(t, today) ? { open: true as const } : {}),
      ...(newest ? told(newest.title) : opening?.headline ? told({ text: opening.headline, es: opening.headlineEs }) : {}),
      day: newest?.day ?? (opening?.lastUpdated ?? t.startDate).slice(0, 10),
      ...(also ? { also: { slug: also.topic.slug, ...named(also.topic), ...told(also.title), day: also.day } } : {}),
      ids: newestEvents(t).slice(0, NOW_IDS).map((e) => e.id),
    };
  });
}
