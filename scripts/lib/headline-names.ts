/**
 * headline-names.ts — the names a reader can follow without a topic of their
 * own (a person, a party, a town) that a news item's headline says: whose
 * readers its urgent alert is also for (push-notices.ts). The extractor found
 * them in the event (ontology/event-entities/); the headline must say them,
 * or a story about Gaza would alert everybody who follows Trump.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { namesIt } from '../../src/lib/elsewhere.js';
import { loadGraph } from '../../src/lib/ontology/graph-node.js';

/** More names than this in one alert is a list, not a story of theirs. */
export const MAX_NAMES_PER_NOTICE = 4;

export function headlineNames(root: string): (tracker: string, eventIds: readonly string[], title: string) => string[] {
  let known: { labels: Map<string, string[]>; topics: Set<string> } | undefined;
  const read = () => {
    const { input } = loadGraph(root);
    return {
      labels: new Map(input.entities.map((e) => {
        const names = [...Object.values(e.labels), ...Object.values(e.aliases ?? {}).flat()].filter((n): n is string => typeof n === 'string');
        // A headline says "Trump"; that it is this one, the extractor decided over the whole text.
        const surname = e.kind === 'person' ? e.labels.en.split(' ').at(-1)! : '';
        return [e.id, surname.length > 3 ? [...names, surname] : names];
      })),
      topics: new Set(input.trackers.flatMap((t) => (t.subject ? [t.subject] : []))),
    };
  };
  return (tracker, eventIds, title) => {
    const file = join(root, 'ontology', 'event-entities', `${tracker}.json`);
    if (!existsSync(file)) return [];
    const { events = {} } = JSON.parse(readFileSync(file, 'utf8')) as { events?: Record<string, { entities?: string[] }> };
    known ??= read();
    const ids = [...new Set(eventIds.flatMap((id) => events[id]?.entities ?? []))];
    // A name we follow every day has its topic, whose readers are told as such.
    return ids.filter((id) => !known!.topics.has(id) && namesIt(known!.labels.get(id) ?? [])(title)).slice(0, MAX_NAMES_PER_NOTICE);
  };
}
