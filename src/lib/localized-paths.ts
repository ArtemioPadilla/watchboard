/**
 * localized-paths.ts — pages whose address is translated: `/today/` in English
 * is `/es/hoy/` in Spanish. Everything else that exists in two languages keeps
 * its address behind the prefix (`/x/` ↔ `/es/x/`).
 *
 * One table for hreflang (seo.ts), the language switcher (language-links.ts)
 * and the client's language change (translations.ts), so no surface can send a
 * reader to an address the others do not know. Paths here are locale-less: the
 * `/es` prefix is the caller's business.
 */

/** English path → the one of each language. Longest first: the first prefix that matches wins. */
type Pairs = readonly (readonly [en: string, local: string])[];
const ES_PATHS: Pairs = [
  ['/map/', '/mapa/'],
  ['/today/archive/', '/hoy/archivo/'],
  ['/today/', '/hoy/'],
  ['/topics/', '/temas/'],
  ['/storylines/', '/hilos/'],
  ['/privacy/', '/privacidad/'],
  ['/about/', '/acerca/'],
  ['/report/', '/reportar/'],
  ['/metrics/', '/estado/'],
];

const PATHS: Record<string, Pairs> = {
  es: ES_PATHS,
  fr: [['/map/', '/carte/'], ['/topics/', '/sujets/']],
  pt: [['/map/', '/mapa/'], ['/topics/', '/temas/']],
};

function swap(path: string, pairs: readonly (readonly [string, string])[]): string {
  const p = path.startsWith('/') ? path : `/${path}`;
  const probe = p.endsWith('/') ? p : `${p}/`;
  for (const [from, to] of pairs) {
    if (probe.startsWith(from)) return `${to}${probe.slice(from.length)}`;
  }
  return p;
}

/** `/today/2026-12-22/` → `/hoy/2026-12-22/`; a path with no translated address is returned as it is. */
export function toLocalePath(path: string, locale: string): string {
  return PATHS[locale] ? swap(path, PATHS[locale]) : path;
}

/** `/hoy/2026-12-22/` (a path behind `/es`) → `/today/2026-12-22/`. */
export function fromLocalePath(path: string, locale: string): string {
  return PATHS[locale] ? swap(path, PATHS[locale].map(([en, local]) => [local, en] as const)) : path;
}

/** The language an address without a prefix is written in: `/hoy/` is Spanish, `/carte/` French, `/today/` none in particular. */
export function localeOfPath(path: string): 'es' | 'fr' | 'pt' | null {
  return (['es', 'fr', 'pt'] as const).find((l) => PATHS[l].some(([, local]) => path === local)) ?? null;
}
