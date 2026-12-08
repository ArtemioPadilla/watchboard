import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

// Keep the module's tracker-history state out of the repo (see the same
// guard in video/src/data/fetch-breaking.test.ts): it resolves the path at
// import time, so this has to run before the import below.
vi.hoisted(() => {
  const tmp = (process.env.TMPDIR ?? '/tmp').replace(/\/$/, '');
  process.env.WATCHBOARD_VIDEO_STATE_DIR = `${tmp}/wb-video-dedup-${process.pid}-${Date.now()}`;
});

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  HEADLINE_DEDUP_DAYS,
  MAX_AGE_HOURS,
  MIN_ITEMS,
  collectShownHeadlines,
  datedHeadlineAgeDays,
  exclusionReason,
  fetchBreakingData,
  isSetbackHeadline,
  loadShownRecords,
  noveltyBonus,
  normalizeHeadline,
  type ShownRecord,
} from '../video/src/data/fetch-breaking';

/**
 * Review 2026-12, V-01 (absorbs C-07). Over 2026-11-08 → 12-07 the breaking
 * brief repeated 44 % of its headlines on a period of exactly four days — the
 * dedup window was 3 — and the progress brief 80 %, including "Nov 14:
 * Starship…" on 7 December and a vaccine that "Fails Phase 3" under "✅".
 */
const NOW = new Date('2026-12-07T06:00:00Z');
const TODAY = '2026-12-07';
const daysBefore = (n: number): string => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};
const hoursBefore = (h: number): string => new Date(NOW.getTime() - h * 3_600_000).toISOString();

const SUDAN = 'Britain Sanctions Sudanese Commanders Over El Fasher Atrocities';

describe('a headline already shown stays out for 14 days, in either brief', () => {
  for (const ago of [1, 3, 4, 7, 13, 14]) {
    it(`excludes the same headline shown ${ago} days ago`, () => {
      const shown = collectShownHeadlines([{ date: daysBefore(ago), headlines: { 'sudan-conflict': SUDAN } }], TODAY);
      expect(exclusionReason({ headline: SUDAN, lastUpdated: hoursBefore(10) }, 'conflict', shown, NOW)).toMatch(/already shown/);
    });
  }

  it('lets it back after the window', () => {
    expect(HEADLINE_DEDUP_DAYS).toBeGreaterThanOrEqual(14);
    const shown = collectShownHeadlines([{ date: daysBefore(HEADLINE_DEDUP_DAYS + 1), headlines: { 'sudan-conflict': SUDAN } }], TODAY);
    expect(exclusionReason({ headline: SUDAN, lastUpdated: hoursBefore(10) }, 'conflict', shown, NOW)).toBeNull();
  });

  it('does not count today, so a re-run picks what the first attempt picked', () => {
    const shown = collectShownHeadlines([{ date: TODAY, headlines: { 'sudan-conflict': SUDAN } }], TODAY);
    expect(shown.all.size).toBe(0);
  });

  it('matches across trackers, briefs, case, quotes and punctuation', () => {
    const shown = collectShownHeadlines([{ date: daysBefore(5), headlines: { other: 'Israel Ends Central Gaza Ground Operation.' } }], TODAY);
    expect(exclusionReason({ headline: 'israel ends central  gaza ground operation', lastUpdated: hoursBefore(5) }, 'conflict', shown, NOW)).not.toBeNull();
    expect(normalizeHeadline('Iran’s “deal”')).toBe(normalizeHeadline("Iran's deal"));
  });

  it('a new headline for the same tracker is not a repeat', () => {
    const shown = collectShownHeadlines([{ date: daysBefore(2), headlines: { 'sudan-conflict': SUDAN } }], TODAY);
    expect(exclusionReason({ headline: 'RSF Shells Displacement Camps Near Tawila', lastUpdated: hoursBefore(5) }, 'conflict', shown, NOW)).toBeNull();
  });
});

