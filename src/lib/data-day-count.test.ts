/**
 * Against the real tracker data: every surface that reads tracker data through
 * `loadTrackerData` — dashboards in all four locales, homepage cards, embed,
 * the maps' /api/data, OG images, RSS — gets the day count computed
 * from `startDate`, not the value frozen in meta.json.
 *
 * Before the derivation moved into the loader only the English dashboard and
 * globe computed it; on 2026-12-08 the homepage card for iran-conflict said
 * day 255 while its dashboard said 284.
 */
import { describe, it, expect } from 'vitest';
import { loadTrackerData } from './data';
import { loadAllTrackers } from './tracker-registry';
import { computeDayCount, computeDaysSince, computeYearsSince } from './day-count';
import type { Locale } from '../i18n/translations';

const LOCALES: (Locale | undefined)[] = [undefined, 'es', 'fr', 'pt'];

describe('loadTrackerData day counts (real data)', () => {
  it('derives meta.dayCount and day-counter KPIs from startDate in every locale', () => {
    const now = new Date();
    const problems: string[] = [];
    let checkedMeta = 0;
    let checkedKpis = 0;
    for (const t of loadAllTrackers().filter(c => c.status !== 'draft')) {
      const expectedDay = computeDayCount(t.startDate, now, t.endDate);
      if (expectedDay === null) continue;
      for (const locale of LOCALES) {
        let data;
        try {
          data = loadTrackerData(t.slug, t.eraLabel, locale);
        } catch {
          continue; // tracker without data yet
        }
        checkedMeta++;
        if (data.meta.dayCount !== expectedDay) {
          problems.push(`${t.slug} ${locale ?? 'en'}: meta.dayCount ${data.meta.dayCount} ≠ ${expectedDay}`);
        }
        if (t.aggregate) continue; // aggregate KPIs may come from children, with their own start dates
        for (const kpi of data.kpis) {
          if (!kpi.dayCounter) continue;
          checkedKpis++;
          const from = kpi.dayCounter.from === 'startDate' ? t.startDate : kpi.dayCounter.from;
          const n = kpi.dayCounter.mode === 'yearsSince'
            ? computeYearsSince(from, now)
            : kpi.dayCounter.mode === 'daysSince'
            ? computeDaysSince(from, now)
            : computeDayCount(from, now, kpi.dayCounter.from === 'startDate' ? t.endDate : undefined);
          if (n !== null && kpi.value !== n.toLocaleString('en-US')) {
            problems.push(`${t.slug} ${locale ?? 'en'}: KPI "${kpi.label}" ${kpi.value} ≠ ${n}`);
          }
        }
      }
    }
    expect(checkedMeta).toBeGreaterThan(300);
    expect(checkedKpis).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  }, 180_000);
});
