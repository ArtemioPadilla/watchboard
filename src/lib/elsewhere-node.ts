/** elsewhere-node.ts — the news of other topics that name what a topic is about (elsewhere.ts). Build only. */
import { join } from 'node:path';
import { addDays } from './time-window';
import { elsewhere, ELSEWHERE_DAYS, HOME_DAYS, namesIt, type ElsewhereRow } from './elsewhere';
import { readExplorerEvents } from './ontology/explorer-node';
import { loadGraph } from './ontology/graph-node';

type Corpus = { graph: ReturnType<typeof loadGraph>; events: Map<string, ReturnType<typeof readExplorerEvents>> };
let corpus: Corpus | undefined;

/** Every topic's events, read once per build. */
function read(): Corpus {
  if (corpus) return corpus;
  const graph = loadGraph(process.cwd());
  const events: Corpus['events'] = new Map();
  for (const slug of graph.graph.trackers.keys()) events.set(slug, readExplorerEvents(join(process.cwd(), 'trackers', slug), slug, graph.graph.happeningOfEvent));
  return (corpus = { graph, events });
}

/** What each topic is called for short, in English. */
export const shortNames = (): Map<string, string> => new Map(read().graph.input.trackers.map((t) => [t.slug, t.shortName || t.name]));

/** `home`: the slugs of the topics about the same country's public life (country-topics-node.ts). */
export function elsewhereOf(slug: string, subject: string | undefined, today: string, home: readonly string[] = []): ElsewhereRow[] {
  if (!subject) return [];
  const { graph: { input }, events } = read();
  const entity = input.entities.find((e) => e.id === subject);
  if (!entity) return [];
  const names = [...Object.values(entity.labels), ...Object.values(entity.aliases ?? {}).flat(), ...Object.values(entity.demonyms ?? {}).flat()].filter((n): n is string => typeof n === 'string');
  const own = new Set(home);
  const others = [...events].filter(([t]) => t !== slug).flatMap(([t, list]) => {
    const tagged = input.eventEntities[t] ?? {};
    // The extractor read the whole text: it knows "Georgia" the country from the state.
    return [...list.values()].filter((e) => own.has(t) || tagged[e.id]?.entities.includes(subject));
  });
  return elsewhere({ own: [...(events.get(slug)?.values() ?? [])], others, named: namesIt(names), since: addDays(today, -ELSEWHERE_DAYS), until: today, home: own, homeSince: addDays(today, -HOME_DAYS) });
}
