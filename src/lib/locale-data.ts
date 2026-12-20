/**
 * When a translated data file may stand in for the English one, and what is
 * served in its place.
 *
 * `trackers/{slug}/data-{locale}/` holds translations of English files under
 * `data/` (meta, kpis, digests, timeline, events/*.json, …). For months the
 * loader preferred them unconditionally, so when `translate-data.yml` stopped
 * publishing the Spanish and Portuguese sites froze in April 2026 while the
 * English kept moving (docs/reviews/2026-12/audits/accesibilidad-traducciones.md,
 * T1). The rule since then: a translation is served only while it translates
 * the English text that is live now. Anything else falls back to English —
 * today's news in the wrong language beats last season's news in the right one.
 *
 * The decision is made **per file**, from `translation-hashes.json` (written by
 * `scripts/lib/translation-run.ts` only after the translation validated):
 *
 * - **Version 3** (since 2026-12-20) records, per locale and file, the sha256
 *   of the file's *translatable projection* (`projectionHash`): every string
 *   at a translatable field (`src/lib/translation-fields.ts`) with its exact
 *   path. A locale file is served while that equals the projection of the
 *   English file as it is now — the text it translates is today's text — and
 *   what is served is the English file with only those strings replaced by
 *   the translation (`spliceTranslation`): values, dates, ids, URLs, tiers and
 *   every other non-translatable field always come from today's English.
 *   Under version 2 the hash covered the whole English file, so a KPI value,
 *   a `lastUpdated` or a source tier changing threw the whole translation
 *   away until the next run: on 2026-12-20, 236 of 2,430 recorded locale
 *   files (es kpis 25 of 139) were served in English for that reason alone,
 *   133 of them with their text unchanged.
 * - **Version 2** (bytes of the whole English file) is still honoured as it
 *   was: served unchanged while the English bytes match. A file written by an
 *   older run is upgraded the next time the pipeline writes it.
 * - The checks of #400 still apply on top, to what is served: a locale
 *   `meta.json` must carry a `lastUpdated` not older than the English one;
 *   `digests.json` (which may be translated as a newest-first prefix) must
 *   reach the English file's newest digest date; arrays keyed by `id` (kpis,
 *   event partitions) must carry exactly the English ids.
 *
 * No glob and no fs. `data.ts` reads the files and hashes the English bytes
 * for version-2 records.
 */
import { createHash } from 'node:crypto';
import { translatablePatterns } from './translation-fields';

/** Unwrap an `import.meta.glob` eager module (`{ default }`) to its JSON. */
export function unwrapModule(mod: unknown): unknown {
  if (mod && typeof mod === 'object' && 'default' in mod) {
    return (mod as { default: unknown }).default;
  }
  return mod;
}

