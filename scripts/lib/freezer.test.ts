import { describe, it, expect, vi } from 'vitest';
import {
  decideThaw,
  freezerPass,
  freezeConfigText,
  thawConfigText,
  freezeGraceBlock,
  emptyLog,
  isFrozen,
  FREEZE_GRACE_DAYS,
  THAW_WINDOW_HOURS,
  DISPATCH_RETRY_HOURS,
  type ThawLogEntry,
  type FreezerLog,
} from './freezer';

const FROZEN = { since: '2026-10-19', reason: 'Prune: test' };

/** A light-scan triage entry in the shape public/_hourly/triage-log.json stores. */
const light = (timestamp: string, slug: string, confidence: number, title: string, url: string, source: string, sourceTier: 1 | 2 | 3 = 2): ThawLogEntry => ({
  timestamp,
  candidate: { title, url, source, timestamp, matchedTracker: slug, sourceTier },
  decision: confidence >= 0.85 ? 'update' : 'defer',
  confidence,
  scanType: 'light',
});

// Real entries from public/_hourly/triage-log-2026-W43.json (europe-climate-crisis-2026).
const EUROPE = [
  light('2026-10-22T10:38:14.000Z', 'europe-climate-crisis-2026', 1,
    'GDACS Orange drought alert · Austria, Bosnia & Herzegovina, Belgium, Belarus, Switzerland',
    'http://www.gdacs.org/report.aspx?eventtype=DR&eventid=1027450#orange', 'gdacs', 1),
  light('2026-10-22T15:39:02.000Z', 'europe-climate-crisis-2026', 0.95,
    'Protests in Europe have highlighted debt squeeze, with France now paying more to borrow than Italy',
    'https://bsky.app/profile/aljazeera.com/post/3m3abc', 'bsky:aljazeera.com'),
];

// Real entries from W50: six outlets on an escaped tiger, routed to
// india-youth-uprising in the moderate band. Not evidence.
const TIGER = [
  ['2026-12-13T08:57:00.000Z', 'Escaped tiger captured in India after eight-day search - Al Jazeera'],
  ['2026-12-13T15:17:00.000Z', 'Escaped tiger in India captured after 8-day search that utilized drones and elephants - NBC News'],
  ['2026-12-13T15:29:00.000Z', '"Man-eater" tiger captured in India after 8-day search - CBS News'],
  ['2026-12-13T17:16:00.000Z', 'An Escaped Tiger Is Captured in India, Ending a Frantic Weeklong Search - The New York Times'],
  ['2026-12-14T00:45:00.000Z', 'After 8 days on the lam in an Indian forest, an escaped tiger has been captured - NPR'],
].map(([ts, title], i) => light(ts, 'india-youth-uprising', 0.64, title, `https://news.google.com/rss/articles/tiger${i}`, 'google-news-en'));

// Real entries from W49: Spotify Wrapped, at the alert score, through Google
// News from outlets the tier table does not list (outlet tier 4).
const BUNNY = [
  light('2026-12-02T17:25:00.000Z', 'bad-bunny', 0.95,
    'Spotify Wrapped 2026: Bad Bunny Named Global Top Artist for a Record-Setting Fifth Time - Variety',
    'https://news.google.com/rss/articles/bunny1', 'google-news-en'),
  light('2026-12-03T18:58:00.000Z', 'bad-bunny', 0.95,
    'Spotify Wrapped 2026: Bad Bunny impone un récord al ser el artista más escuchado por quinta vez - CNN en Español',
    'https://news.google.com/rss/articles/bunny2', 'google-news-mx'),
];

