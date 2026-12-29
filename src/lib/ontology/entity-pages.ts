/**
 * ontology/entity-pages.ts — what the public entity pages show (ontology plan
 * ON-10, docs/specs/2026-12-ontologia-trackers-eventos.md §7, decision O4).
 *
 * One page per entity that clears the SEO guard of graph.ts
 * (`entityPageIndexable`: ≥ ENTITY_PAGE_MIN_FACTS facts told by
 * ≥ ENTITY_PAGE_MIN_TRACKERS trackers) and no page at all for the rest: an
 * entity below the guard is not a thin `noindex` page, it does not exist, so
 * the sitemap (which lists the pages that were built) cannot list it either.
 *
 * Pure: the graph, its input and an index of event dates and titles come in
 * as arguments. entity-pages-node.ts reads them from the repository once per
 * process, and the routes, BaseLayout's SEO index and the sitemap all read
 * that one memoised result.
 */
import { eventToSlug } from '../event-slug';
import { latestDay } from '../seo';
import type { Graph, GraphInput, Labels } from './graph';

/** Days that count as "now" when a page names the topic its entity is most in. */
export const MAIN_TOPIC_DAYS = 90;

/** Facts listed on a page, newest first. The fact count says how many exist. */
export const ENTITY_PAGE_MAX_ITEMS = 40;

/** Locales an entity page is built in (`/entity/{id}/`, `/es/entity/{id}/`). */
export const ENTITY_PAGE_LOCALES = ['en', 'es'] as const;
export type EntityPageLocale = (typeof ENTITY_PAGE_LOCALES)[number];

/** Date and title of one event, as its permalink page resolves them. */
export interface EventRecord {
  /** `YYYY-MM-DD`, the date the event permalink is built from; null when the event has none (and so no page). */
  date: string | null;
  title: string;
}

/** `${tracker}/${eventId}` → the event's date and title. */
export type EventIndex = ReadonlyMap<string, EventRecord>;

export interface EntityPageEventLink {
  tracker: string;
  trackerName: string;
  /** The event's id in its tracker. */
  event: string;
  title: string;
  date: string;
  /** Permalink slug, `/{tracker}/events/{slug}/` (event-slug.ts). */
  slug: string;
}

export interface EntityPageItem {
  /** A happening several trackers tell, or one tracker's event that no happening groups. */
  kind: 'happening' | 'event';
  id: string;
  date: string;
  title: string;
  /** The tracker events behind the item: one for an event, two or more for a happening. */
  events: EntityPageEventLink[];
}