function parseTime(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

function lastUpdatedOf(meta: unknown): unknown {
  return meta && typeof meta === 'object' ? (meta as { lastUpdated?: unknown }).lastUpdated : undefined;
}

/**
 * Is the locale meta a translation of the current English meta?
 * Unknown freshness is not freshness: a missing or unparseable stamp on either
 * side returns false.
 */
export function isTranslationCurrent(enMeta: unknown, localeMeta: unknown): boolean {
  const en = parseTime(lastUpdatedOf(enMeta));
  const loc = parseTime(lastUpdatedOf(localeMeta));
  if (en === null || loc === null) return false;
  return loc >= en;
}

/** Newest `date` among entries of an array of `{ date }`, or null. */
export function newestEntryDate(entries: unknown): number | null {
  if (!Array.isArray(entries)) return null;
  let newest: number | null = null;
  for (const e of entries) {
    const t = parseTime(e && typeof e === 'object' ? (e as { date?: unknown }).date : undefined);
    if (t !== null && (newest === null || t > newest)) newest = t;
  }
  return newest;
}

function idSet(entries: unknown[]): Set<string> | null {
  const ids = new Set<string>();
  for (const e of entries) {
    const id = e && typeof e === 'object' ? (e as { id?: unknown }).id : undefined;
    if (typeof id !== 'string') return null;
    ids.add(id);
  }
  return ids;
}

/**
 * The content checks of #400 for one file: digests reach the newest English
 * digest, `id`-keyed arrays carry exactly the English ids. Not enough on its
 * own (it cannot tell an old translation of the same ids from a current one);
 * `isLocaleFileServable` adds the hash match.
 */
export function isLocaleFileUsable(filename: string, enData: unknown, localeData: unknown): boolean {
  if (localeData === undefined || localeData === null) return false;
  // Nothing in English to be stale against.
  if (enData === undefined || enData === null) return true;

  if (filename === 'digests.json') {
    const en = newestEntryDate(enData);
    if (en === null) return true;
    const loc = newestEntryDate(localeData);
    return loc !== null && loc >= en;
  }

  if (Array.isArray(enData) && Array.isArray(localeData)) {
    const enIds = idSet(enData);
    const locIds = idSet(localeData);
    if (enIds && locIds) {
      if (enIds.size !== locIds.size) return false;
      for (const id of enIds) if (!locIds.has(id)) return false;
    }
  }
  return true;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** The `translation-hashes.json` version the pipeline writes now. */
export const HASHES_VERSION = 3;

// ── The translatable projection ────────────────────────────────────────────

/** `[].sideA.text`-style pattern of a child, as translation-run.ts builds it. */
function childPattern(parent: string, key: string | null): string {
  if (key === null) return `${parent}[]`;
  return parent ? `${parent}.${key}` : key;
}

/**
 * Every string at a translatable pattern, with its concrete path
 * (`[3].label`, `heroHeadline`), in document order. Empty strings count: an
 * English field going from "" to text is new text to translate.
 */
export function translatableStrings(data: unknown, patterns: string[]): Array<[string, string]> {
  const wanted = new Set(patterns);
  const out: Array<[string, string]> = [];
  const walk = (node: unknown, pattern: string, at: string): void => {
    if (wanted.has(pattern)) {
      if (typeof node === 'string') out.push([at, node]);
      return;
    }
    if (Array.isArray(node)) node.forEach((v, i) => walk(v, childPattern(pattern, null), `${at}[${i}]`));
    else if (isRecord(node)) for (const [k, v] of Object.entries(node)) walk(v, childPattern(pattern, k), at ? `${at}.${k}` : k);
  };
  walk(data, '', '');
  return out;
}

/**
 * sha256 of the translatable projection of English `enData` for file `rel`:
 * what a version-3 `translation-hashes.json` records. `digests.json` is
 * translated as a newest-first prefix, so its projection covers the first
 * `prefixLength` entries (the length of the locale file). Null when `rel`
 * has no translation spec.
 */
export function projectionHash(rel: string, enData: unknown, prefixLength?: number): string | null {
  const patterns = translatablePatterns(rel);
  if (!patterns) return null;
  const data = rel === 'digests.json' && Array.isArray(enData) && prefixLength !== undefined ? enData.slice(0, prefixLength) : enData;
  return createHash('sha256').update(JSON.stringify(translatableStrings(data, patterns))).digest('hex');
}

/**
 * The English file with its translatable strings taken from the locale file
 * at the same path, or null when the locale file lacks one (it is not a
 * translation of this English). Everything else — values, dates, ids, URLs,
 * key order — is the English. `digests.json` keeps the locale file's prefix
 * length. Never mutates either input (the glob's modules are shared).
 */
export function spliceTranslation(rel: string, enData: unknown, localeData: unknown): unknown | null {
  const patterns = translatablePatterns(rel);
  if (!patterns || enData === undefined || enData === null || localeData === undefined || localeData === null) return null;
  let source = enData;
  if (rel === 'digests.json') {
    if (!Array.isArray(enData) || !Array.isArray(localeData) || localeData.length > enData.length) return null;
    source = enData.slice(0, localeData.length);
  }
  const wanted = new Set(patterns);
  let ok = true;
  const build = (en: unknown, loc: unknown, pattern: string): unknown => {
    if (!ok) return null;
    if (wanted.has(pattern) && typeof en === 'string') {
      if (typeof loc !== 'string') {
        ok = false;
        return null;
      }
      return loc;
    }
    if (Array.isArray(en)) {
      const locArr = Array.isArray(loc) ? loc : [];
      return en.map((v, i) => build(v, locArr[i], childPattern(pattern, null)));
    }
    if (isRecord(en)) {
      const locObj = isRecord(loc) ? loc : {};
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(en)) out[k] = build(v, locObj[k], childPattern(pattern, k));
      return out;
    }
    return en;
  };
  const out = build(source, localeData, '');
  return ok ? out : null;
}

// ── What translation-hashes.json records ───────────────────────────────────

export interface RecordedHash {
  /** 3: sha256 of the translatable projection; 2: sha256 of the whole English file's bytes. */
  version: 2 | 3;
  hash: string;
}

/**
 * What `translation-hashes.json` records for `locale`'s translation of `rel`,
 * or null.
 *
 * Only a file that is itself version 2 or 3 counts. A version-1 file held one
 * `locale` that every run overwrote, so its hashes cannot say which locale
 * translated what (translation-run.ts migrates them for planning, where a
 * wrong guess only costs a retranslation; here it would serve one).
 *
 * @param rel path relative to `data/`, e.g. `kpis.json` or `events/2026-12-01.json`
 */
export function recordedTranslationHash(hashesFile: unknown, locale: string, rel: string): RecordedHash | null {
  if (!isRecord(hashesFile) || (hashesFile.version !== 2 && hashesFile.version !== 3)) return null;
  const locales = hashesFile.locales;
  if (!isRecord(locales) || !Object.prototype.hasOwnProperty.call(locales, locale)) return null;
  const entry = locales[locale];
  if (!isRecord(entry) || !isRecord(entry.hashes)) return null;
  if (!Object.prototype.hasOwnProperty.call(entry.hashes, rel)) return null;
  const hash = entry.hashes[rel];
  return typeof hash === 'string' && SHA256_HEX.test(hash) ? { version: hashesFile.version, hash } : null;
}

export interface LocaleFileCandidate {
  /** Path relative to `data/` (and `data-{locale}/`): `meta.json`, `events/2026-12-01.json`. */
  rel: string;
  /** `recordedTranslationHash(...)` for this locale and file. */
  recorded: RecordedHash | null;
  /** sha256 hex of the English file's bytes now (only a version-2 record needs it). */
  englishBytesHash: () => string | null;
  /** The English file, parsed. */
  enData: unknown;
  /** The locale file, parsed. */
  localeData: unknown;
}

/**
 * What replaces the English file on a locale page, or undefined for English.
 *
 * Version 3: the English file with the locale file's strings spliced in,
 * while the English text is the text that was translated. Version 2: the
 * locale file as it is, while the English bytes are the bytes that were
 * translated. Either way the checks of #400 (see the header) hold for what is
 * returned. No English file means nothing to have translated: a locale-only
 * file is never served.
 */
export function servedLocaleData(c: LocaleFileCandidate): unknown | undefined {
  if (c.localeData === undefined || c.localeData === null) return undefined;
  if (c.enData === undefined || c.enData === null) return undefined;
  if (!c.recorded) return undefined;
  let served: unknown;
  if (c.recorded.version === 2) {
    if (c.recorded.hash !== c.englishBytesHash()) return undefined;
    served = c.localeData;
  } else {
    const prefix = Array.isArray(c.localeData) ? c.localeData.length : undefined;
    if (c.recorded.hash !== projectionHash(c.rel, c.enData, prefix)) return undefined;
    const spliced = spliceTranslation(c.rel, c.enData, c.localeData);
    if (spliced === null) return undefined;
    served = spliced;
  }
  if (c.rel === 'meta.json' && !isTranslationCurrent(c.enData, served)) return undefined;
  return isLocaleFileUsable(c.rel, c.enData, served) ? served : undefined;
}

/** `servedLocaleData(c) !== undefined`. */
export function isLocaleFileServable(c: LocaleFileCandidate): boolean {
  return servedLocaleData(c) !== undefined;
}
