import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Keep the module's tracker-history state out of the repo (same guard as
// tests/video-headline-dedup.test.ts): resolved at import time.
vi.hoisted(() => {
  const tmp = (process.env.TMPDIR ?? '/tmp').replace(/\/$/, '');
  process.env.WATCHBOARD_VIDEO_STATE_DIR = `${tmp}/wb-video-progress-${process.pid}-${Date.now()}`;
});

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  collectShownHeadlines,
  fetchBreakingData,
  isSetbackHeadline,
  loadRecentEvents,
  matchEventForHeadline,
  progressEventHeadline,
  type RecentEvent,
} from '../video/src/data/fetch-breaking';
import { publishedDates, skipAlert, skipStreak } from '../video/src/skip-streak';

/**
 * The progress brief skipped every day from 2026-12-08: all 13 progress
 * trackers had their hero headline excluded as "already shown in the last 14
 * days" (measured 2026-12-15: 13 of 13; 5 also older than 14 days, 1 dated,
 * 1 a setback). Their hero headlines change every few weeks; their events do
 * not stand still. An excluded hero headline now gives way to the newest
 * verified event that passes the same rules.
 */
const NOW = new Date('2026-12-15T06:00:00Z');
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString().slice(0, 10);
const yearOf = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}, ${y}`;
};

describe('progressEventHeadline', () => {
  const ev = (over: Partial<RecentEvent>): RecentEvent => ({ id: 'e', title: 'Grid battery record set', date: day(2), ...over });
  const shown = collectShownHeadlines([{ date: day(3), headlines: { x: 'Old progress shown before' } }], day(0));

  it('takes the newest event that is recent, verified, not a setback and not shown before', () => {
    const events = [
      ev({ id: 'future', date: day(-1), title: 'Tomorrow' }),
      ev({ id: 'unverified', status: 'unverified', title: 'Rumoured breakthrough' }),
      ev({ id: 'typed-setback', type: 'setback', title: 'Company pauses all trials after patient death' }),
      ev({ id: 'worded-setback', title: 'Vaccine fails phase 3 trial' }),
      ev({ id: 'shown', title: 'Old Progress, Shown Before!' }),
      ev({ id: 'good', date: day(5), title: 'Sei whale downlisted to Vulnerable' }),
      ev({ id: 'older', date: day(6), title: 'Another good one' }),
    ];
    expect(progressEventHeadline(events, shown, NOW)?.id).toBe('good');
  });

  it('nothing older than 14 days: the brief stays about this fortnight', () => {
    expect(progressEventHeadline([ev({ date: day(15) })], shown, NOW)).toBeNull();
    expect(progressEventHeadline([ev({ date: day(13) })], shown, NOW)?.id).toBe('e');
  });

  it('"pauses" now reads as a setback too', () => {
    expect(isSetbackHeadline('Cabaletta Bio pauses all rese-cel CAR-T trials after patient death')).toBe(true);
    expect(isSetbackHeadline('Rubin back on sky after camera pause')).toBe(false);
  });
});

describe('matchEventForHeadline', () => {
  const events: RecentEvent[] = [
    { id: 'romania', title: "Romania Rejects Russia's Demands for NATO Troops to Leave Eastern Europe", date: '2026-12-07', pageDate: '2026-12-07' },
    { id: 'other', title: 'Hijri followers rally with Israeli flags in Sweida on anniversary', date: '2026-10-07', pageDate: '2026-10-07' },
  ];

  it('finds the event a hero headline is about, whatever its casing', () => {
    expect(matchEventForHeadline("ROMANIA REJECTS RUSSIA'S DEMANDS FOR NATO TROOPS TO LEAVE EASTERN EUROPE", events)?.id).toBe('romania');
  });

  it('does not link a merely related event (Sweida rally, a different day)', () => {
    expect(matchEventForHeadline('Sweida Druze Rally with Israeli Flags as Damascus Protests Israeli Incursions', events)).toBeNull();
  });
});

describe('fetchBreakingData, progress mode, against a fixture repo', () => {
  let root: string;
  const records: Record<string, string> = {};

  function tracker(slug: string, headline: string, lastUpdated: string, events: Array<Record<string, unknown> & { file: string }> = []) {
    const d = join(root, 'trackers', slug, 'data');
    mkdirSync(join(d, 'events'), { recursive: true });
    writeFileSync(join(root, 'trackers', slug, 'tracker.json'), JSON.stringify({ slug, name: slug, icon: '•', status: 'active', tone: 'progress', domain: 'science', temporal: 'live' }));
    writeFileSync(join(d, 'meta.json'), JSON.stringify({ heroHeadline: headline, lastUpdated }));
    const byFile = new Map<string, unknown[]>();
    for (const { file, ...e } of events) byFile.set(file, [...(byFile.get(file) ?? []), e]);
    for (const [file, list] of byFile) writeFileSync(join(d, 'events', `${file}.json`), JSON.stringify(list));
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wb-progress-'));
    mkdirSync(join(root, 'social'));
    const iso = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
    // Every hero headline was shown in the last 14 days — the 2026-12-15 state.
    tracker('p-cancer', 'FDA Approves Durvalumab For Bladder Cancer', iso(1), [
      { file: day(1), id: 'cabaletta-pause', year: yearOf(day(1)), title: 'Cabaletta Bio pauses all CAR-T trials after patient death', type: 'setback' },
      { file: day(5), id: 'fda-myeloma', year: yearOf(day(5)), title: 'FDA approves teclistamab in relapsed myeloma', type: 'regulatory' },
    ]);
    tracker('p-crispr', 'CRISPR Therapeutics Reports CTX310 Results', iso(3), [
      { file: day(3), id: 'beam-ash', year: yearOf(day(3)), title: 'Beam reports BEACON results for base-editing therapy at ASH' },
    ]);
    tracker('p-battery', 'Tesla Unveils New Roadster', iso(4), [
      { file: day(4), id: 'catl-sodium', year: yearOf(day(4)), title: 'CATL begins first deliveries of sodium-ion batteries', status: 'unverified' },
    ]);
    tracker('p-fusion', 'House Introduces Fusion Act', iso(36), [
      { file: day(70), id: 'sb925', year: yearOf(day(70)), title: 'Newsom signs SB 925' },
    ]);
    for (const [slug, h] of [['p-cancer', 'FDA Approves Durvalumab For Bladder Cancer'], ['p-crispr', 'CRISPR Therapeutics Reports CTX310 Results'], ['p-battery', 'Tesla Unveils New Roadster'], ['p-fusion', 'House Introduces Fusion Act']]) records[slug] = h;
    writeFileSync(join(root, 'social', `video-post-progress-${day(8)}.json`), JSON.stringify({ trackerHeadlines: records }));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const run = () => fetchBreakingData({
    mode: 'positive',
    dryRun: true,
    now: NOW,
    trackersDir: join(root, 'trackers'),
    socialDir: join(root, 'social'),
    dailyLogPath: join(root, 'social', 'none.json'),
  });

  it('no longer skips when every hero headline was shown: the newest verified events stand in', () => {
    const data = run();
    expect(data.skipped).toBeUndefined();
    const bySlug = Object.fromEntries(data.trackers.map((t) => [t.slug, t]));
    expect(Object.keys(bySlug).sort()).toEqual(['p-cancer', 'p-crispr']);
    // The setback (type and wording) is skipped for the older approval.
    expect(bySlug['p-cancer']).toMatchObject({ headline: 'FDA approves teclistamab in relapsed myeloma', headlineSource: 'event', eventId: 'fda-myeloma', eventDate: day(5) });
    expect(bySlug['p-crispr']).toMatchObject({ eventId: 'beam-ash', headlineSource: 'event' });
    // Unverified events and stale trackers stay out.
    expect(bySlug['p-battery']).toBeUndefined();
    expect(bySlug['p-fusion']).toBeUndefined();
  });

  it('keeps the no-repeat guarantee: an event title once shown is not shown again inside 14 days', () => {
    const first = run();
    writeFileSync(join(root, 'social', `video-post-progress-${day(1)}.json`), JSON.stringify({
      trackerHeadlines: Object.fromEntries(first.trackers.map((t) => [t.slug, t.headline])),
    }));
    const second = run();
    for (const t of second.trackers) expect(first.trackers.map((f) => f.headline)).not.toContain(t.headline);
    // Nothing new is left: the day is skipped, not padded with a repeat.
    expect(second.skipped).toMatch(/0 usable progress item/);
  });

  it('without the fallback the same pool yields nothing (the 2026-12-08 → 12-15 state)', () => {
    // Remove the events: only hero headlines remain, all shown.
    for (const slug of ['p-cancer', 'p-crispr', 'p-battery', 'p-fusion']) rmSync(join(root, 'trackers', slug, 'data', 'events'), { recursive: true, force: true });
    expect(run().skipped).toMatch(/0 usable progress item/);
  });

  it('reads the event date from `year`, so the link is the event page that exists', () => {
    const events = loadRecentEvents('p-cancer', join(root, 'trackers'));
    expect(events.map((e) => [e.id, e.pageDate])).toEqual([['cabaletta-pause', day(1)], ['fda-myeloma', day(5)]]);
  });
});

describe('skip streak alert (private ops chat)', () => {
  const files = ['video-post-2026-12-14.json', 'video-post-progress-2026-12-07.json', 'video-post-progress-2026-12-05.json', 'other.json'];

  it('reads the published days of each brief from the post records', () => {
    expect([...publishedDates(files, 'progress')].sort()).toEqual(['2026-12-05', '2026-12-07']);
    expect([...publishedDates(files, 'breaking')]).toEqual(['2026-12-14']);
  });

  it('counts the skipped days ending today', () => {
    const p = publishedDates(files, 'progress');
    expect(skipStreak(p, '2026-12-08')).toEqual({ days: 1, lastPublished: '2026-12-07' });
    expect(skipStreak(p, '2026-12-10')).toEqual({ days: 3, lastPublished: '2026-12-07' });
  });

  it('alerts on the tenth skipped progress day, the third breaking one, then weekly — not every day', () => {
    const p = publishedDates(files, 'progress');
    const alerts = ['10', '16', '17', '18', '24', '31'].map((d) => [d, skipAlert('progress', p, `2026-12-${d}`)] as const);
    expect(alerts.filter(([, a]) => a).map(([d]) => d)).toEqual(['17', '24', '31']);
    expect(skipAlert('progress', p, '2026-12-17')).toBe(
      '⚠️ The progress brief video has been skipped 10 days in a row (last published 2026-12-07): too few new items passed selection. See the [skip] line of the render step.',
    );
    expect(skipAlert('breaking', publishedDates(files, 'breaking'), '2026-12-15')).toBeNull();
    expect(skipAlert('breaking', publishedDates(files, 'breaking'), '2026-12-17')).toMatch(/3 days in a row/);
  });
});
