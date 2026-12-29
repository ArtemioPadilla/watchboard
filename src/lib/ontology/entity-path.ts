/**
 * ontology/entity-path.ts — links to the public entity pages (ON-10).
 *
 * Both read the memoised entity pages
 * (entity-pages-node.ts, node:fs), so it is for build-time code only: .astro
 * frontmatter, getStaticPaths, scripts. Never import this file from a React
 * island. Link to an entity only when `hasEntityPage(id)` is true: entities
 * below the SEO guard (graph.ts `entityPageIndexable`) have no page at all.
 */
import { ENTITY_PAGE_LOCALES, type EntityPageLocale } from './entity-pages';
import { getEntityPages } from './entity-pages-node';

function pageLocale(locale: string | undefined): EntityPageLocale {
  return (ENTITY_PAGE_LOCALES as readonly string[]).includes(locale ?? '') ? (locale as EntityPageLocale) : 'en';
}

/**
 * `/entity/Q30/` or `/es/entity/Q30/`. Locales without entity pages (fr, pt)
 * get the English page. A name we follow (`topic`) has its topic's page, in
 * every language. With no `id`, the index (`/entity/`, `/es/entity/`).
 */
export function entityPath(id: string | undefined, locale?: string, basePath = '/'): string {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const topic = id ? getEntityPages().get(id)?.topic : undefined;
  if (topic) return `${base}${!locale || locale === 'en' ? '' : `${locale}/`}${topic}/`;
  const prefix = pageLocale(locale) === 'en' ? '' : `${pageLocale(locale)}/`;
  return id ? `${base}${prefix}entity/${encodeURIComponent(id)}/` : `${base}${prefix}entity/`;
}

/** True only for entities whose page is generated (the SEO guard passed). */
export function hasEntityPage(id: string): boolean {
  return getEntityPages().has(id);
}
