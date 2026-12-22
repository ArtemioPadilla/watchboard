/** topics-now-node.ts — /api/topics-now.json: every topic in a line, with its newest event ids. Build only. */
import { loadTrackerData } from './data';
import { NOW_IDS, type TopicNow } from './followed-topics';
import { homepageTracker } from './homepage-trackers';
import { flattenTimelineEvents } from './timeline-utils';
import { selectLatestEvents } from './latest-events';
import { trackerNameEs } from './tracker-names-es';
import { loadAllTrackers } from './tracker-registry';

export function loadTopicsNow(now = Date.now()): TopicNow[] {
  return loadAllTrackers().filter((t) => t.status !== 'draft').map((t): TopicNow => {
    const h = homepageTracker(t, 'es', now);
    const newest = selectLatestEvents(flattenTimelineEvents(loadTrackerData(t.slug, t.eraLabel).timeline)).slice(0, NOW_IDS);
    const nameEs = trackerNameEs(t.slug);
    return {
      slug: t.slug,
      name: t.shortName,
      ...(nameEs && nameEs !== t.shortName ? { nameEs } : {}),
      ...(t.icon ? { icon: t.icon } : {}),
      ...(h.headline ? { headline: h.headline } : {}),
      ...(h.headlineEs ? { headlineEs: h.headlineEs } : {}),
      day: newest[0]?.resolvedDate ?? (h.lastUpdated ?? t.startDate).slice(0, 10),
      ids: newest.map((e) => e.id),
    };
  });
}
