/**
 * Against the real tracker data: the localized dashboards fetch the English
 * /api/data/{slug}.json whenever `servesLocaleData` says the locale has
 * nothing of its own to serve (review 2026-12, F-01). That is only right if
 * the localized payload really is the English one in those cases, or the
 * page would show English data where loadTrackerData would have shown a
 * translation.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { loadTrackerData, servesLocaleData } from './data';
import { loadAllTrackers } from './tracker-registry';
import { buildTrackerDataPayload } from './tracker-data-payload';
import type { Locale } from '../i18n/translations';

const LOCALES: Locale[] = ['es', 'fr', 'pt'];

describe('servesLocaleData (real data)', () => {
  // Day-counter KPIs are stamped with the build clock; freeze it so two
  // loads of the same data compare equal. Frozen at the moment of the run, not
  // at a written day: a topic with a date after the clock does not load, so
  // with a fixed 2026-12-08 this test checked fewer topics every day and fell
  // under its own floor on 2026-12-25.
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date());
  });
  afterAll(() => vi.useRealTimers());

  it('is false only where the localized payload equals the English one', () => {
    const mismatches: string[] = [];
    let localized = 0;
    let english = 0;
    for (const t of loadAllTrackers().filter(c => c.status !== 'draft')) {
      let en: string;
      try {
        en = JSON.stringify(buildTrackerDataPayload(loadTrackerData(t.slug, t.eraLabel)));
      } catch {
        continue; // tracker without data yet
      }
      for (const locale of LOCALES) {
        if (servesLocaleData(t.slug, locale)) {
          localized++;
          continue;
        }
        english++;
        const loc = JSON.stringify(buildTrackerDataPayload(loadTrackerData(t.slug, t.eraLabel, locale)));
        if (loc !== en) mismatches.push(`${t.slug} ${locale}`);
      }
    }
    // A floor on what was checked, not on what still falls back: since #591
    // and #596 serve current translations per file, English fallbacks shrink
    // (33 on 2026-12-15) and that is the goal. Every tracker × locale pair is
    // either served localized or compared against English.
    expect(localized + english).toBeGreaterThan(300);
    expect(mismatches).toEqual([]);
    console.log(`localized payloads: ${localized}, English fallbacks: ${english}`);
  }, 120_000);

  it('is never true for English', () => {
    expect(servesLocaleData('iran-conflict', 'en')).toBe(false);
  });
});
