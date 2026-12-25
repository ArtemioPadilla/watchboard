/**
 * Against the real tracker data: `englishFallback` (fallback-lang.ts) lists
 * exactly what a localized load served from the English files, so the page
 * marks that text `lang="en"` and nothing it translated.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { loadTrackerData } from './data';
import { loadAllTrackers } from './tracker-registry';
import { flattenTimelineEvents } from './timeline-utils';
import type { Locale } from '../i18n/translations';

const LOCALES: Locale[] = ['es', 'fr', 'pt'];

describe('englishFallback (real data)', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // The moment of the run: with a written day, topics updated later do not load and go unchecked.
    vi.setSystemTime(new Date());
  });
  afterAll(() => vi.useRealTimers());

  it('lists English events, meta and KPIs exactly; translated ones are not listed', () => {
    const problems: string[] = [];
    let listed = 0;
    let translatedDiffering = 0;
    let unlisted = 0;
    let translatedMeta = 0;
    let sectionsListed = 0;
    for (const t of loadAllTrackers().filter((c) => c.status !== 'draft' && !c.aggregate)) {
      let en;
      try {
        en = loadTrackerData(t.slug, t.eraLabel);
      } catch {
        continue;
      }
      if (en.englishFallback) problems.push(`${t.slug} en: has a fallback list`);
      const enEvents = new Map(flattenTimelineEvents(en.timeline).map((e) => [e.id, JSON.stringify(e)]));
      for (const locale of LOCALES) {
        const loc = loadTrackerData(t.slug, t.eraLabel, locale);
        const fb = loc.englishFallback;
        if (!fb) {
          problems.push(`${t.slug} ${locale}: no fallback list`);
          continue;
        }
        const ids = new Set(fb.eventIds);
        for (const ev of flattenTimelineEvents(loc.timeline)) {
          const same = JSON.stringify(ev) === enEvents.get(ev.id);
          if (ids.has(ev.id)) {
            listed++;
            if (!same) problems.push(`${t.slug} ${locale}: ${ev.id} listed English but differs from the English`);
          } else {
            unlisted++;
            if (!same) translatedDiffering++;
          }
        }
        if (fb.meta && !fb.ownText && JSON.stringify(loc.meta) !== JSON.stringify(en.meta)) problems.push(`${t.slug} ${locale}: meta listed English but differs`);
        // The opening's texts are translated one by one: each says so, and only when it is.
        for (const [part, field] of [['headline', 'heroHeadline'], ['summary', 'heroSubtitle'], ['note', 'footerNote']] as const) {
          if (fb.meta && !fb.ownText?.[part] && loc.meta[field] !== en.meta[field]) problems.push(`${t.slug} ${locale}: ${field} differs and is not said to`);
        }
        if (!fb.meta && loc.meta.heroHeadline !== en.meta.heroHeadline) translatedMeta++;
        if (fb.kpis && JSON.stringify(loc.kpis) !== JSON.stringify(en.kpis)) problems.push(`${t.slug} ${locale}: kpis listed English but differ`);
        // Whole-file sections (audit round 2, #3): a section listed English is the English data.
        const fields = { casualties: 'casualties', econ: 'econ', claims: 'claims', political: 'political', strikeTargets: 'strikeTargets', retaliation: 'retaliationData', assets: 'assetsData' } as const;
        for (const [section, field] of Object.entries(fields) as [keyof typeof fields, (typeof fields)[keyof typeof fields]][]) {
          if (fb.sections?.[section]) {
            sectionsListed++;
            if (JSON.stringify(loc[field]) !== JSON.stringify(en[field])) problems.push(`${t.slug} ${locale}: ${section} listed English but differs`);
          }
        }
      }
    }
    console.log(`listed English: ${listed}; unlisted: ${unlisted}; translated events: ${translatedDiffering}; translated headlines: ${translatedMeta}`);
    expect(problems).toEqual([]);
    expect(listed).toBeGreaterThan(0);
    expect(sectionsListed).toBeGreaterThan(0);
  }, 300_000);
});
