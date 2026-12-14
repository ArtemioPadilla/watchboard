/**
 * When a translated data file may stand in for the English one.
 *
 * `trackers/{slug}/data-{locale}/` holds translations of English files under
 * `data/` (meta, kpis, digests, and in time timeline, events/*.json, …). For
 * months the loader preferred them unconditionally, so when
 * `translate-data.yml` stopped publishing the Spanish and Portuguese sites
 * froze in April 2026 while the English kept moving: `/es/iran-conflict/` led
 * with an April headline and "Updated 238 days ago"
 * (docs/reviews/2026-12/audits/accesibilidad-traducciones.md, T1).
 *
 * The rule: a translation is served only while it is a translation of the
 * English that is live now. Anything else falls back to English — today's news
 * in the wrong language beats last season's news in the right one.
 *
 * The decision is made **per file**. #400 made it per tracker, keyed on
 * `meta.lastUpdated`, and since the nightly and the hourly scan move the
 * English meta every day while translations run weekly, a locale was stale
 * within hours of its run: on 2026-12-14 es and pt served English for 136 of
 * 136 trackers. Now:
 *
 * - `translation-hashes.json` (version 2, written by
 *   `scripts/lib/translation-run.ts` only after the translation validated)
 *   records, per locale, the sha256 of each English source file's bytes at the
 *   time its translation was accepted. A locale file is served while that
 *   recorded hash equals the sha256 of the English file as it is now: it is a
 *   translation of exactly today's content. A missing hash, a hash file of
 *   another version, or an English file that changed since → English, for that
 *   file only. A past day's event partition rarely changes, so it stays
 *   translated while today's partition, kpis and meta wait for the next run.
 * - The checks of #400 still apply on top of the hash, as belt and braces:
 *   a locale `meta.json` must carry a `lastUpdated` not older than the English
 *   one; `digests.json` (which may be translated partially) must reach the
 *   English file's newest digest date; arrays keyed by `id` (kpis, event
 *   partitions) must carry exactly the English ids.
 *
 * Pure: no glob, no fs, no crypto. `data.ts` reads the files and hashes them.
 */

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

/**
 * The sha256 of the English source that `locale`'s translation of `rel` was
 * made from, as `translation-hashes.json` records it, or null.
 *
 * Only a file that is itself version 2 counts. A version-1 file held one
 * `locale` that every run overwrote, so its hashes cannot say which locale
 * translated what (translation-run.ts migrates them for planning, where
 * a wrong guess only costs a retranslation; here it would serve one).
 *
 * @param rel path relative to `data/`, e.g. `kpis.json` or `events/2026-12-01.json`
 */
export function recordedSourceHash(hashesFile: unknown, locale: string, rel: string): string | null {
  if (!isRecord(hashesFile) || hashesFile.version !== 2) return null;
  const locales = hashesFile.locales;
  if (!isRecord(locales) || !Object.prototype.hasOwnProperty.call(locales, locale)) return null;
  const entry = locales[locale];
  if (!isRecord(entry) || !isRecord(entry.hashes)) return null;
  if (!Object.prototype.hasOwnProperty.call(entry.hashes, rel)) return null;
  const hash = entry.hashes[rel];
  return typeof hash === 'string' && SHA256_HEX.test(hash) ? hash : null;
}

export interface LocaleFileCandidate {
  /** Path relative to `data/` (and `data-{locale}/`): `meta.json`, `events/2026-12-01.json`. */
  rel: string;
  /** `recordedSourceHash(...)` for this locale and file. */
  recordedHash: string | null;
  /** sha256 hex of the English file's bytes now; null when there is no English file. */
  englishHash: string | null;
  /** The English file, parsed. */
  enData: unknown;
  /** The locale file, parsed. */
  localeData: unknown;
}

/**
 * May this locale file replace the English one? Only when it translates the
 * English bytes that are live now (hash match) and still passes the checks of
 * #400 (see the header). No English file means nothing to have translated:
 * a locale-only file is never served.
 */
export function isLocaleFileServable(c: LocaleFileCandidate): boolean {
  if (c.localeData === undefined || c.localeData === null) return false;
  if (c.enData === undefined || c.enData === null) return false;
  if (!c.recordedHash || !c.englishHash || c.recordedHash !== c.englishHash) return false;
  if (c.rel === 'meta.json' && !isTranslationCurrent(c.enData, c.localeData)) return false;
  return isLocaleFileUsable(c.rel, c.enData, c.localeData);
}
