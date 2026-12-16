/**
 * search-facets.ts — the filters the site search offers (ontology plan
 * ON-12, spec §7 "Búsqueda (Pagefind): facetas por entidad y tipo").
 *
 * Pagefind reads `data-pagefind-filter` attributes from each indexed page;
 * `SearchFacets.astro` writes them, hidden, from the values built here. Five
 * filters, each with a short list of values so the panel stays usable:
 *
 * - topic: the tracker's ontology topics (ontology/topics.json, ≤ 77 values);
 * - event type: the vocabulary *group* of an event's `typeId` (ON-01, 12
 *   values) — the same text as the event page's type badge, which shows the
 *   group because one raw text maps to one type even when it is too broad
 *   for it (event-types.ts `eventTypeBadge`);
 * - key actor: the page's catalog entities, but only those among the
 *   ENTITY_FACET_LIMIT entities with the most facts, so the list is a list
 *   of the corpus's main actors and not of 450 names;
 * - tracker: the tracker's short name;
 * - period: a year from 2000, a decade in the 20th century, a century from
 *   1500, then one "Before 1500" bucket (≈ 42 values for 4,000 years).
 *
 * Values are the labels in the page locale, not ids. Pagefind builds one
 * index per `<html lang>`, so the Spanish values never meet the English
 * ones, and its default UI has no hook to relabel a value: an id would be
 * what the reader sees. The filter names are localized for the same reason.
 *
 * Everything here is pure; search-facets-node.ts looks the inputs up in the
 * ontology graph at build time.
 */
import { t, tf, type Locale } from '../i18n/translations';
import { eventTypeGroupLabel, resolveTypeId } from './ontology/event-types';
import { topicById } from './ontology/topics';

export type FacetKey = 'topic' | 'type' | 'entity' | 'tracker' | 'period';

/** Order of the filters in the markup (Pagefind's panel sorts them by name). */
export const FACET_KEYS: readonly FacetKey[] = ['topic', 'type', 'entity', 'tracker', 'period'];

/** Entities offered as filter values: the most-told across the corpus. */
export const ENTITY_FACET_LIMIT = 50;
/** Entities one page contributes (the key actors block shows as many). */
export const ENTITY_FACETS_PER_PAGE = 6;
/** Trackers an entity page contributes, most events first. */
export const TRACKER_FACETS_PER_ENTITY = 6;

/** From this year on, a period is one year. */
export const PERIOD_YEARS_FROM = 2000;
/** From this year to PERIOD_YEARS_FROM, a period is a decade. */
export const PERIOD_DECADES_FROM = 1900;
/** From this year to PERIOD_DECADES_FROM, a century; before it, one bucket. */
export const PERIOD_CENTURIES_FROM = 1500;

/** Longest value kept; longer labels are cut at a word boundary. */
const MAX_VALUE_LENGTH = 80;

export interface Facet {
  key: FacetKey;
  /** Filter name as Pagefind shows it, in the page locale. */
  name: string;
  value: string;
}

export type FacetValues = Partial<Record<FacetKey, readonly (string | undefined)[]>>;

const NAME_KEY = {
  topic: 'search.facet.topic',
  type: 'search.facet.type',
  entity: 'search.facet.entity',
  tracker: 'search.facet.tracker',
  period: 'search.facet.period',
} as const satisfies Record<FacetKey, string>;

/** The filter name in a locale ("Topic", "Tema"…). */
export function facetName(key: FacetKey, locale: Locale): string {
  return t(NAME_KEY[key], locale);
}

/**
 * A value as it may go into the index. Pagefind's UI writes filter values
 * with innerHTML, so angle brackets are dropped (labels come from Wikidata
 * and tracker configs); control characters and runs of whitespace collapse
 * to one space; an over-long label is cut at the last word that fits.
 */
export function cleanFacetValue(value: string): string {
  let v = value.replace(/[<>]/g, '').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim();
  if (v.length > MAX_VALUE_LENGTH) {
    const cut = v.slice(0, MAX_VALUE_LENGTH + 1);
    const space = cut.lastIndexOf(' ');
    v = (space > 0 ? cut.slice(0, space) : v.slice(0, MAX_VALUE_LENGTH)).trim();
  }
  return v;
}

