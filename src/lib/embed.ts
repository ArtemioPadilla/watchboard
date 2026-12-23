/**
 * embed.ts — the one statement of what the /embed/{slug}/ widget is, shared
 * by the widget itself (src/pages/embed/[tracker].astro), the embed dialog on
 * the dashboard (EmbedModal.astro) and the documentation for journalists
 * (/embeds/ and /es/embeds/, review item D-05).
 *
 * The snippet people paste into their CMS, the sizes we recommend and the
 * options the widget reads were three hand-written copies; a size changed in
 * one and not the others ships a widget that clips its own footer.
 *
 * Pure: no I/O. Safe to import from Astro pages and from browser scripts.
 */

/** Production origin, used in the snippet people paste on other sites. */
export const EMBED_SITE_URL = 'https://watchboard.dev';

/** Recommended iframe size: the card is at most 350 px wide plus 8 px body padding. */
export const EMBED_SIZE = { width: 360, height: 240 } as const;

/** Smallest frame the card fits in without clipping its footer or the AI label. */
export const EMBED_MIN_SIZE = { width: 300, height: 220 } as const;

export type EmbedTheme = 'dark' | 'light';
export type EmbedLang = 'en' | 'es' | 'fr' | 'pt';

/** Languages the widget's own labels are translated into (`?lang=`). */
export const EMBED_LANGS: readonly EmbedLang[] = ['en', 'es', 'fr', 'pt'];

export interface EmbedOptions {
  /** `light` adds `?theme=light`; dark is the default and adds nothing. */
  theme?: EmbedTheme;
  /** Forces the widget's labels into this language; omitted = reader's browser language. */
  lang?: EmbedLang;
}

/**
 * Freshness thresholds, in hours since `meta.lastUpdated`. The widget computes
 * the badge again in the reader's browser with the same numbers, because the
 * page is static: a badge computed only at build time says "Up to date" for as long
 * as the site goes without a rebuild (it once went 16 days).
 */
export const EMBED_FRESH_HOURS = 24;
export const EMBED_RECENT_HOURS = 168;

export type EmbedFreshness = 'fresh' | 'recent' | 'stale';

export function embedFreshness(updatedAt: string, now: Date = new Date()): EmbedFreshness {
  const t = Date.parse(updatedAt);
  if (Number.isNaN(t)) return 'stale';
  const hours = (now.getTime() - t) / 3_600_000;
  if (hours <= EMBED_FRESH_HOURS) return 'fresh';
  if (hours <= EMBED_RECENT_HOURS) return 'recent';
  return 'stale';
}

/** Badge text per state and language. Index order matches the inline script in the widget. */
export const EMBED_FRESHNESS_LABELS: Readonly<Record<EmbedLang, Readonly<Record<EmbedFreshness, string>>>> = {
  en: { fresh: 'Up to date', recent: 'Recent', stale: 'Out of date' },
  es: { fresh: 'Al día', recent: 'Reciente', stale: 'Desactualizado' },
  fr: { fresh: 'À jour', recent: 'Récent', stale: 'Pas à jour' },
  pt: { fresh: 'Em dia', recent: 'Recente', stale: 'Desatualizado' },
};

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** `{site}/embed/{slug}/` plus the query the options ask for. */
export function embedUrl(slug: string, opts: EmbedOptions = {}, site = EMBED_SITE_URL): string {
  const params: string[] = [];
  if (opts.theme === 'light') params.push('theme=light');
  if (opts.lang) params.push(`lang=${opts.lang}`);
  const origin = site.replace(/\/$/, '');
  return `${origin}/embed/${encodeURIComponent(slug)}/${params.length ? `?${params.join('&')}` : ''}`;
}

/**
 * The iframe snippet, HTML-escaped where it interpolates. `loading="lazy"` so
 * a widget below the fold costs the host page nothing until it scrolls near.
 * `responsive` fills the column up to 400 px instead of a fixed width.
 */
export function iframeSnippet(
  slug: string,
  trackerName: string,
  opts: EmbedOptions = {},
  site = EMBED_SITE_URL,
  layout: 'fixed' | 'responsive' = 'fixed',
): string {
  const src = escapeAttr(embedUrl(slug, opts, site));
  const title = escapeAttr(`${trackerName} — Watchboard`);
  const width = layout === 'responsive' ? '100%' : String(EMBED_SIZE.width);
  const maxWidth = layout === 'responsive' ? '400px' : '100%';
  return `<iframe src="${src}" width="${width}" height="${EMBED_SIZE.height}" style="border:none;border-radius:8px;max-width:${maxWidth};" title="${title}" loading="lazy"></iframe>`;
}

/** Locales with their own embed documentation page. */
const DOC_LOCALES = new Set(['es']);

/** `{base}embeds/` or `{base}es/embeds/`; other locales get the English page. */
export function embedDocsPath(locale?: string, basePath = '/'): string {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return `${base}${locale && DOC_LOCALES.has(locale) ? `${locale}/` : ''}embeds/`;
}

/**
 * The widget's Content-Security-Policy, delivered as a `<meta>` because GitHub
 * Pages sends no headers. A strict subset of the site policy in BaseLayout.astro
 * (tests/render/embed.render-test.ts checks every source against it): the card
 * fetches nothing, loads no analytics and no third-party script.
 *
 * `'unsafe-inline'` is what `astro dev` serves; scripts/csp-hashes.ts replaces
 * it with the hashes of the page's two inline scripts in `dist/`, as on every
 * other page.
 *
 * No `frame-ancestors`: the page exists to be framed by other sites, and the
 * directive is ignored in a `<meta>` anyway. public/_headers detaches the
 * site-wide `frame-ancestors 'none'` / `X-Frame-Options` for /embed/*.
 */
export const EMBED_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');
