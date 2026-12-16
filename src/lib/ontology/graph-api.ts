/**
 * ontology/graph-api.ts — the layout of /api/v1/graph/ (ontology plan ON-08).
 *
 * scripts/generate-api.ts writes every file this returns under
 * public/api/v1/, each with the AI disclaimer first. Files are split so that
 * none carries event bodies and none grows with the corpus as a whole:
 *
 *   graph/index.json                  what exists, with the paths and the O4 thresholds
 *   graph/trackers/{slug}.json        neighbours, topics, top entities, shared happenings, relations (ON-12)
 *   graph/entities.json               one line per entity named by an event
 *   graph/entities/{id}.json          trackers, happenings, event and fact counts, page guard
 *   graph/happenings/{YYYY-MM}.json   each happening: its events, entities and relations
 *
 * Pure: the caller does the writing.
 */
import {
  ENTITY_PAGE_MIN_FACTS,
  ENTITY_PAGE_MIN_TRACKERS,
  TRACKER_TOP_ENTITIES,
  type Graph,
  type HappeningGraph,
} from './graph';

export interface ApiFile {
  /** Relative to public/api/v1/. */
  path: string;
  data: Record<string, unknown>;
}

export const graphTrackerPath = (slug: string) => `graph/trackers/${slug}.json`;
export const graphEntityPath = (id: string) => `graph/entities/${id}.json`;
export const graphHappeningsPath = (month: string) => `graph/happenings/${month}.json`;

const url = (path: string) => `/api/v1/${path}`;

export function graphApiFiles(graph: Graph, generated: string): ApiFile[] {
  const files: ApiFile[] = [];

  for (const t of graph.trackers.values()) {
    files.push({ path: graphTrackerPath(t.slug), data: { generated, ...t } });
  }

  for (const e of graph.entities.values()) {
    files.push({ path: graphEntityPath(e.id), data: { generated, ...e } });
  }
  const entityIndex = [...graph.entities.values()].map((e) => ({
    id: e.id,
    kind: e.kind,
    label: e.labels.en,
    events: e.events,
    facts: e.facts,
    trackers: e.trackers.length,
    happenings: e.happenings.length,
    indexable: e.page.indexable,
    path: url(graphEntityPath(e.id)),
  }));
  files.push({
    path: 'graph/entities.json',
    data: {
      generated,
      count: entityIndex.length,
      indexable: entityIndex.filter((e) => e.indexable).length,
      page: { minFacts: ENTITY_PAGE_MIN_FACTS, minTrackers: ENTITY_PAGE_MIN_TRACKERS },
      entities: entityIndex,
    },
  });

  const byMonth = new Map<string, HappeningGraph[]>();
  for (const h of graph.happenings.values()) {
    const month = h.date.slice(0, 7);
    const list = byMonth.get(month) ?? [];
    list.push(h);
    byMonth.set(month, list);
  }
  const months = [...byMonth.keys()].sort().reverse();
  for (const month of months) {
    const list = byMonth.get(month)!;
    files.push({ path: graphHappeningsPath(month), data: { generated, month, count: list.length, happenings: list } });
  }

  files.push({
    path: 'graph/index.json',
    data: {
      generated,
      description:
        'Graph of trackers, entities and happenings (facts several trackers tell), built from ontology/ and tracker.json without a model. Drafts are left out.',
      counts: {
        trackers: graph.trackers.size,
        entities: graph.entities.size,
        indexableEntities: entityIndex.filter((e) => e.indexable).length,
        happenings: graph.happenings.size,
        happeningEvents: graph.happeningOfEvent.size,
        relations: graph.relations.length,
      },
      rules: {
        entityPage: {
          minFacts: ENTITY_PAGE_MIN_FACTS,
          minTrackers: ENTITY_PAGE_MIN_TRACKERS,
          facts: 'happenings plus events no happening groups',
        },
        trackerTopEntities: TRACKER_TOP_ENTITIES,
        neighbourRelation: '"{slug} is the {relation} of this tracker" (tracker.json related)',
        eventRelations:
          '"from {type} to" between events (ontology/relations/): causes = from led to to; respondsTo = from reacts to to. Built from what the later event\'s own text says it follows; on tracker and happening files as edges with direction out (this event is from) or in.',
      },
      entities: url('graph/entities.json'),
      trackers: [...graph.trackers.values()].map((t) => ({
        slug: t.slug,
        name: t.name,
        neighbours: t.neighbours.length,
        happenings: t.happenings.length,
        relations: t.relations.length,
        path: url(graphTrackerPath(t.slug)),
      })),
      happenings: months.map((m) => ({ month: m, count: byMonth.get(m)!.length, path: url(graphHappeningsPath(m)) })),
    },
  });

  return files;
}
