/**
 * The "Related trackers" list on a tracker dashboard: the typed `related`
 * entries of its tracker.json (ontology ON-02), resolved against the trackers
 * that are actually built, the ones that link to it from their side, and, on
 * a country's page, the open topics of the same country. Pure.
 */
import type { RelatedTracker, TrackerConfig } from './tracker-config';

export type Relation = RelatedTracker['relation'];

/** Display order: the story's own sequence first, broad context last. */
export const RELATION_ORDER: readonly Relation[] = ['predecessor', 'successor', 'continuation', 'component', 'parallel', 'context'];

export interface RelatedLink {
  slug: string;
  name: string;
  /** None: a topic of the same country, which no typed link names. */
  relation?: Relation;
}

/** A link read from the other end: what comes before one comes after the other. */
const INVERSE: Record<Relation, Relation> = { predecessor: 'successor', successor: 'predecessor', continuation: 'continuation', component: 'context', parallel: 'parallel', context: 'context' };

const rank = (l: RelatedLink): number => (l.relation ? RELATION_ORDER.indexOf(l.relation) : RELATION_ORDER.length);

/**
 * The related trackers worth linking: built (not draft, present), not the
 * tracker itself, one entry per slug, ordered by RELATION_ORDER then name.
 */
export function relatedLinks(config: Pick<TrackerConfig, 'slug' | 'related'>, all: readonly TrackerConfig[], nameOf: (t: TrackerConfig) => string = (t) => t.shortName || t.name, ofCountry: readonly string[] = []): RelatedLink[] {
  const bySlug = new Map(all.map((t) => [t.slug, t]));
  const seen = new Set<string>();
  const out: RelatedLink[] = [];
  const back = all.flatMap((t) => (t.status === 'active' ? (t.related ?? []).filter((r) => r.slug === config.slug).map((r) => ({ slug: t.slug, relation: INVERSE[r.relation] })) : []));
  for (const r of [...(config.related ?? []), ...back, ...ofCountry.map((slug) => ({ slug, relation: undefined }))]) {
    const target = bySlug.get(r.slug);
    if (!target || target.status === 'draft' || r.slug === config.slug || seen.has(r.slug)) continue;
    seen.add(r.slug);
    out.push({ slug: r.slug, name: nameOf(target), ...(r.relation ? { relation: r.relation } : {}) });
  }
  return out.sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
  );
}