describe('decideThaw', () => {
  it('thaws on two independent tier <= 3 publishers at the alert score within 72 h', () => {
    const d = decideThaw('europe-climate-crisis-2026', FROZEN, EUROPE, new Date('2026-10-22T16:00:00Z'));
    expect(d.thaw).toBe(true);
    expect(d.reason).toMatch(/^2 independent publishers in 72 h at score >= 0.85 \(GDACS, Al Jazeera\)$/);
    expect(d.evidence.map(e => e.publisher)).toEqual(['GDACS', 'Al Jazeera']);
  });

  it('does not thaw on one publisher, nor once the coverage is older than the window', () => {
    expect(decideThaw('europe-climate-crisis-2026', FROZEN, EUROPE.slice(1), new Date('2026-10-22T16:00:00Z')).thaw).toBe(false);
    const later = new Date(Date.parse('2026-10-22T10:38:14Z') + (THAW_WINDOW_HOURS + 1) * 3_600_000);
    expect(decideThaw('europe-climate-crisis-2026', FROZEN, EUROPE, later).thaw).toBe(false);
  });

  it('ignores coverage from before the freeze date', () => {
    const d = decideThaw('europe-climate-crisis-2026', { since: '2026-10-23', reason: 'r' }, EUROPE, new Date('2026-10-23T12:00:00Z'));
    expect(d).toMatchObject({ thaw: false, reason: 'no qualifying coverage' });
  });

  it('does not thaw on the moderate band, however many outlets carry it', () => {
    const d = decideThaw('india-youth-uprising', FROZEN, TIGER, new Date('2026-12-14T06:00:00Z'));
    expect(d).toMatchObject({ thaw: false, reason: 'no qualifying coverage' });
  });

  it('does not count publishers the tier table rates 4, even at the alert score', () => {
    const d = decideThaw('bad-bunny', FROZEN, BUNNY, new Date('2026-12-04T00:00:00Z'));
    expect(d.thaw).toBe(false);
  });

  it('thaws on a single tier 1 (official) source', () => {
    const e = light('2026-12-10T09:00:00.000Z', 'fusion-energy', 0.9, 'DOE announces fusion ignition milestone at NIF',
      'https://www.energy.gov/articles/fusion-milestone', 'doe', 1);
    const d = decideThaw('fusion-energy', FROZEN, [e], new Date('2026-12-10T10:00:00Z'));
    expect(d.thaw).toBe(true);
    expect(d.reason).toMatch(/^tier 1 source/);
  });

  it('counts only light-scan entries routed to the tracker', () => {
    const heavy = { ...EUROPE[0], scanType: 'heavy' };
    const other = { ...EUROPE[1], candidate: { ...EUROPE[1].candidate, matchedTracker: 'eu-politics' } };
    expect(decideThaw('europe-climate-crisis-2026', FROZEN, [heavy, other], new Date('2026-10-22T16:00:00Z')).thaw).toBe(false);
  });
});

describe('freezerPass', () => {
  const NOW = new Date('2026-10-22T16:00:00.000Z');
  const frozenTracker = { slug: 'europe-climate-crisis-2026', config: { status: 'active', frozen: FROZEN } };

  it('records a freeze it has not logged yet, once', () => {
    const quiet = { slug: 'fusion-energy', config: { status: 'active', frozen: FROZEN } };
    const gh = vi.fn(() => false);
    const first = freezerPass({ trackers: [quiet], entries: [], log: emptyLog(), now: NOW, nightlyInFlight: gh });
    expect(first.log.entries).toEqual([
      { type: 'freeze', slug: 'fusion-energy', since: '2026-10-19', reason: 'Prune: test', recordedAt: NOW.toISOString() },
    ]);
    const second = freezerPass({ trackers: [quiet], entries: [], log: first.log, now: NOW, nightlyInFlight: gh });
    expect(second.log.entries).toHaveLength(1);
    // Nothing to dispatch: GitHub is never asked.
    expect(gh).not.toHaveBeenCalled();
  });

  it('thaws, logs the evidence and dispatches the nightly when none is in flight', () => {
    const r = freezerPass({ trackers: [frozenTracker], entries: EUROPE, log: emptyLog(), now: NOW, nightlyInFlight: () => false });
    expect(r.thaws.map(t => t.slug)).toEqual(['europe-climate-crisis-2026']);
    expect(r.thaws[0].thawed).toEqual({ at: NOW.toISOString(), reason: expect.stringMatching(/^2 independent publishers/) });
    expect(r.dispatch).toEqual(['europe-climate-crisis-2026']);
    const thaw = r.log.entries.find(e => e.type === 'thaw')!;
    expect(thaw).toMatchObject({ slug: 'europe-climate-crisis-2026', frozenSince: '2026-10-19', nightly: 'dispatch' });
  });

  it('defers the nightly while one is queued or running, and retries it on a later scan', () => {
    const r = freezerPass({ trackers: [frozenTracker], entries: EUROPE, log: emptyLog(), now: NOW, nightlyInFlight: () => true });
    expect(r.thaws).toHaveLength(1);
    expect(r.dispatch).toEqual([]);
    expect(r.log.entries.find(e => e.type === 'thaw')).toMatchObject({ nightly: 'deferred' });

    // 15 minutes later the tracker is thawed (no longer frozen); the nightly is free.
    const later = new Date(NOW.getTime() + 15 * 60_000);
    const thawed = { slug: 'europe-climate-crisis-2026', config: { status: 'active' } };
    const r2 = freezerPass({ trackers: [thawed], entries: EUROPE, log: r.log, now: later, nightlyInFlight: () => false });
    expect(r2.dispatch).toEqual(['europe-climate-crisis-2026']);
    expect(r2.log.entries.find(e => e.type === 'thaw')).toMatchObject({ nightly: 'dispatch', nightlyAt: later.toISOString() });
  });

  it('gives up on a deferred nightly after the retry window', () => {
    const log: FreezerLog = {
      version: 1,
      entries: [{ type: 'thaw', slug: 'x', at: NOW.toISOString(), frozenSince: '2026-10-01', reason: 'r', evidence: [], nightly: 'deferred' }],
    };
    const late = new Date(NOW.getTime() + DISPATCH_RETRY_HOURS * 3_600_000);
    const r = freezerPass({ trackers: [], entries: [], log, now: late, nightlyInFlight: () => false });
    expect(r.dispatch).toEqual([]);
    expect(r.log.entries[0]).toMatchObject({ nightly: 'expired' });
  });

  it('thaws a tracker at most once per 24 h', () => {
    const log: FreezerLog = {
      version: 1,
      entries: [{ type: 'thaw', slug: 'europe-climate-crisis-2026', at: '2026-10-22T06:00:00.000Z', frozenSince: '2026-10-19', reason: 'r', evidence: [], nightly: 'dispatch' }],
    };
    const r = freezerPass({ trackers: [frozenTracker], entries: EUROPE, log, now: NOW, nightlyInFlight: () => false });
    expect(r.thaws).toEqual([]);
  });

  it('leaves archived trackers alone even with a stale marker', () => {
    const archived = { slug: 'old', config: { status: 'archived', frozen: FROZEN } };
    const r = freezerPass({ trackers: [archived], entries: [], log: emptyLog(), now: NOW, nightlyInFlight: () => false });
    expect(r.log.entries).toEqual([]);
  });
});

