/**
 * topic-card-node.ts — what the map asks for when a topic is chosen
 * (/api/cards/{slug}.json): the summary that goes with its headline, its
 * latest stories with a picture, each with its own day, and what "Compare"
 * puts side by side. Build only.
 */
import { loadTrackerData } from './data';
import { clipAtWord } from './event-page';
import { metaEnglish, NO_FALLBACK } from './fallback-lang';
import { inEveryLocale, localValue } from './local-text';
import { firstLargeThumbnail } from './media-utils';
import { selectLatestEvents } from './latest-events';
import { flattenTimelineEvents } from './timeline-utils';
import { deathsOf, displacedOf, eventsPerWeek, type Translated, type TopicFacts, type TopicFigure } from './topic-facts';
import { splitLead } from './topic-view';
import type { TrackerConfig } from './tracker-config';
import type { TrackerCardDetail } from './tracker-directory-utils';
import type { KpiItem } from './schemas';

/** Widest these pictures are drawn (a phone's story card at 2×). */
const IMAGE_WIDTH = 640;
const MAX_STORIES = 5;
const SUMMARY_MAX = 260;
const DETAIL_MAX = 200;

/** Each language of a text, cut to the room it has. */
const cut = (t: Translated, how: (text: string) => string): Translated => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, how(v)])) as unknown as Translated;
const figure = (k: KpiItem | undefined): TopicFigure | undefined =>
  k && { value: inEveryLocale(k.value, localValue), label: inEveryLocale(k.label), ...(k.lastUpdated ? { day: k.lastUpdated.slice(0, 10) } : {}) };

export function topicCard(config: Pick<TrackerConfig, 'slug' | 'eraLabel'>, now = Date.now()): TrackerCardDetail {
  const data = loadTrackerData(config.slug, config.eraLabel);
  const events = flattenTimelineEvents(data.timeline);
  const newest = selectLatestEvents(events, events.length);
  const stories: TrackerCardDetail['stories'] = [];
  for (const e of newest) {
    if (stories.length === MAX_STORIES) break;
    const source = [...e.sources].filter((s) => s.tier <= 2).sort((a, b) => a.tier - b.tier)[0];
    const image = source && firstLargeThumbnail(e.media, { width: IMAGE_WIDTH });
    if (!image?.thumbnail) continue;
    stories.push({
      day: e.resolvedDate,
      title: inEveryLocale(e.title),
      ...(e.detail ? { detail: cut(inEveryLocale(e.detail), (x) => clipAtWord(x, DETAIL_MAX)) } : {}),
      image: { url: image.thumbnail, source: image.source || source.name, tier: source.tier },
    });
  }
  const lead = (text: string | undefined): string | undefined => (text ? splitLead(text, SUMMARY_MAX).lead || undefined : undefined);
  const summary = lead(data.meta.heroSubtitle);
  const own = Object.fromEntries((['es', 'fr', 'pt'] as const).flatMap((l) => {
    const d = loadTrackerData(config.slug, config.eraLabel, l);
    const text = metaEnglish(d.englishFallback ?? NO_FALLBACK, 'summary') ? undefined : lead(d.meta.heroSubtitle);
    return text ? [[l, text]] : [];
  }));
  const deaths = figure(deathsOf(data.kpis) as KpiItem | undefined);
  const displaced = figure(displacedOf(data.kpis) as KpiItem | undefined);
  const facts: TopicFacts = {
    ...(deaths ? { deaths } : {}),
    ...(displaced ? { displaced } : {}),
    perWeek: eventsPerWeek(events.map((e) => e.resolvedDate), now),
    events: events.length,
    ...(newest[0] ? { newest: { title: inEveryLocale(newest[0].title), day: newest[0].resolvedDate } } : {}),
  };
  return { slug: config.slug, ...(summary ? { summary: { text: summary, ...own } } : {}), stories, facts };
}
