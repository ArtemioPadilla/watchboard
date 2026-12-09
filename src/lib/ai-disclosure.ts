/**
 * ai-disclosure.ts — the one AI label line every surface carries (review
 * items E6-01 / decision D4(a)).
 *
 * Art. 50(4) of the EU AI Act (in force since 2 Aug 2026) asks for the label
 * at first exposure, and a one-line label costs readers less trust than a
 * long one. So the wording lives here, once, and every surface that shows
 * machine-written text — the tracker pages (ProvenanceBadge), the RSS feeds,
 * the public JSON API, the daily video captions, the Telegram tracker
 * updates and the social posts — builds its line from these helpers instead
 * of wording its own.
 *
 * Two kinds, because not everything automated is AI:
 *   - `ai`        — written by a language model from cited sources (nightly
 *                   update, heavy scan, digests, video headlines, social queue).
 *   - `automated` — selected by deterministic keyword scoring with no model
 *                   and no human check (the 15-minute light scan).
 *
 * Pure: no I/O. Safe to import from Astro pages and from Node scripts.
 */

import { DATA_LICENSE_LINE } from './licence';

export type DisclosureLocale = 'en' | 'es' | 'fr' | 'pt';
export type DisclosureKind = 'ai' | 'automated';

/** Production origin, for surfaces read outside the site (feeds, API, posts). */
export const SITE_URL = 'https://watchboard.dev';

/** Locales that have their own methodology / corrections pages. */
const PAGE_LOCALES: ReadonlySet<DisclosureLocale> = new Set(['en', 'es']);

const LABEL: Readonly<Record<DisclosureKind, Readonly<Record<DisclosureLocale, string>>>> = {
  ai: {
    en: 'AI-generated summary from cited sources',
    es: 'Resumen generado con IA a partir de fuentes citadas',
    fr: 'Résumé généré par IA à partir de sources citées',
    pt: 'Resumo gerado por IA a partir de fontes citadas',
  },
  automated: {
    en: 'Automated, unverified: keyword-matched headlines, no AI and no human review',
    es: 'Automatizado, sin verificar: titulares por palabras clave, sin IA ni revisión humana',
    fr: 'Automatisé, non vérifié : titres repérés par mots-clés, sans IA ni relecture humaine',
    pt: 'Automatizado, não verificado: manchetes por palavras-chave, sem IA nem revisão humana',
  },
};

/** The short form, for posts with a hard length limit (X, Bluesky). */
const SHORT_LABEL: Readonly<Record<DisclosureKind, Readonly<Record<DisclosureLocale, string>>>> = {
  ai: {
    en: 'AI-generated summary',
    es: 'Resumen generado con IA',
    fr: 'Résumé généré par IA',
    pt: 'Resumo gerado por IA',
  },
  automated: {
    en: 'Automated, unverified',
    es: 'Automatizado, sin verificar',
    fr: 'Automatisé, non vérifié',
    pt: 'Automatizado, não verificado',
  },
};

const METHODOLOGY: Readonly<Record<DisclosureLocale, string>> = {
  en: 'Methodology',
  es: 'Metodología',
  fr: 'Méthodologie',
  pt: 'Metodologia',
};

/** Separator between the label and the methodology link. */
export const DISCLOSURE_SEPARATOR = ' · ';

function norm(locale: string | undefined): DisclosureLocale {
  return locale === 'es' || locale === 'fr' || locale === 'pt' ? locale : 'en';
}

/** "AI-generated summary from cited sources" in `locale` (English for unknown locales). */
export function disclosureLabel(kind: DisclosureKind = 'ai', locale?: string): string {
  return LABEL[kind][norm(locale)];
}

export function shortDisclosureLabel(kind: DisclosureKind = 'ai', locale?: string): string {
  return SHORT_LABEL[kind][norm(locale)];
}

export function methodologyLabel(locale?: string): string {
  return METHODOLOGY[norm(locale)];
}

/** Locale prefix of a page that exists in that locale; English otherwise. */
function pagePrefix(locale?: string): string {
  const l = norm(locale);
  return PAGE_LOCALES.has(l) && l !== 'en' ? `${l}/` : '';
}

/**
 * Site-relative path of the methodology page: `{base}methodology/` or
 * `{base}es/methodology/`. Locales without their own page get the English one.
 */
export function methodologyPath(locale?: string, basePath = '/'): string {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return `${base}${pagePrefix(locale)}methodology/`;
}

export function correctionsPath(locale?: string, basePath = '/'): string {
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return `${base}${pagePrefix(locale)}corrections/`;
}

