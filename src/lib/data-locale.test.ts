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
import { ownNumbers } from './own-numbers';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadTrackerData, type TrackerData } from './data';
import { loadAllTrackers } from './tracker-registry';
import { newestEntryDate, recordedTranslationHash, servedLocaleData } from './locale-data';
import { sha256 } from '../../scripts/lib/translation-run';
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

// Top-level data files and the TrackerData field each one becomes.
const FIELDS: Record<string, keyof TrackerData> = {
  'kpis.json': 'kpis',
  'meta.json': 'meta',
  'digests.json': 'digests',
  'map-points.json': 'mapPoints',
  'map-lines.json': 'mapLines',
  'strike-targets.json': 'strikeTargets',
  'retaliation.json': 'retaliationData',
  'assets.json': 'assetsData',
  'casualties.json': 'casualties',
  'econ.json': 'econ',
  'claims.json': 'claims',
  'political.json': 'political',
};

const readJson = (p: string): unknown => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : undefined);

/** The points of an English map: each label and note as it is in the file or as the memory says it, nothing else changed (plan 6.3). */
function pointsFromMemory(en: TrackerData['mapPoints'], loc: TrackerData['mapPoints'], memory: Record<string, { t: string }>, locale: string): boolean {
  const said = (a: string | undefined, b: string | undefined) => a === b || (!!a && ownNumbers(memory[sha256(a)]?.t ?? '', locale) === b);
  return en.length === loc.length && en.every((p, i) =>
    said(p.label, loc[i].label) && said(p.sub, loc[i].sub) && JSON.stringify({ ...p, label: '', sub: '' }) === JSON.stringify({ ...loc[i], label: '', sub: '' }));
}

describe('loadTrackerData per-file locale rule (real data)', () => {
  // Day-counter KPIs and derived meta are stamped with the build clock.
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T12:00:00Z'));
  });
  afterAll(() => vi.useRealTimers());

  it('serves a translated file exactly when its recorded hash matches today\'s English text, keeping the English ids', () => {
    const root = process.cwd();
    const problems: string[] = [];
    let servedFiles = 0;
    let servedPartitions = 0;
    // Beside a file that is not current, an event is served translated when
    // the memory holds each of its strings as they are in English now.
    const memories = Object.fromEntries(LOCALES.map((l) => [l, (readJson(join(root, 'i18n/memory', `${l}.json`)) as { entries: Record<string, { t: string }> } | undefined)?.entries ?? {}]));
    for (const t of loadAllTrackers().filter(c => c.status !== 'draft' && !c.aggregate)) {
      const dir = join(root, 'trackers', t.slug);
      let en: TrackerData;
      try {
        en = loadTrackerData(t.slug, t.eraLabel);
      } catch {
        continue;
      }
      const hashes = readJson(join(dir, 'translation-hashes.json'));
      // Computed independently of data.ts, from the files and the hash
      // translation-run.ts records: what should replace the English file.
      const servedFor = (locale: Locale, rel: string): unknown => {
        const enPath = join(dir, 'data', rel);
        const locPath = join(dir, `data-${locale}`, rel);
        if (!existsSync(enPath) || !existsSync(locPath)) return undefined;
        return servedLocaleData({
          rel,
          recorded: recordedTranslationHash(hashes, locale, rel),
          englishBytesHash: () => sha256(readFileSync(enPath)),
          enData: readJson(enPath),
          localeData: readJson(locPath),
        });
      };
      const expected = (locale: Locale, rel: string): boolean => servedFor(locale, rel) !== undefined;
      for (const locale of LOCALES) {
        const loc = loadTrackerData(t.slug, t.eraLabel, locale);
        for (const [rel, field] of Object.entries(FIELDS)) {
          const same = JSON.stringify(loc[field]) === JSON.stringify(en[field]);
          if (expected(locale, rel)) {
            servedFiles++;
            const identical = JSON.stringify(servedFor(locale, rel)) === JSON.stringify(readJson(join(dir, 'data', rel)));
            if (same && !identical) problems.push(`${t.slug} ${locale} ${rel}: current translation not served`);
          } else if (rel === 'meta.json') {
            // The opening's own texts come from the memory (data-english-fallback.test.ts); the rest is today's English.
            const rest = ({ heroHeadline, heroSubtitle, footerNote, ...m }: typeof en.meta) => JSON.stringify(m);
            if (rest(loc.meta) !== rest(en.meta)) problems.push(`${t.slug} ${locale} ${rel}: served without a matching hash`);
          } else if (!same && !(rel === 'map-points.json' && pointsFromMemory(en.mapPoints, loc.mapPoints, memories[locale], locale))) {
            problems.push(`${t.slug} ${locale} ${rel}: served without a matching hash`);
          }
        }
        const ids = (d: TrackerData) => d.kpis.map(k => k.id).sort().join(',');
        if (ids(loc) !== ids(en)) problems.push(`${t.slug} ${locale}: KPI ids differ from the English`);

        const enEvents = en.timeline.flatMap(e => e.events);
        const locEvents = loc.timeline.flatMap(e => e.events);
        if (enEvents.map(e => e.id).join(',') !== locEvents.map(e => e.id).join(',')) {
          problems.push(`${t.slug} ${locale}: event ids differ from the English`);
          continue;
        }
        const translatable = new Set<string>();
        const evDir = join(dir, `data-${locale}`, 'events');
        if (existsSync(evDir)) {
          for (const f of readdirSync(evDir)) {
            if (!expected(locale, `events/${f}`)) continue;
            servedPartitions++;
            for (const ev of servedFor(locale, `events/${f}`) as { id: string }[]) translatable.add(ev.id);
          }
        }
        const timelineServed = expected(locale, 'timeline.json');
        const memory = memories[locale];
        const fromMemory = (en: { title: string; detail: string; whyItMatters?: string }, loc: typeof en) =>
          ([[en.title, loc.title], [en.detail, loc.detail], [en.whyItMatters, loc.whyItMatters]] as const).every(([a, b]) => a === b || (a && ownNumbers(memory[sha256(a)]?.t ?? '', locale) === b));
        enEvents.forEach((ev, i) => {
          if (JSON.stringify(ev) !== JSON.stringify(locEvents[i]) && !translatable.has(ev.id) && !timelineServed && !fromMemory(ev, locEvents[i])) {
            problems.push(`${t.slug} ${locale}: event ${ev.id} served translated without a matching hash`);
          }
        });
      }
    }
    expect(problems).toEqual([]);
    console.log(`translated files served: ${servedFiles}, translated partitions: ${servedPartitions}`);
  }, 300_000);
});
