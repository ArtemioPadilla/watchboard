/**
 * entity-anchors-node.ts — build the light scan's entity anchors from the
 * repository (ontology ON-11; rules in scripts/lib/entity-anchors.ts).
 *
 * Reads the entity catalog (ontology/entities/, ON-04), the entities of each
 * tracker's events (ontology/event-entities/, ON-05), the reviewed exclusions
 * (ontology/entity-anchor-overrides.json) and, for the candidate pairs only,
 * the tracker's own event titles and details. Rebuilt at the
 * start of every light scan like the gazetteer; well under a second.
 *
 * Missing or unreadable ontology files are a warning and an empty result:
 * the scan then routes on keywords and slug anchors alone, as before ON-11.
 *
 *   npx tsx scripts/lib/entity-anchors-node.ts   # print the anchors per tracker
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { EntityKind } from '../../src/lib/ontology/schemas';
import type { TitleEntity } from '../../src/lib/keyword-match';
import { loadCatalog } from '../ontology/extract-entities';
import {
  anchorKey,
  buildTitleMatcher,
  fold,
  parseAnchorOverrides,
  selectAnchors,
  strongSurfaces,
  titleEntities,
  writtenCount,
  type AnchorTrackerStats,
} from './entity-anchors';

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, '..', '..');
/** Reviewed (entity, tracker) pairs that never anchor, each with a reason. */
export const ANCHOR_OVERRIDES = join('ontology', 'entity-anchor-overrides.json');

export interface EntityAnchors {
  /** Active tracker → anchor entity ids (feed to buildKeywordIndices as `focusEntities`). */
  bySlug: Map<string, string[]>;
  /** Anchor entity → the trackers it anchors. */
  trackersOf: Map<string, string[]>;
  /** English label of each catalog entity. */
  labels: Map<string, string>;
  /** Entities a headline names strongly (pass to routeCandidate). */
  mentions: (title: string) => TitleEntity[];
  /** Build time, for the scan log. */
  ms: number;
}

export const EMPTY_ANCHORS: EntityAnchors = {
  bySlug: new Map(),
  trackersOf: new Map(),
  labels: new Map(),
  mentions: () => [],
  ms: 0,
};

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Titles and details of a tracker's partition events and timeline eras, one string. */
export function trackerText(root: string, slug: string): string {
  const parts: string[] = [];
  const push = (e: unknown) => {
    if (!e || typeof e !== 'object') return;
    const { title, detail } = e as { title?: unknown; detail?: unknown };
    parts.push(`${typeof title === 'string' ? title : ''}\n${typeof detail === 'string' ? detail : ''}`);
  };
  const dir = join(root, 'trackers', slug, 'data', 'events');
  for (const f of existsSync(dir) ? readdirSync(dir) : []) {
    if (!f.endsWith('.json')) continue;
    const list = readJson<unknown[]>(join(dir, f));
    if (Array.isArray(list)) list.forEach(push);
  }
  const eras = readJson<Array<{ events?: unknown[] }>>(join(root, 'trackers', slug, 'data', 'timeline.json'));
  if (Array.isArray(eras)) for (const era of eras) for (const e of era?.events ?? []) push(e);
  return parts.join('\n');
}

/**
 * `trackers`: every tracker with its status (the scan's loadAllTrackers()).
 * Throws nothing: a failure is logged as a warning and gives EMPTY_ANCHORS.
 */
export function loadEntityAnchors(
  trackers: Array<{ slug: string; status?: string; domain?: string }>,
  root: string = ROOT,
  log: (msg: string) => void = console.warn,
): EntityAnchors {
  const t0 = Date.now();
  try {
    const entDir = join(root, 'ontology', 'entities');
    if (!existsSync(entDir)) {
      log(`[entity-anchors] ::warning::${entDir} is missing — routing without entity anchors`);
      return EMPTY_ANCHORS;
    }
    const catalog = loadCatalog(entDir);
    const kinds = new Map<string, EntityKind>(catalog.entities.map((e) => [e.id, e.kind]));
    const byId = new Map(catalog.entities.map((e) => [e.id, e]));
    const termsOf = new Map<string, string[]>();
    for (const t of catalog.terms) termsOf.set(t.id, [...(termsOf.get(t.id) ?? []), t.term]);

    const stats: AnchorTrackerStats[] = [];
    for (const t of trackers) {
      const status = t.status ?? 'active';
      if (status === 'draft') continue;
      const file = readJson<{ events?: Record<string, { entities?: string[] }> }>(
        join(root, 'ontology', 'event-entities', `${t.slug}.json`),
      );
      if (!file?.events) continue;
      const counts = new Map<string, number>();
      for (const ev of Object.values(file.events)) {
        for (const id of new Set(ev.entities ?? [])) counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      stats.push({ slug: t.slug, status, ...(t.domain ? { domain: t.domain } : {}), events: Object.keys(file.events).length, counts });
    }

    const texts = new Map<string, string>();
    const written = (slug: string, id: string): number => {
      const e = byId.get(id);
      if (!e) return 0;
      if (!texts.has(slug)) texts.set(slug, fold(trackerText(root, slug)));
      return writtenCount(texts.get(slug)!, strongSurfaces(e, termsOf.get(id)));
    };
    const overrides = parseAnchorOverrides(readJson<unknown>(join(root, ANCHOR_OVERRIDES)));
    for (const p of overrides.problems) log(`[entity-anchors] ::warning::${ANCHOR_OVERRIDES}: ${p}`);
    for (const o of overrides.exclude) {
      if (!byId.has(o.entity)) log(`[entity-anchors] ::warning::${ANCHOR_OVERRIDES}: ${o.entity} is not in the catalog`);
    }
    const excluded = new Set(overrides.exclude.map((o) => anchorKey(o.tracker, o.entity)));
    const { bySlug, trackersOf } = selectAnchors(stats, kinds, written, excluded);
    const matcher = buildTitleMatcher(catalog);
    return {
      bySlug,
      trackersOf,
      labels: new Map(catalog.entities.map((e) => [e.id, e.labels.en])),
      mentions: (title: string) => titleEntities(matcher, title),
      ms: Date.now() - t0,
    };
  } catch (err) {
    log(`[entity-anchors] ::warning::could not build entity anchors (${(err as Error).message}) — routing without them`);
    return EMPTY_ANCHORS;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const trackers = readdirSync(join(ROOT, 'trackers'))
    .filter((slug) => existsSync(join(ROOT, 'trackers', slug, 'tracker.json')))
    .map((slug) => {
      const cfg = readJson<{ status?: string; domain?: string }>(join(ROOT, 'trackers', slug, 'tracker.json'));
      return { slug, status: cfg?.status, domain: cfg?.domain };
    });
  const a = loadEntityAnchors(trackers);
  for (const [slug, ids] of [...a.bySlug].sort(([x], [y]) => x.localeCompare(y))) {
    console.log(`${slug}: ${ids.map((id) => `${a.labels.get(id)} (${id}${(a.trackersOf.get(id)?.length ?? 0) > 1 ? `, also ${a.trackersOf.get(id)!.filter((s) => s !== slug).join(', ')}` : ''})`).join('; ')}`);
  }
  const n = [...a.bySlug.values()].reduce((acc, ids) => acc + ids.length, 0);
  console.log(`${n} anchors on ${a.bySlug.size} trackers, ${[...a.trackersOf.values()].filter((t) => t.length > 1).length} entities shared by several; built in ${a.ms} ms`);
}
