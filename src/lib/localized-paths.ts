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

/** English path → its Spanish one. Longest first: the first prefix that matches wins. */
const ES_PATHS: readonly (readonly [en: string, es: string])[] = [
  ['/today/archive/', '/hoy/archivo/'],
  ['/today/', '/hoy/'],
  ['/topics/', '/temas/'],
  ['/storylines/', '/hilos/'],
  ['/privacy/', '/privacidad/'],
];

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
  return locale === 'es' ? swap(path, ES_PATHS) : path;
}

/** `/hoy/2026-12-22/` (a path behind `/es`) → `/today/2026-12-22/`. */
export function fromLocalePath(path: string, locale: string): string {
  return locale === 'es' ? swap(path, ES_PATHS.map(([en, es]) => [es, en] as const)) : path;
}