describe('novelty is the headline changing, not lastUpdated moving', () => {
  const history = { version: 1, entries: { 'sudan-conflict': [daysBefore(4)] } };

  it('a fresh lastUpdated with the same headline earns no +20', () => {
    // The old signature compared meta.lastUpdated with the last appearance;
    // the nightly bumps lastUpdated every night, so this returned +20.
    expect(noveltyBonus(SUDAN, 'sudan-conflict', history, SUDAN)).toBe(-20);
  });

  it('a different headline does', () => {
    expect(noveltyBonus('RSF Shells Displacement Camps Near Tawila', 'sudan-conflict', history, SUDAN)).toBe(20);
  });

  it('remembers the most recent headline per tracker, from the window', () => {
    const shown = collectShownHeadlines(
      [
        { date: daysBefore(9), headlines: { 'sudan-conflict': 'Older' } },
        { date: daysBefore(4), headlines: { 'sudan-conflict': SUDAN } },
      ],
      TODAY,
    );
    expect(shown.lastBySlug.get('sudan-conflict')).toEqual({ daysAgo: 4, headline: SUDAN });
  });
});

describe('stale items stay out (C-07)', () => {
  const empty = collectShownHeadlines([], TODAY);

  it('the breaking brief rejects a tracker not updated in 72 h', () => {
    expect(MAX_AGE_HOURS.conflict).toBe(72);
    expect(exclusionReason({ headline: 'Fresh enough', lastUpdated: hoursBefore(71) }, 'conflict', empty, NOW)).toBeNull();
    expect(exclusionReason({ headline: 'Too old', lastUpdated: hoursBefore(73) }, 'conflict', empty, NOW)).toMatch(/72 h/);
  });

  it('the progress brief rejects anything older than 14 days (it used to score up to 90)', () => {
    expect(exclusionReason({ headline: 'Solar record', lastUpdated: hoursBefore(13 * 24) }, 'positive', empty, NOW)).toBeNull();
    expect(exclusionReason({ headline: 'Solar record', lastUpdated: hoursBefore(15 * 24) }, 'positive', empty, NOW)).not.toBeNull();
  });

  it('a missing or unparseable lastUpdated is not fresh', () => {
    expect(exclusionReason({ headline: 'x', lastUpdated: '' }, 'conflict', empty, NOW)).not.toBeNull();
  });

  it('rejects "Nov 14: Starship…" on 7 December, in both briefs', () => {
    const h = 'Nov 14: Starship Flight 12 Reaches Orbit';
    expect(datedHeadlineAgeDays(h, NOW)).toBe(23);
    // spacex-history's lastUpdated was recent enough; the headline was not.
    expect(exclusionReason({ headline: h, lastUpdated: hoursBefore(48) }, 'positive', empty, NOW)).toMatch(/dated 23 days ago/);
    expect(exclusionReason({ headline: h, lastUpdated: hoursBefore(48) }, 'conflict', empty, NOW)).toMatch(/dated/);
  });

  it('reads dated prefixes the way the trackers write them, and nothing else', () => {
    expect(datedHeadlineAgeDays('Oct 9: Analysis Examines Why SpaceX Chose Boca Chica', NOW)).toBe(59);
    expect(datedHeadlineAgeDays('Dec 6: Launch scrubbed', NOW)).toBe(1);
    expect(datedHeadlineAgeDays('December 5, 2025 — Old item', NOW)).toBe(367);
    // A prefix without a year never lands in the future: Dec 20 is last year's.
    expect(datedHeadlineAgeDays('Dec 20: Last year', NOW)).toBe(352);
    expect(datedHeadlineAgeDays('May Day Rallies Draw Thousands', NOW)).toBeNull();
    expect(datedHeadlineAgeDays('March 2026: a retrospective', NOW)).toBeNull();
    expect(datedHeadlineAgeDays('Russia Hammers Kyiv in Daylight Strikes', NOW)).toBeNull();
  });

  it('keeps a dated headline that is still news', () => {
    expect(exclusionReason({ headline: 'Dec 6: Launch window opens', lastUpdated: hoursBefore(20) }, 'positive', empty, NOW)).toBeNull();
  });
});

