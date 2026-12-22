/**
 * entity-anchors.ts — which catalog entities anchor which tracker in the
 * light scan's keyword routing (ontology plan ON-11, spec §7 "Light scan"
 * and "Alertas"). Pure: scripts/lib/entity-anchors-node.ts reads the files.
 *
 * A tracker's anchors were the words of its slug ("venezuela", "gaza"). The
 * ontology adds the entities its own events name most (ON-05,
 * ontology/event-entities/{slug}.json), with the names the catalog (ON-04)
 * gives them in en/es/fr/pt: "Hamas" for gaza-war, "Nicolás Maduro" and
 * "Caracas" for venezuela, "Rapid Support Forces" for sudan-conflict.
 *
 * An entity anchors a tracker only when it says what the tracker is about,
 * not where it happens or who is always in the news:
 *  - it is among the tracker's ANCHOR_TOP most named entities, in at least
 *    ANCHOR_MIN_EVENTS events and ANCHOR_MIN_SHARE of them;
 *  - it is a person, organisation, armed group or place: countries are
 *    geography, and the slug anchors already name a country tracker's own;
 *    a place only for trackers whose subject is somewhere (not culture,
 *    science, space or economy, where a place is a venue);
 *  - at most ANCHOR_MAX_TRACKERS active trackers have it as a focus (the
 *    same bound as a slug word shared by several trackers), and those
 *    trackers hold at least ANCHOR_MIN_CONCENTRATION of all its events, so
 *    "California" or "FIFA" anchor nothing;
 *  - the tracker's events write one of its strong names (below) at least
 *    ANCHOR_MIN_WRITTEN times, so an extraction slip (the Spanish alias
 *    "Peña" of Peña Nieto read in the Paraguay tracker's "President Peña")
 *    does not make the entity a focus there;
 *  - the pair is not in ontology/entity-anchor-overrides.json, the reviewed
 *    list of pairs whose headlines are mostly not the tracker's news (the WHO
 *    for ai-for-good, FIFA for mencho-cjng), each with its reason.
 *
 * In a headline, the ON-05 extractor finds the entities (case, ambiguity,
 * surname and weak-name rules included), and only strong mentions count:
 * a label in any of the four languages, the corpus term that put the entity
 * in the catalog ("Maduro"), or an alias of two words or more that is not a
 * place's nickname ("Sin City"). A one-word alias ("Peña", "Navy") is never
 * an anchor.
 */
import type { Entity, EntityKind } from '../../src/lib/ontology/schemas';
import type { TitleEntity } from '../../src/lib/keyword-match';
import { buildMatcher, extractEntities, fold, tokenize, type Matcher, type Mention } from '../ontology/lib/entity-extract';

export { fold };

/** How many of a tracker's most named entities are candidates (FOCUS_ENTITIES of ingest-context). */
export const ANCHOR_TOP = 12;
export const ANCHOR_MIN_EVENTS = 5;
export const ANCHOR_MIN_SHARE = 0.1;
/** An entity that is a focus of more active trackers than this anchors none. */
export const ANCHOR_MAX_TRACKERS = 3;
export const ANCHOR_MIN_CONCENTRATION = 0.5;
export const ANCHOR_MIN_WRITTEN = 3;
export const ANCHOR_KINDS: ReadonlySet<EntityKind> = new Set<EntityKind>(['person', 'organization', 'armed_group', 'place']);
/**
 * Tracker domains whose subject is not a place: there a place is a venue
 * ("Las Vegas" for bts put an American football injury on the K-pop
 * tracker), so places anchor nothing.
 */
export const PLACE_FREE_DOMAINS: ReadonlySet<string> = new Set(['culture', 'science', 'space', 'economy']);

export interface AnchorTrackerStats {
  slug: string;
  /** tracker.json `status`; only `active` trackers get anchors, every non-draft one counts for concentration. */
  status: string;
  /** tracker.json `domain` (see PLACE_FREE_DOMAINS). */
  domain?: string;
  /** Events in the tracker's event-entities file (with or without entities). */
  events: number;
  /** Entity id → events of this tracker that name it. */
  counts: Map<string, number>;
}

