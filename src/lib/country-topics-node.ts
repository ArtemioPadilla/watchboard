/** country-topics-node.ts — newest events of a topic, and of others about a country, from the files on disk. Build only. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { countryTrackers, type StateEntity } from '../../scripts/self-heal/country-trackers';
import { linkedTopics, newestAbout, sameCountry } from './country-topics';
import { loadTrackerData } from './data';
import { storyTitle } from './edition';
import { selectLatestEvents } from './latest-events';
import { localText } from './local-text';
import { topicOpen } from './page-frame';
import { flattenTimelineEvents } from './timeline-utils';
import type { Bilingual } from './topic-facts';
import type { TrackerConfig } from './tracker-config';
import { loadAllTrackers } from './tracker-registry';

/** Enough to find the last thing a topic told of a country. */
const EVENTS_KEPT = 60;
export interface NewsItem { id: string; day: string; title: Bilingual }

const cache = new Map<string, NewsItem[]>();
const both = (text: string): Bilingual => { const es = localText(text, 'es'); return { text: storyTitle(text), ...(es.lang ? {} : { es: es.text }) }; };

/** A topic's events, newest first. */
export function newestEvents(config: Pick<TrackerConfig, 'slug' | 'eraLabel'>): NewsItem[] {
  let items = cache.get(config.slug);
  if (!items) {
    items = selectLatestEvents(flattenTimelineEvents(loadTrackerData(config.slug, config.eraLabel).timeline), EVENTS_KEPT)
      .map((e) => ({ id: e.id, day: e.resolvedDate, title: both(e.title) }));
    cache.set(config.slug, items);
  }
  return items;
}

/** The last thing it told; of the same day, one already in Spanish before one that is not. */
export function newestOf(config: Pick<TrackerConfig, 'slug' | 'eraLabel'>): NewsItem | undefined {
  const items = newestEvents(config);
  return items.find((x) => x.day === items[0].day && x.title.es) ?? items[0];
}

interface Countries { slugs: Set<string>; qid: Map<string, string> }
let countries: Countries | undefined;
/** Which topics are the topic of a country, with the country's id in the ontology. */
function countryTopics(): Countries {
  if (!countries) {
    const { entities } = JSON.parse(readFileSync(join(process.cwd(), 'ontology/entities/states.json'), 'utf8')) as { entities: StateEntity[] };
    const byIso = countryTrackers(loadAllTrackers(), entities);
    countries = { slugs: new Set(byIso.values()), qid: new Map(entities.flatMap((e) => (e.iso2 && byIso.has(e.iso2) ? [[byIso.get(e.iso2)!, e.id]] : []))) };
  }
  return countries;
}

const named = new Map<string, Record<string, { entities?: string[] }>>();
function names(tracker: string, event: string, qid: string): boolean {
  if (!named.has(tracker)) {
    const file = join(process.cwd(), 'ontology/event-entities', `${tracker}.json`);
    named.set(tracker, existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { events: Record<string, { entities?: string[] }> }).events : {});
  }
  return named.get(tracker)![event]?.entities?.includes(qid) ?? false;
}

const isOpen = (t: TrackerConfig): boolean => topicOpen(t, new Date().toISOString().slice(0, 10));

/** The other open topics about the country a topic is of; none for a topic that is not a country's. */
export function topicsOfCountry(config: TrackerConfig): TrackerConfig[] {
  return countryTopics().slugs.has(config.slug) ? sameCountry(config, loadAllTrackers(), isOpen) : [];
}

/** The newest event other topics tell of the country a topic is of. */
export function countryNews(config: TrackerConfig): (NewsItem & { topic: TrackerConfig }) | undefined {
  const qid = countryTopics().qid.get(config.slug);
  if (!qid) return undefined;
  const all = loadAllTrackers();
  const bySlug = new Map(all.map((t) => [t.slug, t]));
  const best = newestAbout(
    sameCountry(config, all, isOpen).map((t) => t.slug),
    linkedTopics(config, all).map((t) => t.slug),
    (slug) => newestEvents(bySlug.get(slug)!),
    (slug, event) => names(slug, event, qid),
  );
  const topic = best && bySlug.get(best.tracker);
  return topic && { ...newestEvents(topic).find((x) => x.id === best.id)!, topic };
}
