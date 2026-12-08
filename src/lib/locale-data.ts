/**
 * When a translated data file may stand in for the English one.
 *
 * `trackers/{slug}/data-{locale}/` holds translations of a few English files
 * (meta, kpis, digests). For months the loader preferred them unconditionally,
 * so when `translate-data.yml` stopped publishing the Spanish and Portuguese
 * sites froze in April 2026 while the English kept moving: `/es/iran-conflict/`
 * led with an April headline and "Updated 238 days ago", and the homepage gave
 * Spanish-speaking browsers that same April headline in place of today's
 * (docs/reviews/2026-12/audits/accesibilidad-traducciones.md, T1).
 *
 * The rule: a translation is served only while it is a translation of the
 * English that is live now. Anything else falls back to English — today's news
 * in the wrong language beats last season's news in the right one.
 *
 * - The version stamp is `meta.lastUpdated`. The translator copies it from the
 *   English it translated, so a locale meta whose `lastUpdated` is not older
 *   than the English one was translated from the current English. If the
 *   locale meta is older (or either stamp is missing or unparseable), nothing
 *   from that locale directory is used for that tracker.
 * - `digests.json` is not refreshed together with meta (on 2026-12-08 every
 *   locale's digests stopped in April, including fr whose meta is current), so
 *   it must also reach the English file's newest digest date.
 * - Arrays keyed by `id` (kpis) must carry the same ids as the English, so a
 *   translation of an older KPI set never hides a KPI the English has.
 *
 * Pure: no glob, no fs. `data.ts` feeds it the module maps.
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
 * Given that the tracker's locale meta is current, may this particular locale
 * file replace the English one?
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