export interface AnchorSelection {
  /** Active tracker → its anchor entities, most events first. */
  bySlug: Map<string, string[]>;
  /** Anchor entity → the trackers it anchors, in input order. */
  trackersOf: Map<string, string[]>;
}

/** Key of a (tracker, entity) pair in an exclusion set. */
export const anchorKey = (slug: string, id: string): string => `${slug}|${id}`;

export interface AnchorOverride {
  entity: string;
  tracker: string;
  reason: string;
}

/**
 * The `exclude` list of ontology/entity-anchor-overrides.json, checked: an
 * entry needs an entity id, a tracker slug and a reason. Bad entries are
 * returned as problems, not thrown, so one typo cannot stop the scan.
 */
export function parseAnchorOverrides(json: unknown): { exclude: AnchorOverride[]; problems: string[] } {
  const exclude: AnchorOverride[] = [];
  const problems: string[] = [];
  const list = (json as { exclude?: unknown } | null)?.exclude;
  if (!Array.isArray(list)) return { exclude, problems: json == null ? [] : ['no "exclude" array'] };
  list.forEach((e, i) => {
    const o = e as Partial<AnchorOverride> | null;
    if (!o || typeof o.entity !== 'string' || !/^(Q[1-9]\d*|x_[a-z0-9-]+)$/.test(o.entity) || typeof o.tracker !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(o.tracker) || typeof o.reason !== 'string' || !o.reason.trim()) {
      problems.push(`exclude[${i}] needs "entity" (a QID), "tracker" (a slug) and a "reason"`);
      return;
    }
    exclude.push({ entity: o.entity, tracker: o.tracker, reason: o.reason });
  });
  return { exclude, problems };
}

/** The tracker's focus candidates: top ANCHOR_TOP by events, with the event and share floors. */
export function focusCandidates(t: AnchorTrackerStats, known: (id: string) => boolean): string[] {
  const total = t.events || 1;
  return [...t.counts]
    .filter(([id, n]) => n >= ANCHOR_MIN_EVENTS && known(id))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, ANCHOR_TOP)
    .filter(([, n]) => n / total >= ANCHOR_MIN_SHARE)
    .map(([id]) => id);
}

/**
 * Anchor entities per active tracker. `written(slug, id)` counts how often
 * the tracker's events write one of the entity's strong names; omitted, the
 * check is skipped (tests of the selection rules alone).
 */
export function selectAnchors(
  trackers: AnchorTrackerStats[],
  kinds: Map<string, EntityKind>,
  written?: (slug: string, id: string) => number,
  excluded: ReadonlySet<string> = new Set(),
): AnchorSelection {
  const visible = trackers.filter((t) => t.status !== 'draft');
  const allEvents = new Map<string, number>();
  for (const t of visible) for (const [id, n] of t.counts) allEvents.set(id, (allEvents.get(id) ?? 0) + n);

  const focus = new Map<string, string[]>();
  const focusTrackers = new Map<string, AnchorTrackerStats[]>();
  for (const t of visible) {
    if (t.status !== 'active') continue;
    const ids = focusCandidates(t, (id) => kinds.has(id) && !(kinds.get(id) === 'place' && PLACE_FREE_DOMAINS.has(t.domain ?? '')));
    focus.set(t.slug, ids);
    for (const id of ids) focusTrackers.set(id, [...(focusTrackers.get(id) ?? []), t]);
  }

  const anchorable = (id: string): boolean => {
    if (!ANCHOR_KINDS.has(kinds.get(id)!)) return false;
    const ts = focusTrackers.get(id) ?? [];
    if (ts.length === 0 || ts.length > ANCHOR_MAX_TRACKERS) return false;
    const inFocus = ts.reduce((acc, t) => acc + (t.counts.get(id) ?? 0), 0);
    return inFocus / (allEvents.get(id) || 1) >= ANCHOR_MIN_CONCENTRATION;
  };

  const bySlug = new Map<string, string[]>();
  const trackersOf = new Map<string, string[]>();
  for (const [slug, ids] of focus) {
    const keep = ids.filter(
      (id) => anchorable(id) && !excluded.has(anchorKey(slug, id)) && (!written || written(slug, id) >= ANCHOR_MIN_WRITTEN),
    );
    if (keep.length === 0) continue;
    bySlug.set(slug, keep);
    for (const id of keep) trackersOf.set(id, [...(trackersOf.get(id) ?? []), slug]);
  }
  return { bySlug, trackersOf };
}