export interface EntityPage {
  id: string;
  kind: string;
  labels: Labels;
  description?: string;
  descriptionEs?: string;
  /** Events, all trackers, that name the entity. */
  events: number;
  /** Distinct facts (graph.ts): the guard counts these. */
  facts: number;
  trackers: Array<{ slug: string; name: string; events: number }>;
  /** The topic that names it most these days, or ever when none does: its page says what is going on. */
  mainTopic: string;
  /** The topic that is about it (tracker.json `subject`): that is its page, and this one is not built. */
  topic?: string;
  /** The newest ENTITY_PAGE_MAX_ITEMS facts that have a dated event page. */
  items: EntityPageItem[];
  /** Newest date among `items`, never after the build day: the sitemap lastmod. */
  lastmod: string | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Entity pages for every entity of `graph` whose guard passes, in the graph's
 * order (most facts first).
 */
export function buildEntityPages(input: GraphInput, graph: Graph, events: EventIndex, now: Date): Map<string, EntityPage> {
  const trackerName = (slug: string): string => {
    const t = input.trackers.find((x) => x.slug === slug);
    return t ? t.shortName || t.name : slug;
  };
  const names = new Map<string, string>();
  const nameOf = (slug: string): string => {
    let n = names.get(slug);
    if (n === undefined) names.set(slug, (n = trackerName(slug)));
    return n;
  };

  const indexable = new Set([...graph.entities.values()].filter((e) => e.page.indexable).map((e) => e.id));

  // Events no happening groups, per entity, in one pass over the corpus. Only
  // trackers the graph shows (drafts are already out of graph.trackers).
  const ungrouped = new Map<string, string[]>();
  const lately = new Map<string, Map<string, number>>();
  const since = new Date(now.getTime() - MAIN_TOPIC_DAYS * 864e5).toISOString().slice(0, 10);
  for (const slug of [...graph.trackers.keys()].sort()) {
    for (const [eventId, ev] of Object.entries(input.eventEntities[slug] ?? {})) {
      const key = `${slug}/${eventId}`;
      const recent = (events.get(key)?.date ?? '') >= since;
      const grouped = graph.happeningOfEvent.has(key);
      for (const id of new Set(ev.entities)) {
        if (!indexable.has(id)) continue;
        if (recent) {
          const by = lately.get(id) ?? new Map<string, number>();
          lately.set(id, by.set(slug, (by.get(slug) ?? 0) + 1));
        }
        if (grouped) continue;
        let list = ungrouped.get(id);
        if (!list) ungrouped.set(id, (list = []));
        list.push(key);
      }
    }
  }

  const link = (tracker: string, event: string, fallbackTitle: string): EntityPageEventLink | null => {
    const rec = events.get(`${tracker}/${event}`);
    // An event the tracker no longer has, or one without a day, has no page to link.
    if (!rec?.date || !DAY.test(rec.date)) return null;
    const date = rec.date;
    return { tracker, trackerName: nameOf(tracker), event, title: rec.title || fallbackTitle, date, slug: eventToSlug(date, event) };
  };

  const topicOf = new Map(input.trackers.flatMap((t) => (t.subject && graph.trackers.has(t.slug) ? [[t.subject, t.slug] as const] : [])));
  const pages = new Map<string, EntityPage>();
  for (const e of graph.entities.values()) {
    if (!e.page.indexable) continue;
    const items: EntityPageItem[] = [];
    for (const h of e.happenings) {
      const node = graph.happenings.get(h.id);
      if (!node) continue;
      const members = node.events
        .map((m) => link(m.tracker, m.event, m.title))
        .filter((m): m is EntityPageEventLink => m !== null);
      if (members.length === 0) continue;
      items.push({ kind: 'happening', id: h.id, date: h.date, title: h.title, events: members });
    }
    for (const key of ungrouped.get(e.id) ?? []) {
      const slash = key.indexOf('/');
      const m = link(key.slice(0, slash), key.slice(slash + 1), '');
      if (!m) continue;
      items.push({ kind: 'event', id: key, date: m.date, title: m.title, events: [m] });
    }
    items.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    const shown = items.slice(0, ENTITY_PAGE_MAX_ITEMS);
    const [mainTopic] = [...(lately.get(e.id) ?? [])].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? [e.trackers[0].slug];
    pages.set(e.id, {
      id: e.id,
      kind: e.kind,
      labels: e.labels,
      ...(e.description ? { description: e.description } : {}),
      ...(e.descriptionEs ? { descriptionEs: e.descriptionEs } : {}),
      events: e.events,
      facts: e.facts,
      trackers: e.trackers,
      mainTopic,
      ...(topicOf.has(e.id) ? { topic: topicOf.get(e.id)! } : {}),
      items: shown,
      lastmod: latestDay(shown.map((i) => i.date), now),
    });
  }
  return pages;
}

/** A label as a name: Wikidata writes many in Spanish as common nouns ("cártel de Jalisco Nueva Generación"). */
export const asName = (label: string): string => label.charAt(0).toUpperCase() + label.slice(1);

/** The entity's name in `locale`, English when the catalog has none. */
export function entityLabel(labels: Labels, locale: string): string {
  const l = labels[locale as keyof Labels];
  return asName(typeof l === 'string' && l.trim() ? l : labels.en);
}

/** Wikidata items only: `x_…` entities (spec §6.2) have no Wikidata page. */
export function wikidataUrl(id: string): string | null {
  return /^Q\d+$/.test(id) ? `https://www.wikidata.org/wiki/${id}` : null;
}

/** schema.org type for an entity kind (ontology/entities/*.json `kind`). */
export function entitySchemaType(kind: string): 'Person' | 'Organization' | 'Country' | 'Place' | 'Thing' {
  switch (kind) {
    case 'person':
      return 'Person';
    case 'organization':
    case 'armed_group':
      return 'Organization';
    case 'state':
      return 'Country';
    case 'place':
      return 'Place';
    default:
      return 'Thing';
  }
}

/** Kinds in the order the index lists them; unknown kinds go last. */
export const ENTITY_KIND_ORDER = ['person', 'organization', 'armed_group', 'state', 'place'] as const;

/**
 * The translation key for a kind's name (`entity.kind.person`) or its group
 * heading (`entity.group.person`); `….other` for a kind without one.
 */
export function entityKindKey<P extends 'entity.kind' | 'entity.group'>(prefix: P, kind: string): `${P}.${(typeof ENTITY_KIND_ORDER)[number] | 'other'}` {
  const known = (ENTITY_KIND_ORDER as readonly string[]).includes(kind) ? kind : 'other';
  return `${prefix}.${known}` as `${P}.${(typeof ENTITY_KIND_ORDER)[number] | 'other'}`;
}