describe('the progress brief carries progress', () => {
  const empty = collectShownHeadlines([], TODAY);

  it('rejects "…Fails Phase 3…" from the progress brief but not from the breaking one', () => {
    const h = 'BioNTech mRNA Cancer Vaccine Fails Phase 3 Trial';
    expect(isSetbackHeadline(h)).toBe(true);
    expect(exclusionReason({ headline: h, lastUpdated: hoursBefore(10) }, 'positive', empty, NOW)).toMatch(/setback/);
    expect(exclusionReason({ headline: h, lastUpdated: hoursBefore(10) }, 'conflict', empty, NOW)).toBeNull();
  });

  it('knows a setback from an advance', () => {
    for (const h of ['Fusion Startup Delays First Plasma to 2028', 'Starship Explodes During Static Fire', 'Trial Halted After Two Deaths']) {
      expect(isSetbackHeadline(h), h).toBe(true);
    }
    for (const h of ['Solar Overtakes Coal in EU Power Mix', 'CRISPR Therapy Approved for Sickle Cell', 'Malaria Vaccine Cuts Child Deaths by Half', 'Tesla Unveils New Roadster at Official Event After Nine Years of Delays', 'Launch Succeeds Despite Delays']) {
      expect(isSetbackHeadline(h), h).toBe(false);
    }
  });
});

describe('records: post records of both briefs plus daily-log.json', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'wb-shown-'));
    writeFileSync(join(dir, `video-post-${daysBefore(4)}.json`), JSON.stringify({ trackerHeadlines: { a: 'Breaking four days ago' } }));
    writeFileSync(join(dir, `video-post-progress-${daysBefore(7)}.json`), JSON.stringify({ trackerHeadlines: { b: 'Progress a week ago' } }));
    writeFileSync(join(dir, `video-post-${daysBefore(2)}.json`), JSON.stringify({ trackerSlugs: ['legacy'] }));
    writeFileSync(join(dir, `video-post-${daysBefore(1)}.json`), '{ not json');
    writeFileSync(join(dir, 'queue-2026-12-06.json'), JSON.stringify({ trackerHeadlines: { q: 'not a video record' } }));
    writeFileSync(join(dir, 'daily-log.json'), JSON.stringify([{ date: daysBefore(13), items: [{ slug: 'c', headline: 'Only in the daily log' }] }]));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('reads every source and skips what it cannot read', () => {
    const shown = collectShownHeadlines(loadShownRecords(dir, join(dir, 'daily-log.json')), TODAY);
    expect([...shown.all].sort()).toEqual(
      ['breaking four days ago', 'only in the daily log', 'progress a week ago'],
    );
    // A legacy record says who appeared, not what they said.
    expect(shown.lastBySlug.get('legacy')).toEqual({ daysAgo: 2, headline: '' });
    expect(shown.lastBySlug.has('q')).toBe(false);
  });

  it('a missing directory is no history, not an error', () => {
    expect(loadShownRecords(join(dir, 'nope'), join(dir, 'nope.json'))).toEqual([]);
  });
});

/**
 * Replays a month against a fixed pool whose headlines never change — the
 * worst case, and roughly what happened: sudan-conflict kept one headline for
 * a month. With the old 3-day window the same headlines came back every 4th
 * day; now none may come back inside 14 days.
 */
describe('a month of briefs', () => {
  it('never shows a headline twice inside 14 days', () => {
    const pool = Array.from({ length: 12 }, (_, i) => ({ slug: `t${i}`, headline: `Unchanging headline ${i}` }));
    const records: ShownRecord[] = [];
    const firstShown = new Map<string, string[]>();
    for (let day = 31; day >= 1; day--) {
      const date = daysBefore(day);
      const now = new Date(`${date}T06:00:00Z`);
      const shown = collectShownHeadlines(records, date);
      const picks = pool
        .filter((c) => exclusionReason({ headline: c.headline, lastUpdated: new Date(now.getTime() - 3_600_000).toISOString() }, 'conflict', shown, now) === null)
        .slice(0, 3);
      records.push({ date, headlines: Object.fromEntries(picks.map((p) => [p.slug, p.headline])) });
      for (const p of picks) firstShown.set(p.headline, [...(firstShown.get(p.headline) ?? []), date]);
    }
    for (const [headline, dates] of firstShown) {
      for (let i = 1; i < dates.length; i++) {
        const gap = (Date.parse(dates[i]) - Date.parse(dates[i - 1])) / 86_400_000;
        expect(gap, `${headline} repeated after ${gap} days`).toBeGreaterThan(14);
      }
    }
    // 12 headlines, 3 a day, 14-day window: four days of briefs, then nothing
    // new — the brief goes quiet instead of repeating.
    expect(records.filter((r) => Object.keys(r.headlines).length === 0).length).toBeGreaterThan(0);
  });
});