/** "The Pentagon" is written "the Pentagon" mid-sentence; "Las Vegas" and "El Salvador" keep theirs. */
const LEADING_ARTICLE = /^the\s+/i;

/**
 * Names of an entity strong enough to anchor a tracker: its labels (four
 * languages), the corpus terms that resolved to it, and aliases of two
 * words or more (not for places: see isAnchorMention). A leading "The" is
 * dropped ("The Pentagon" → "Pentagon").
 */
export function strongSurfaces(e: Entity, terms: readonly string[] = []): string[] {
  const out = new Set<string>();
  const add = (s: string | undefined) => {
    const v = s?.trim().replace(LEADING_ARTICLE, '');
    if (v && tokenize(v).length > 0) out.add(v);
  };
  for (const l of Object.values(e.labels)) add(l);
  for (const t of terms) add(t);
  if (e.kind !== 'place') for (const list of Object.values(e.aliases ?? {})) for (const a of list ?? []) if (tokenize(a).length >= 2) add(a);
  return [...out];
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Times `foldedText` writes one of `surfaces`, case as written, on word
 * boundaries. The text must already be diacritic-folded (`fold`), so a
 * tracker's text is folded once for all its entities; surfaces are folded here.
 */
export function writtenCount(foldedText: string, surfaces: readonly string[]): number {
  if (!surfaces.length || !foldedText) return 0;
  const alts = [...new Set(surfaces.map((s) => escapeRe(fold(s))))].sort((a, b) => b.length - a.length);
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alts.join('|')})(?![\\p{L}\\p{N}])`, 'gu');
  return foldedText.match(re)?.length ?? 0;
}

/**
 * A mention strong enough to anchor: label, corpus term, a known surname,
 * or a multi-word alias of anything but a place. Place aliases are often
 * nicknames ("Sin City" for Las Vegas put a comic artist's death on bts).
 */
export function isAnchorMention(m: Pick<Mention, 'source' | 'weak' | 'surface'>, kind?: EntityKind): boolean {
  if (m.source === 'label' || m.source === 'term') return true;
  if (m.source === 'surname') return !m.weak;
  if (m.source === 'alias') return kind !== 'place' && tokenize(m.surface).length >= 2;
  return false;
}

export interface TitleMatcherInput {
  entities: Entity[];
  terms?: { term: string; id: string }[];
  dropSurfaces?: { id: string; surface: string }[];
}

/**
 * The ON-05 extractor over the whole catalog (so a name two entities share
 * stays dropped), without the corpus-wide common-word list: computing it
 * reads every event, and the strong-name rule above keeps one-word aliases,
 * the forms that list guards, out of the anchors anyway.
 */
export function buildTitleMatcher(input: TitleMatcherInput): Matcher {
  return buildMatcher({ entities: input.entities, terms: input.terms ?? [], dropSurfaces: input.dropSurfaces ?? [] });
}

/** Catalog entities a headline names strongly, in title order, each once. */
export function titleEntities(m: Matcher, title: string): TitleEntity[] {
  const out: TitleEntity[] = [];
  for (const x of extractEntities(m, { title, detail: '' }).mentions) {
    if (!isAnchorMention(x, m.kinds.get(x.entity)) || out.some((o) => o.id === x.entity)) continue;
    out.push({ id: x.entity, surface: x.surface, ...(m.kinds.get(x.entity) === 'place' ? { place: true as const } : {}) });
  }
  return out;
}
