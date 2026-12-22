/**
 * The "Related trackers" list on a tracker dashboard: the typed `related`
 * entries of its tracker.json (ontology ON-02), resolved against the trackers
 * that are actually built. Pure.
 */
import type { RelatedTracker, TrackerConfig } from './tracker-config';

export type Relation = RelatedTracker['relation'];

/** Display order: the story's own sequence first, broad context last. */
export const RELATION_ORDER: readonly Relation[] = ['predecessor', 'successor', 'continuation', 'component', 'parallel', 'context'];

export interface RelatedLink {
  slug: string;
  name: string;
  relation: Relation;
}

/**
 * The related trackers worth linking: built (not draft, present), not the
 * tracker itself, one entry per slug, ordered by RELATION_ORDER then name.
 */
export function relatedLinks(config: Pick<TrackerConfig, 'slug' | 'related'>, all: readonly TrackerConfig[], nameOf: (t: TrackerConfig) => string = (t) => t.shortName || t.name): RelatedLink[] {
  const bySlug = new Map(all.map((t) => [t.slug, t]));
  const seen = new Set<string>();
  const out: RelatedLink[] = [];
  for (const r of config.related ?? []) {
    const target = bySlug.get(r.slug);
    if (!target || target.status === 'draft' || r.slug === config.slug || seen.has(r.slug)) continue;
    seen.add(r.slug);
    out.push({ slug: r.slug, name: nameOf(target), relation: r.relation });
  }
  return out.sort(
    (a, b) => RELATION_ORDER.indexOf(a.relation) - RELATION_ORDER.indexOf(b.relation) || a.name.localeCompare(b.name),
  );
}
