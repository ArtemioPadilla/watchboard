/**
 * topic-names.ts — how each topic, person and place can be asked for:
 * `/api/topic-names.json` and `/api/entity-names.json`, which the filters, the
 * search page and the 404 page ask for when a reader looks for something. The
 * files are made by topic-names-node.ts. Pure.
 */
import type { Locale } from '../i18n/translations';
import { CALLED, meant, rank, said, WHOLE, words, type Doc } from './match';

export interface TopicNames extends Doc {
  slug: string;
  icon?: string;
  /** The name shown in each language, when it is not the English one (`names[0]`). */
  label: Partial<Record<Locale, string>>;
}

/** A person, country, organisation or place with a page. */
export interface EntityNames extends Doc {
  id: string;
  kind: string;
  /** Its name in Spanish, when it is not `names[0]`. */
  es?: string;
}

export interface Card { kind: string; id: string; name: string; href: string; icon?: string }

export const topicLabel = (t: TopicNames, locale: Locale): string => t.label[locale] ?? t.names[0];

/** Where a topic or an entity is read, in the page's language (entities: English or Spanish). */
export function topicHref(slug: string, locale: Locale, base: string): string {
  return `${base}${locale === 'en' ? '' : `${locale}/`}${slug}/`;
}

/** Shown before the pages that mention the words: only what is called so. */
export const MAX_CARDS = 3;

export function cards(query: string, topics: readonly TopicNames[], entities: readonly EntityNames[], locale: Locale, base: string): Card[] {
  type Item = { t?: TopicNames; e?: EntityNames };
  const items: Item[] = [...topics.map((t) => ({ t })), ...entities.map((e) => ({ e }))];
  return rank(items, query, (x) => (x.t ?? x.e)!)
    .filter((x) => x.score >= CALLED)
    .slice(0, MAX_CARDS)
    .map(({ item: { t, e } }) => t
      ? { kind: 'topic', id: t.slug, name: topicLabel(t, locale), href: topicHref(t.slug, locale, base), ...(t.icon ? { icon: t.icon } : {}) }
      : { kind: e!.kind, id: e!.id, name: (locale === 'es' && e!.es) || e!.names[0], href: `${base}${locale === 'es' ? 'es/' : ''}entity/${e!.id}/` });
}

/** A word in the names of more topics than this ("guerra") says of none that it is the one. */
const SHARED_WORD = 5;

/**
 * The topics and places a query names in a word of it: "ICE Chicago" is ICE
 * and Chicago, "muertos en Gaza" the war in Gaza. No page is called so, and
 * the first ten answers were wheat, batteries ("ICE vehicles") and the
 * weather. `rest`: what is left of the query without that word, to look for
 * inside the topic.
 */
export function namedIn(query: string, topics: readonly TopicNames[], entities: readonly EntityNames[], locale: Locale, base: string): (Card & { rest: string })[] {
  const own = said(query);
  if (own.length < 2) return [];
  const found = own.flatMap((word): (Card & { rest: string; score: number })[] => {
    const left = own.filter((w) => w !== word).join(' ');
    const about = rank(topics, word, (t) => t).filter((x) => x.score >= CALLED);
    if (about.length && (about.length <= SHARED_WORD || about[0].score === WHOLE)) {
      const { item: t, score } = about[0];
      return [{ kind: 'topic', id: t.slug, name: topicLabel(t, locale), href: topicHref(t.slug, locale, base), ...(t.icon ? { icon: t.icon } : {}), rest: left, score }];
    }
    const place = rank(entities, word, (e) => e)[0];
    return place?.score === WHOLE ? [{ kind: place.item.kind, id: place.item.id, name: (locale === 'es' && place.item.es) || place.item.names[0], href: `${base}${locale === 'es' ? 'es/' : ''}entity/${place.item.id}/`, rest: left, score: 0 }] : [];
  });
  return found.sort((a, b) => b.score - a.score).filter((c, i) => found.findIndex((x) => x.id === c.id) === found.indexOf(c) && i < MAX_CARDS).map(({ score: _score, ...c }) => c);
}

/** Every word of the names, as written, for "did you mean". */
export function vocabulary(docs: readonly Doc[]): string[] {
  return [...new Set(docs.flatMap((d) => [...d.names, d.also ?? '']).flatMap((n) => n.match(/[\p{L}\p{N}]+/gu) ?? []))];
}

/** What the reader may have meant, when no topic answers. */
export function topicMeant(query: string, topics: readonly TopicNames[]): string | undefined {
  const known = vocabulary(topics);
  const all = new Set(topics.flatMap((t) => [...t.names, t.also ?? '', t.about ?? '']).flatMap(words));
  const unknown = words(query).filter((w) => ![...all].some((k) => k.startsWith(w)));
  return meant(query, unknown, known);
}

let asked: Promise<TopicNames[]> | undefined;

/** The names of the topics, asked for once per page; none when they cannot be had. */
export function loadTopicNames(base: string): Promise<TopicNames[]> {
  asked ??= fetch(`${base}api/topic-names.json`).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  return asked;
}