/**
 * The whole selection against a fixture repo: exclusion happens before the
 * pick, and too little left means a skipped day — never SAMPLE_DATA.
 */
describe('fetchBreakingData', () => {
  let root: string;
  const now = new Date();
  const iso = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();
  const day = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString().slice(0, 10);

  function tracker(slug: string, opts: { tone?: string; headline: string; lastUpdated: string; breaking?: boolean }) {
    const d = join(root, 'trackers', slug, 'data');
    mkdirSync(d, { recursive: true });
    writeFileSync(join(root, 'trackers', slug, 'tracker.json'), JSON.stringify({
      slug, name: slug, icon: '•', status: 'active', tone: opts.tone ?? 'neutral', domain: slug.startsWith('p') ? 'science' : 'conflict',
    }));
    writeFileSync(join(d, 'meta.json'), JSON.stringify({ heroHeadline: opts.headline, lastUpdated: opts.lastUpdated, breaking: opts.breaking ?? false }));
  }

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'wb-fetch-'));
    mkdirSync(join(root, 'social'));
    tracker('war-a', { headline: 'Same as yesterday', lastUpdated: iso(5), breaking: true });
    tracker('war-b', { headline: 'Genuinely new today', lastUpdated: iso(6) });
    tracker('war-c', { headline: 'Stale but unseen', lastUpdated: iso(100) });
    tracker('war-d', { headline: 'Also new', lastUpdated: iso(8) });
    tracker('p-one', { tone: 'progress', headline: 'Vaccine Fails Phase 3 Trial', lastUpdated: iso(10) });
    tracker('p-two', { tone: 'progress', headline: 'Grid Battery Record Set', lastUpdated: iso(10) });
    tracker('p-three', { tone: 'progress', headline: 'Repeated progress', lastUpdated: iso(10) });
    writeFileSync(join(root, 'social', `video-post-${day(1)}.json`), JSON.stringify({ trackerHeadlines: { 'war-a': 'Same as yesterday' } }));
    writeFileSync(join(root, 'social', `video-post-progress-${day(5)}.json`), JSON.stringify({ trackerHeadlines: { 'p-three': 'Repeated progress' } }));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const run = (mode: 'conflict' | 'positive') => fetchBreakingData({
    mode,
    dryRun: true,
    now,
    trackersDir: join(root, 'trackers'),
    socialDir: join(root, 'social'),
    dailyLogPath: join(root, 'social', 'none.json'),
  });

  it('breaking: the repeat and the stale tracker never make it, even when one is flagged breaking', () => {
    const data = run('conflict');
    const slugs = data.trackers.map((t) => t.slug);
    expect(slugs).toContain('war-b');
    expect(slugs).toContain('war-d');
    expect(slugs).not.toContain('war-a');
    expect(slugs).not.toContain('war-c');
    expect(data.skipped).toBeUndefined();
  });

  it('progress: one usable item is fewer than two, so the day is skipped, not padded', () => {
    expect(MIN_ITEMS.positive).toBe(2);
    const data = run('positive');
    expect(data.trackers).toEqual([]);
    expect(data.skipped).toMatch(/1 usable progress item/);
    // Not the sample data that used to stand in for an empty pick.
    expect(data.trackers.some((t) => t.slug === 'iran-conflict')).toBe(false);
  });
});