/** The year of an ISO-like date (`2026-03-01`, `-0550-01-01`, `1810`); undefined when there is none. */
export function yearOf(date: string | undefined | null): number | undefined {
  const m = /^\s*(-?\d{1,7})(?:-|$)/.exec(date ?? '');
  return m ? Number(m[1]) : undefined;
}

/** The period a year falls in, as a filter value. */
export function periodOf(year: number, locale: Locale): string {
  if (year >= PERIOD_YEARS_FROM) return String(year);
  if (year >= PERIOD_DECADES_FROM) {
    const from = Math.floor(year / 10) * 10;
    return `${from}–${from + 9}`;
  }
  if (year >= PERIOD_CENTURIES_FROM) {
    const from = Math.floor(year / 100) * 100;
    return `${from}–${from + 99}`;
  }
  return tf('search.facet.before', locale, { year: PERIOD_CENTURIES_FROM });
}

/**
 * Every period from `fromYear` to `toYear` inclusive, oldest first. A span
 * of 2.5 million years is still ≈ 42 values: the steps are buckets, not years.
 */
export function periodsBetween(fromYear: number, toYear: number, locale: Locale): string[] {
  if (!Number.isFinite(fromYear) || !Number.isFinite(toYear) || toYear < fromYear) return [];
  const out: string[] = [];
  let y = fromYear;
  if (y < PERIOD_CENTURIES_FROM) {
    out.push(periodOf(y, locale));
    y = PERIOD_CENTURIES_FROM;
  }
  while (y <= toYear) {
    const p = periodOf(y, locale);
    if (out[out.length - 1] !== p) out.push(p);
    y = y >= PERIOD_YEARS_FROM ? y + 1 : y >= PERIOD_DECADES_FROM ? Math.floor(y / 10) * 10 + 10 : Math.floor(y / 100) * 100 + 100;
  }
  return out;
}

/** Topic labels for topic ids; ids outside the vocabulary are skipped. */
export function topicValues(ids: readonly string[] | undefined, locale: Locale): string[] {
  return (ids ?? []).flatMap((id) => {
    const topic = topicById(id);
    return topic ? [topic.label[locale]] : [];
  });
}

/** The event-type filter value: the vocabulary group of the raw `type` ("Conflict", "Diplomacia"…). */
export function eventTypeValue(rawType: string | undefined, locale: Locale): string {
  return eventTypeGroupLabel(resolveTypeId(rawType), locale);
}

export interface RankedEntity {
  id: string;
  facts: number;
  page: { indexable: boolean };
}

/**
 * The entities that may be filter values: those with an entity page (the
 * SEO guard), the `limit` with most facts, ties by id.
 */
export function topFacetEntities(entities: Iterable<RankedEntity>, limit = ENTITY_FACET_LIMIT): Set<string> {
  return new Set(
    [...entities]
      .filter((e) => e.page.indexable)
      .sort((a, b) => b.facts - a.facts || a.id.localeCompare(b.id))
      .slice(0, limit)
      .map((e) => e.id),
  );
}

/**
 * The facets of one page: values cleaned, empty ones and repeats dropped,
 * in FACET_KEYS order.
 */
export function buildFacets(values: FacetValues, locale: Locale): Facet[] {
  const out: Facet[] = [];
  for (const key of FACET_KEYS) {
    const seen = new Set<string>();
    const name = facetName(key, locale);
    for (const raw of values[key] ?? []) {
      if (!raw) continue;
      const value = cleanFacetValue(raw);
      if (!value || seen.has(value)) continue;
      seen.add(value);
      out.push({ key, name, value });
    }
  }
  return out;
}

/** The attribute Pagefind reads: the value comes from `data-value`, so commas and colons in it are safe. */
export function pagefindFilterAttr(facet: Facet): string {
  return `${facet.name}[data-value]`;
}
