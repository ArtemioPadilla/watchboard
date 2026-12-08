/**
 * Against the real tracker data: whatever state the translations are in, a
 * localized page never serves data older than the English page does.
 *
 * On 2026-12-08 every data-es/ and data-pt/ meta was ~234 days behind the
 * English and the loader served them anyway, so this failed for 114 tracker ×
 * locale pairs. The homepage's Spanish headline (`index.astro` →
 * `loadTrackerData(slug, era, 'es').meta.heroHeadline`) goes through the same
 * path, so it is covered too.
 */
import { describe, it, expect } from 'vitest';
import { loadTrackerData } from './data';
import { loadAllTrackers } from './tracker-registry';
import { newestEntryDate } from './locale-data';
import type { Locale } from '../i18n/translations';

const LOCALES: Locale[] = ['es', 'fr', 'pt'];

describe('loadTrackerData locale fallback (real data)', () => {
  it('never serves a localized meta or digest older than the English', () => {
    const problems: string[] = [];
    let checked = 0;
    for (const t of loadAllTrackers().filter(c => c.status !== 'draft')) {
      let en;
      try {
        en = loadTrackerData(t.slug, t.eraLabel);
      } catch {
        continue; // tracker without data yet
      }
      const enUpdated = Date.parse(en.meta.lastUpdated);
      const enDigest = newestEntryDate(en.digests);
      for (const locale of LOCALES) {
        const loc = loadTrackerData(t.slug, t.eraLabel, locale);
        checked++;
        if (Date.parse(loc.meta.lastUpdated) < enUpdated) {
          problems.push(`${t.slug} ${locale}: meta ${loc.meta.lastUpdated} < en ${en.meta.lastUpdated}`);
        }
        const locDigest = newestEntryDate(loc.digests);
        if (enDigest !== null && (locDigest === null || locDigest < enDigest)) {
          problems.push(`${t.slug} ${locale}: digests stop before the English`);
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
    expect(problems).toEqual([]);
  }, 120_000);
});