describe('freeze grace', () => {
  const NOW = new Date('2026-12-20T10:00:00Z');
  it(`keeps Prune off a tracker thawed less than ${FREEZE_GRACE_DAYS} days ago`, () => {
    expect(freezeGraceBlock({ thawed: { at: '2026-12-01T10:00:00Z', reason: 'r' } }, NOW)).toBe('thawed 19 day(s) ago (grace 30 days)');
    expect(freezeGraceBlock({ thawed: { at: '2026-11-15T10:00:00Z', reason: 'r' } }, NOW)).toBeNull();
    expect(freezeGraceBlock({}, NOW)).toBeNull();
  });
});

describe('tracker.json edits', () => {
  const TEXT = [
    '{',
    '  "slug": "t",',
    '  "status": "active",',
    '  "temporal": "live",',
    '  "map": {',
    '    "bounds": { "lonMin": 68.0, "lonMax": 97.5 }',
    '  }',
    '}',
    '',
  ].join('\n');

  it('freezing inserts the marker after status and keeps the rest byte-identical', () => {
    const out = freezeConfigText(TEXT, { since: '2026-12-15', reason: 'Prune: quiet' });
    expect(out).toBe([
      '{',
      '  "slug": "t",',
      '  "status": "active",',
      '  "frozen": {',
      '    "since": "2026-12-15",',
      '    "reason": "Prune: quiet"',
      '  },',
      '  "temporal": "live",',
      '  "map": {',
      '    "bounds": { "lonMin": 68.0, "lonMax": 97.5 }',
      '  }',
      '}',
      '',
    ].join('\n'));
    expect(isFrozen(JSON.parse(out))).toBe(true);
  });

  it('thawing replaces the marker with `thawed`, and refreezing drops `thawed`', () => {
    const frozen = freezeConfigText(TEXT, { since: '2026-12-15', reason: 'Prune: quiet' });
    const thawed = thawConfigText(frozen, { at: '2026-12-16T03:00:00.000Z', reason: '2 independent publishers' });
    const parsed = JSON.parse(thawed);
    expect(parsed.frozen).toBeUndefined();
    expect(parsed.thawed).toEqual({ at: '2026-12-16T03:00:00.000Z', reason: '2 independent publishers' });
    expect(Object.keys(parsed)).toEqual(['slug', 'status', 'thawed', 'temporal', 'map']);
    expect(thawed).toContain('"lonMin": 68.0');
    const again = JSON.parse(freezeConfigText(thawed, { since: '2027-02-01', reason: 'Prune: quiet' }));
    expect(again.thawed).toBeUndefined();
    expect(again.frozen.since).toBe('2027-02-01');
  });

  it('rejects a since that is not a day', () => {
    expect(() => freezeConfigText(TEXT, { since: '15/12/2026', reason: 'r' })).toThrow(/YYYY-MM-DD/);
  });
});

describe('tracker.json edits on a one-line file', () => {
  it('keeps it on one line', () => {
    const text = '{"slug":"a","status":"active","thawed":{"at":"2026-11-01T00:00:00Z","reason":"r"},"temporal":"live"}';
    const out = freezeConfigText(text, { since: '2026-12-15', reason: 'Prune: q' });
    expect(out).toBe('{"slug":"a","status":"active","frozen":{"since":"2026-12-15","reason":"Prune: q"},"temporal":"live"}');
    expect(thawConfigText(out, { at: '2026-12-16T00:00:00.000Z', reason: 'r' }))
      .toBe('{"slug":"a","status":"active","thawed":{"at":"2026-12-16T00:00:00.000Z","reason":"r"},"temporal":"live"}');
  });
});
