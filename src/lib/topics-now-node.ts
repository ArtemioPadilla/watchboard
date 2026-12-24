/** topics-now-node.ts — /api/topics-now.json: every topic in a line, with its newest event ids. Build only. */
import { loadTrackerData } from './data';
import { NOW_IDS, type TopicNow } from './followed-topics';
import { homepageTracker } from './homepage-trackers';
import { flattenTimelineEvents } from './timeline-utils';
import { selectLatestEvents } from './latest-events';
import { storyTitle } from './edition';
import { localText, topicName } from './local-text';
import { loadAllTrackers } from './tracker-registry';

export function loadTopicsNow(now = Date.now()): TopicNow[] {
  return loadAllTrackers().filter((t) => t.status !== 'draft').map((t): TopicNow => {
    const h = homepageTracker(t, 'es', now);
    const newest = selectLatestEvents(flattenTimelineEvents(loadTrackerData(t.slug, t.eraLabel).timeline)).slice(0, NOW_IDS);
    // The row shows this event's day, so it tells this event: the topic's own
    // headline is written apart and later ("EU condemns…" of the 19th under "23 Dec").
    const lead = newest[0] && storyTitle(newest[0].title);
    const leadEs = lead ? localText(newest[0].title, 'es') : undefined;
    const nameEs = topicName(t.slug, t.shortName, 'es');
    return {
      slug: t.slug,
      name: t.shortName,
      ...(nameEs !== t.shortName ? { nameEs } : {}),
      ...(t.icon ? { icon: t.icon } : {}),
      ...(lead ? { headline: lead } : h.headline ? { headline: h.headline } : {}),
      ...(leadEs ? (leadEs.lang ? {} : { headlineEs: leadEs.text }) : h.headlineEs ? { headlineEs: h.headlineEs } : {}),
      day: newest[0]?.resolvedDate ?? (h.lastUpdated ?? t.startDate).slice(0, 10),
      ids: newest.map((e) => e.id),
    };
  });
}