/** Absolute methodology URL, for text read off-site. */
export function methodologyUrl(locale?: string, site = SITE_URL): string {
  return `${site.replace(/\/$/, '')}${methodologyPath(locale)}`;
}

export function correctionsUrl(locale?: string, site = SITE_URL): string {
  return `${site.replace(/\/$/, '')}${correctionsPath(locale)}`;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * The full label line.
 *  - `text`: "AI-generated summary from cited sources · Methodology: https://watchboard.dev/methodology/"
 *    (plain text surfaces: RSS descriptions, video captions read off-site).
 *  - `html`: "<i>AI-generated summary from cited sources · <a href="…">Methodology</a></i>"
 *    (Telegram parse_mode HTML).
 */
export function disclosureLine(
  opts: { kind?: DisclosureKind; locale?: string; format?: 'text' | 'html'; site?: string } = {},
): string {
  const { kind = 'ai', locale, format = 'text', site = SITE_URL } = opts;
  const label = disclosureLabel(kind, locale);
  const url = methodologyUrl(locale, site);
  if (format === 'html') {
    return `<i>${escapeHtml(label)}${DISCLOSURE_SEPARATOR}<a href="${escapeHtml(url)}">${escapeHtml(methodologyLabel(locale))}</a></i>`;
  }
  return `${label}${DISCLOSURE_SEPARATOR}${methodologyLabel(locale)}: ${url}`;
}

/**
 * The short line for length-limited posts: "AI-generated summary · watchboard.dev/methodology".
 * The bare URL keeps it short and is still linked by X and by Bluesky's facet detection.
 */
export function shortDisclosureLine(opts: { kind?: DisclosureKind; locale?: string } = {}): string {
  const { kind = 'ai', locale } = opts;
  const host = SITE_URL.replace(/^https?:\/\//, '');
  const path = methodologyPath(locale).replace(/\/$/, '');
  return `${shortDisclosureLabel(kind, locale)}${DISCLOSURE_SEPARATOR}${host}${path}`;
}

/** Whether `text` already carries a label line of any kind or locale (keeps appends idempotent). */
export function hasDisclosure(text: string): boolean {
  for (const kind of Object.keys(LABEL) as DisclosureKind[]) {
    for (const l of Object.keys(LABEL[kind]) as DisclosureLocale[]) {
      if (text.includes(LABEL[kind][l]) || text.includes(SHORT_LABEL[kind][l])) return true;
    }
  }
  return false;
}

/**
 * Appends the plain-text label as its own paragraph: what the RSS feeds put
 * under every item description. Idempotent.
 */
export function withDisclosure(text: string, opts: { kind?: DisclosureKind; locale?: string } = {}): string {
  if (hasDisclosure(text)) return text;
  const body = text.trimEnd();
  const line = disclosureLine({ ...opts, format: 'text' });
  return body ? `${body}\n\n— ${line}` : line;
}

/**
 * The `disclaimer` object of every public API file: machine-readable, so an
 * agent that quotes the data can carry the label with it.
 */
export interface ApiDisclaimer {
  generatedBy: 'ai';
  label: string;
  methodology: string;
  corrections: string;
  /** Terms for the data and text (LICENSE-DATA.md): all rights reserved, code MIT. */
  license: string;
}

export function apiDisclaimer(site = SITE_URL): ApiDisclaimer {
  return {
    generatedBy: 'ai',
    label: disclosureLabel('ai', 'en'),
    methodology: methodologyUrl('en', site),
    corrections: correctionsUrl('en', site),
    license: DATA_LICENSE_LINE,
  };
}

const HASHTAG_PARAGRAPH = /^(?:#[\p{L}\p{N}_]+\s*)+$/u;

/**
 * Puts `line` in its own paragraph just before a trailing hashtag-only
 * paragraph ("#OSINT #Watchboard"), or at the end when there is none: where
 * the daily video captions carry the label. Idempotent.
 */
export function addLabelParagraph(text: string, line: string): string {
  if (hasDisclosure(text)) return text;
  const paragraphs = text.trimEnd().split(/\n{2,}/);
  const last = paragraphs[paragraphs.length - 1] ?? '';
  if (paragraphs.length > 1 && HASHTAG_PARAGRAPH.test(last.trim())) {
    return [...paragraphs.slice(0, -1), line, last].join('\n\n');
  }
  return text.trimEnd() ? `${text.trimEnd()}\n\n${line}` : line;
}

/** Removes label paragraphs (any kind, any locale): for text that is re-labelled downstream. */
export function stripDisclosure(text: string): string {
  return text
    .split(/\n{2,}/)
    .filter((p) => !hasDisclosure(p))
    .join('\n\n');
}
