/**
 * Declarative map of translatable fields per data file type.
 * Used by the translation workflow to know which fields to translate
 * and which to preserve as-is (numbers, dates, coordinates, IDs).
 */

export interface FieldSpec {
  /** Dot-path to the field (e.g., 'label', '[].title', '[].sideA.text') */
  path: string;
}

export const TRANSLATABLE_FIELDS: Record<string, FieldSpec[]> = {
  'meta.json': [
    { path: 'heroHeadline' },
    { path: 'heroSubtitle' },
    { path: 'dateline' },
    { path: 'footerNote' },
    { path: 'operationName' },
  ],

  'kpis.json': [
    { path: '[].label' },
    { path: '[].contestNote' },
    { path: '[].deltaNote' },
  ],

  'timeline.json': [
    { path: '[].era' },
    { path: '[].events[].title' },
    { path: '[].events[].detail' },
    { path: '[].events[].whyItMatters' },
  ],

  'events/*.json': [
    { path: '[].title' },
    { path: '[].detail' },
    { path: '[].whyItMatters' },
  ],

  'map-points.json': [
    { path: '[].label' },
    { path: '[].sub' },
  ],

  'casualties.json': [
    { path: '[].category' },
    { path: '[].note' },
  ],

  'econ.json': [
    { path: '[].label' },
  ],

  'claims.json': [
    { path: '[].question' },
    { path: '[].sideA.label' },
    { path: '[].sideA.text' },
    { path: '[].sideB.label' },
    { path: '[].sideB.text' },
    { path: '[].resolution' },
  ],

  'political.json': [
    { path: '[].role' },
    { path: '[].note' },
    { path: '[].quote' },
  ],

  'strike-targets.json': [
    { path: '[].name' },
    { path: '[].detail' },
  ],

  'retaliation.json': [
    { path: '[].name' },
    { path: '[].detail' },
  ],

  'assets.json': [
    { path: '[].name' },
    { path: '[].detail' },
  ],
};

/** Phase 1 files — highest visibility, lowest volume */
export const PHASE1_FILES = ['meta.json', 'kpis.json'];

/** All translatable file patterns */
export const ALL_FILES = Object.keys(TRANSLATABLE_FIELDS);

/**
 * Every file a locale directory may hold, with its translatable fields:
 * TRANSLATABLE_FIELDS plus `digests.json`, which the locale pages read and
 * only trust while it reaches the newest English digest. A spec in
 * TRANSLATABLE_FIELDS, if one is added for digests, wins. Shared by the
 * translation pipeline (scripts/lib/translation-run.ts) and the site's
 * serving rule (src/lib/locale-data.ts), so both agree on what is text.
 */
export const LOCALE_FIELD_SPECS: Record<string, FieldSpec[]> = {
  'digests.json': [{ path: '[].title' }, { path: '[].summary' }],
  ...TRANSLATABLE_FIELDS,
};

/** `meta.json` → `meta.json`, `events/2026-01-01.json` → `events/*.json`, else undefined. */
export function localeSpecKey(rel: string): string | undefined {
  if (/^events\/[^/]+\.json$/.test(rel)) return 'events/*.json';
  return Object.prototype.hasOwnProperty.call(LOCALE_FIELD_SPECS, rel) ? rel : undefined;
}

/** The translatable field patterns of a file relative to `data/`, or undefined when it has none. */
export function translatablePatterns(rel: string): string[] | undefined {
  const key = localeSpecKey(rel);
  return key ? LOCALE_FIELD_SPECS[key].map((f) => f.path) : undefined;
}
