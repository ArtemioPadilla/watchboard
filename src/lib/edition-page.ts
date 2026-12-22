/**
 * edition-page.ts — the editions joined with the trackers as they are at build
 * time. Apart from edition-node.ts because data.ts needs Vite, and the script
 * that writes the editions runs outside it.
 */
import { loadTrackerData } from './data';
import type { Edition } from './edition';
import { loadEditions } from './edition-node';
import { editionView, type EditionLocale, type EditionView, type EventInfo, type TrackerInfo } from './edition-view';
import { firstLargeThumbnail } from './media-utils';
import { flattenTimelineEvents } from './timeline-utils';
import { trackerNameEs } from './tracker-names-es';
import { loadAllTrackers } from './tracker-registry';

export { loadEditions };

let events: Map<string, Map<string, EventInfo>> | null = null;

/** The event as the site has it now, or null when it was merged, withdrawn or has no page. */
export function editionEvent(tracker: string, id: string): EventInfo | null {
  events ??= new Map();
  let own = events.get(tracker);
  if (!own) {
    own = new Map();
    const config = loadAllTrackers().find((t) => t.slug === tracker && t.status !== 'draft');
    if (config) {
      for (const ev of flattenTimelineEvents(loadTrackerData(tracker, config.eraLabel).timeline)) {
        const picture = firstLargeThumbnail(ev.media, { width: 960 });
        own.set(ev.id, { day: ev.resolvedDate, ...(picture?.thumbnail ? { image: { src: picture.thumbnail, ...(picture.source ? { credit: picture.source } : {}) } } : {}) });
      }
    }
    events.set(tracker, own);
  }
  return own.get(id) ?? null;
}

export function editionTracker(slug: string, locale: EditionLocale): TrackerInfo | null {
  const t = loadAllTrackers().find((x) => x.slug === slug);
  return t ? { name: (locale === 'es' ? trackerNameEs(slug) : null) ?? t.shortName, ...(t.icon ? { icon: t.icon } : {}) } : null;
}

/** The page's data for one edition. */
export function buildEditionView(edition: Edition, locale: EditionLocale, basePath: string, editions: readonly Edition[] = loadEditions()): EditionView {
  return editionView(edition, locale, { basePath, editions, tracker: (slug) => editionTracker(slug, locale), event: editionEvent });
}
