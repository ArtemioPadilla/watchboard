import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BOARD_MARKER, BOARD_TITLE, EXPIRE_DAYS, FOLD_HINT_RUNS, REVIVE_SIGHTINGS, TOMBSTONE_DAYS,
  applyBoardChecks, buildRouteContext, countryInText, draftBudget, draftCandidates, emptyState,
  hintsFor, importMigration, ingest, isShock, parseBoardChecks, parsePerWeek, proposalsFromScout,
  proposalsFromTriage, rankQueue, rankScore, renderBoard, routeStory, sameStory, step,
  type Budget, type MigrationRow, type Proposal, type QueueState, type Sighting, type TrackerInfo,
} from './story-queue';
import { loadTrackers } from '../story-queue';

const NOW = new Date('2026-12-14T12:00:00Z');
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

const sighting = (over: Partial<Sighting> = {}): Sighting => ({
  at: ago(1), source: 'scout', ref: 'r1', confidence: 0.7, tier12: 0, ...over,
});
const proposal = (over: Partial<Proposal> = {}, s: Partial<Sighting> = {}): Proposal => ({
  slug: 'tunisia-saied-protest-crisis', name: 'Tunisia Anti-Saied Protest Movement',
  topic: 'Protests against President Kais Saied in Tunisia', country: 'TN', startDate: '2026-07-25',
  sighting: sighting(s), ...over,
});
const noTrackers = { ctx: buildRouteContext([]), lastRuns: {}, now: NOW };
const ZERO_BUDGET: Budget = { perWeek: 0, used: 0, available: 0, detail: 'TRACKER_DRAFTS_PER_WEEK is 0' };

describe('sameStory (dedupe)', () => {
  it('matches the same slug, and re-proposals under a new slug by their words', () => {
    expect(sameStory(proposal(), proposal({ name: 'x', topic: 'y', country: undefined }))).toBe(true);
    expect(sameStory(
      { slug: 'nepal-china-flash-floods', name: 'Nepal China flash floods', topic: 'Glacier lake outburst floods in Nepal and Tibet' },
      { slug: 'nepal-tibet-glacier-floods', name: 'Nepal Tibet glacier floods', topic: 'Glacier lake outburst floods hit Nepal and Tibet' },
    )).toBe(true);
  });

  it('matches near-identical names even when the one-line summaries differ (heavy scan, Serbia)', () => {
    expect(sameStory(
      { slug: 'serbia-explosives-plant-blast-2026', name: 'Serbia Explosives Plant Blast 2026 Tracker', topic: 'Blasts at a plant near Kragujevac killed workers' },
      { slug: 'serbia-explosives-factory-blast', name: 'Serbia Explosives Factory Blast Tracker', topic: 'Government declares mourning after the explosion' },
    )).toBe(true);
  });

  it('same country and close dates alone are not enough (FAA ground stop vs Nvidia, both US, 10 days apart)', () => {
    const faa = { slug: 'faa-nationwide-ground-stop-2026', name: 'FAA Nationwide Ground Stop', topic: 'Air traffic control network failure grounds US flights', country: 'US', startDate: '2026-11-13' };
    const nvidia = { slug: 'nvidia-chip-diversion-scandal', name: 'Nvidia Chip Diversion Scandal', topic: 'Probes into AI chips diverted to China', country: 'US', startDate: '2026-11-23' };
    expect(sameStory(faa, nvidia)).toBe(false);
    // ...but with some shared words they are one story
    expect(sameStory(faa, { ...faa, slug: 'us-atc-outage', name: 'US ATC outage', topic: 'Air traffic control failure and the FAA probe' })).toBe(true);
  });

  it('does not merge different stories of one country months apart', () => {
    expect(sameStory(
      { slug: 'poland-constitutional-tribunal-crisis', name: 'Poland Constitutional Tribunal Standoff', topic: 'Dual legitimacy fight over the tribunal', country: 'PL', startDate: '2026-04-09' },
      { slug: 'krakow-attack-poland-extremism', name: 'Kraków Mass Shooting', topic: 'Far-right attacker kills six in Kraków', country: 'PL', startDate: '2026-11-07' },
    )).toBe(false);
  });
});

describe('ingest', () => {
  it('adds a sighting to the existing story instead of a second entry', () => {
    let s = ingest(emptyState(NOW), [proposal()], NOW);
    s = ingest(s, [proposal({ slug: 'tunisia-protests-2026' }, { ref: 'r2', at: ago(0) })], NOW);
    expect(s.stories).toHaveLength(1);
    expect(s.stories[0].sightingCount).toBe(2);
    expect(s.stories[0].lastSeen).toBe(ago(0));
  });

  it('is idempotent per source + ref (the daily job re-reads the same triage log)', () => {
    const once = ingest(emptyState(NOW), [proposal()], NOW);
    const twice = ingest(once, [proposal()], NOW);
    expect(twice.stories[0].sightingCount).toBe(1);
  });

  it('drops invalid slugs (they would reach gh workflow run)', () => {
    expect(ingest(emptyState(NOW), [proposal({ slug: 'a";id;"' })], NOW).stories).toHaveLength(0);
  });

  it(`keeps a tombstoned story out until ${REVIVE_SIGHTINGS} new sightings`, () => {
    let s = ingest(emptyState(NOW), [proposal({}, { at: ago(30) })], NOW);
    s = step(s, noTrackers);
    expect(s.stories[0].status).toBe('expired');
    for (let i = 1; i < REVIVE_SIGHTINGS; i++) {
      s = ingest(s, [proposal({}, { ref: `again-${i}`, at: ago(0) })], NOW);
      expect(s.stories[0].status).toBe('expired');
    }
    s = ingest(s, [proposal({}, { ref: 'again-last', at: ago(0) })], NOW);
    expect(s.stories[0].status).toBe('queued');
    expect(s.stories).toHaveLength(1);
  });
});

describe('rank', () => {
  it('sums confidence, multiplies by tier 1-2 sources and halves every 7 days', () => {
    const base = { sightings: [sighting({ confidence: 0.5 }), sighting({ confidence: 0.5, ref: 'b' })], lastSeen: NOW.toISOString() };
    expect(rankScore(base, NOW)).toBeCloseTo(1);
    expect(rankScore({ ...base, sightings: [...base.sightings, sighting({ confidence: 1, tier12: 1, ref: 'c' })] }, NOW)).toBeCloseTo(4);
    expect(rankScore({ ...base, lastSeen: ago(7) }, NOW)).toBeCloseTo(0.5);
  });

  it('orders the queue: repeated sightings first, fresher on ties', () => {
    let s = ingest(emptyState(NOW), [
      proposal({ slug: 'albania-protests', name: 'Albania protests', topic: 'Tirana protests against Rama', country: 'AL' }, { ref: 'a', at: ago(2) }),
      proposal({}, { ref: 't1', at: ago(3) }),
      proposal({ slug: 'tunisia-x' }, { ref: 't2', at: ago(2) }),
      proposal({ slug: 'tunisia-y' }, { ref: 't3', at: ago(1) }),
      proposal({ slug: 'duterte', name: 'Sara Duterte impeachment', topic: 'Senate trial of the Philippine vice president', country: 'PH' }, { ref: 'd', at: ago(2) }),
    ], NOW);
    s = step(s, noTrackers);
    expect(rankQueue(s, NOW).map((x) => x.id)).toEqual(['tunisia-saied-protest-crisis', 'albania-protests', 'duterte']);
  });
});

describe('expire', () => {
  it(`expires a queued story after ${EXPIRE_DAYS} quiet days and drops the tombstone after ${TOMBSTONE_DAYS}`, () => {
    let s = ingest(emptyState(NOW), [proposal({}, { at: ago(EXPIRE_DAYS - 1) })], NOW);
    expect(step(s, noTrackers).stories[0].status).toBe('queued');
    s = ingest(emptyState(NOW), [proposal({}, { at: ago(EXPIRE_DAYS + 1) })], NOW);
    s = step(s, noTrackers);
    expect(s.stories[0]).toMatchObject({ status: 'expired' });
    const later = new Date(NOW.getTime() + (TOMBSTONE_DAYS + 1) * DAY);
    expect(step(s, { ...noTrackers, now: later }).stories).toHaveLength(0);
  });
});

describe('fold', () => {
  const trackers: TrackerInfo[] = [
    { slug: 'chile', name: 'Chile', status: 'active', country: 'CL', temporal: 'historical', tags: ['chile'] },
    { slug: 'chile-allende-pinochet', name: 'Allende and Pinochet', status: 'active', country: 'CL', temporal: 'historical', endDate: '1990-03-11', tags: ['allende', 'pinochet', 'chile'] },
    { slug: 'kenya-genz-protests', name: 'Kenya Gen Z protests', status: 'archived', country: 'KE', tags: ['kenya', 'protests'] },
    { slug: 'papua-riots-2026', name: 'Papua Riots 2026', status: 'draft', country: 'ID', tags: ['papua', 'wamena', 'riots'] },
  ];
  const ctx = buildRouteContext(trackers);

  it('folds into the tracker named after the story, not one that ended before it began', () => {
    const r = routeStory({ slug: 'chile-truckers', name: 'Chile truckers strike', topic: 'Truckers block roads in Chile over fuel prices', country: 'CL', startDate: '2026-10-30' }, ctx, NOW);
    expect(r?.tracker).toBe('chile');
  });

  it('folds a story into a draft that has its slug or its subject (heavy scan draft vs Scout issue)', () => {
    expect(routeStory({ slug: 'papua-riots-2026', name: 'x', topic: 'y' }, ctx, NOW)?.tracker).toBe('papua-riots-2026');
    expect(routeStory({ slug: 'papua-unrest-2026', name: 'Papua unrest', topic: 'Deadly riots in Wamena, Papua', country: 'ID' }, ctx, NOW)?.tracker).toBe('papua-riots-2026');
  });

  it('never folds into an archived tracker, nor without an anchor', () => {
    expect(routeStory({ slug: 'kenya-x', name: 'Kenya protests', topic: 'Protests in Kenya', country: 'KE' }, ctx, NOW)).toBeNull();
    expect(routeStory({ slug: 'tanzania', name: 'Tanzania repression', topic: 'Opposition crackdown', country: 'TZ' }, ctx, NOW)).toBeNull();
  });

  it('a fold is a storyHints entry for the next FOLD_HINT_RUNS nightly runs, then stops', () => {
    let s = ingest(emptyState(NOW), [proposal({ slug: 'chile-truckers', name: 'Chile truckers strike', topic: 'Truckers block roads in Chile', country: 'CL' })], NOW);
    s = step(s, { ctx, lastRuns: { chile: ago(2) }, now: NOW });
    expect(s.stories[0].status).toBe('folded');
    expect(hintsFor(s, 'chile')).toHaveLength(1);
    expect(hintsFor(s, 'chile')[0]).toMatchObject({ run: 1, of: FOLD_HINT_RUNS });
    const d1 = new Date(NOW.getTime() + DAY);
    s = step(s, { ctx, lastRuns: { chile: new Date(NOW.getTime() + DAY / 2).toISOString() }, now: d1 });
    s = step(s, { ctx, lastRuns: { chile: new Date(NOW.getTime() + DAY / 2).toISOString() }, now: d1 }); // same run counted once
    expect(hintsFor(s, 'chile')[0]).toMatchObject({ run: 2 });
    s = step(s, { ctx, lastRuns: { chile: new Date(NOW.getTime() + 1.5 * DAY).toISOString() }, now: new Date(NOW.getTime() + 2 * DAY) });
    expect(hintsFor(s, 'chile')).toHaveLength(0);
    expect(s.stories[0].status).toBe('folded');
  });

  // The migration table is the fixture (as tests/scan-scoring.test.ts uses its
  // labelled candidates): measured against today's trackers, with floors.
  describe('against the migration table and the real trackers', () => {
    const migration = JSON.parse(readFileSync('docs/proposals/scout-migration.json', 'utf8')) as { issues: Array<MigrationRow & { alsoRelevant: string[] }> };
    // The table is a snapshot of 2026-12-14. A story it queues can become a
    // tracker later (the board created drafts for three of them on
    // 2026-12-16, #623), and any tracker created since can rightly take a
    // queued story or pull folds toward it. Route against the trackers the
    // table was written for, listed in the fixture, so new trackers never
    // turn this red; a change to the routing rules still does.
    const snapshot = new Set((JSON.parse(readFileSync('tests/fixtures/story-queue/trackers-2026-12-14.json', 'utf8')) as { slugs: string[] }).slugs);
    const real = buildRouteContext(loadTrackers().trackers.filter((t) => snapshot.has(t.slug)));
    const route = (r: MigrationRow) => routeStory({ slug: r.slug, ...r.story }, real, NOW);

    it('routes against the snapshot\'s trackers (all still on disk), so it cannot pass vacuously', () => {
      const onDisk = new Set(loadTrackers().trackers.map((t) => t.slug));
      expect(snapshot.size).toBeGreaterThan(100);
      expect([...snapshot].filter((s) => !onDisk.has(s))).toEqual([]);
    });

    it('folds at least 10 of the 13 fold rows into the table\'s tracker or one it lists', () => {
      const folds = migration.issues.filter((r) => r.action === 'fold');
      expect(folds).toHaveLength(13);
      const agree = folds.filter((r) => {
        const t = route(r)?.tracker;
        return t === r.tracker || (t && r.alsoRelevant.includes(t));
      });
      expect(agree.length).toBeGreaterThanOrEqual(10);
    });

    it('folds none of the stories the table queues (no coverage anywhere)', () => {
      for (const r of migration.issues.filter((x) => x.action === 'queue')) expect(route(r)).toBeNull();
    });

    it('finds the duplicate of papua-riots-2026', () => {
      const dup = migration.issues.find((r) => r.action === 'duplicate')!;
      expect(route(dup)?.tracker).toBe('papua-riots-2026');
    });
  });
});

describe('draft budget', () => {
  const reading = (over: Record<string, unknown> = {}) => ({
    updatedAt: ago(0),
    latest: { source: 'nightly', observedAt: ago(0.5), status: 'allowed' as const, utilization: null, rateLimitType: 'seven_day', resetsAt: null, overageStatus: null, level: 'ok' as const, ...over },
  });

  it('parses TRACKER_DRAFTS_PER_WEEK, 0 by default and on garbage', () => {
    expect(parsePerWeek(undefined)).toBe(0);
    expect(parsePerWeek('')).toBe(0);
    expect(parsePerWeek('2')).toBe(2);
    expect(parsePerWeek('-1')).toBe(0);
    expect(parsePerWeek('1.5')).toBe(0);
  });

  it('is 0 by default (owner decision: none for now)', () => {
    expect(draftBudget({ perWeek: 0, quota: reading(), drafts: [], now: NOW }).available).toBe(0);
  });

  it('subtracts the drafts of the last 7 days', () => {
    const drafts = [{ slug: 'a', at: ago(2) }, { slug: 'b', at: ago(8) }];
    expect(draftBudget({ perWeek: 2, quota: reading(), drafts, now: NOW }).available).toBe(1);
    expect(draftBudget({ perWeek: 1, quota: reading(), drafts, now: NOW })).toMatchObject({ available: 0, used: 1 });
  });

  it('spends nothing at 70 % or more, on an unknown quota or a stale reading', () => {
    expect(draftBudget({ perWeek: 1, quota: reading({ utilization: 0.7, status: 'allowed_warning' }), drafts: [], now: NOW }).available).toBe(0);
    expect(draftBudget({ perWeek: 1, quota: reading({ utilization: 0.69 }), drafts: [], now: NOW }).available).toBe(1);
    expect(draftBudget({ perWeek: 1, quota: reading({ status: null, level: 'unknown' }), drafts: [], now: NOW }).available).toBe(0);
    expect(draftBudget({ perWeek: 1, quota: null, drafts: [], now: NOW }).available).toBe(0);
    expect(draftBudget({ perWeek: 1, quota: reading({ observedAt: ago(4) }), drafts: [], now: NOW }).available).toBe(0);
    // `allowed` without a figure is below the warning band (quota.ts): proceeds
    expect(draftBudget({ perWeek: 1, quota: reading(), drafts: [], now: NOW }).available).toBe(1);
  });

  it('proposes the top of the queue, skipping slugs a tracker already has', () => {
    const s = ingest(emptyState(NOW), [
      proposal({}, { ref: 'a', confidence: 0.9 }),
      proposal({ slug: 'chile', name: 'Chile', topic: 'Chile', country: 'CL', startDate: undefined }, { ref: 'b', confidence: 1 }),
      proposal({ slug: 'albania-protests', name: 'Albania protests', topic: 'Rama', country: 'AL', startDate: undefined }, { ref: 'c', confidence: 0.6 }),
    ], NOW);
    const budget = { perWeek: 1, used: 0, available: 1, detail: '' };
    expect(draftCandidates(s, budget, [{ slug: 'chile', name: 'Chile', status: 'archived' }], NOW).map((x) => x.id)).toEqual(['tunisia-saied-protest-crisis']);
    expect(draftCandidates(s, ZERO_BUDGET, [], NOW)).toEqual([]);
  });
});

describe('board', () => {
  const state = (): QueueState => {
    let s = ingest(emptyState(NOW), [
      proposal({}, { ref: 'a' }),
      proposal({ slug: 'chile-truckers', name: 'Chile truckers strike', topic: 'Truckers block roads in Chile', country: 'CL' }, { ref: 'b' }),
    ], NOW);
    s = step(s, { ctx: buildRouteContext([{ slug: 'chile', name: 'Chile', status: 'active', country: 'CL', tags: ['chile'] }]), lastRuns: {}, now: NOW });
    return s;
  };

  it('renders the queue, the folds and a draft box only for proposed stories', () => {
    const s = state();
    const tunisia = s.stories.find((x) => x.id === 'tunisia-saied-protest-crisis')!;
    const body = renderBoard({ state: s, budget: { perWeek: 1, used: 0, available: 1, detail: 'ok' }, proposed: [tunisia], now: NOW });
    expect(body.startsWith(BOARD_MARKER)).toBe(true);
    expect(body).toContain('<!-- sq:draft:tunisia-saied-protest-crisis -->');
    expect(body).toContain('<!-- sq:reject:tunisia-saied-protest-crisis -->');
    expect(body).toContain('→ `chile`');
    expect(body).toContain('<!-- sq:own:chile-truckers -->');
    expect(renderBoard({ state: s, budget: ZERO_BUDGET, proposed: [], now: NOW })).not.toContain('sq:draft:');
    expect(body.length).toBeLessThan(65_536);
  });

  it('reads back only ticked boxes, and only from the board', () => {
    const s = state();
    const body = renderBoard({ state: s, budget: ZERO_BUDGET, proposed: [], now: NOW })
      .replace('- [ ] descartar <!-- sq:reject:tunisia-saied-protest-crisis -->', '- [x] descartar <!-- sq:reject:tunisia-saied-protest-crisis -->');
    expect(parseBoardChecks(body)).toEqual([{ action: 'reject', id: 'tunisia-saied-protest-crisis' }]);
    expect(parseBoardChecks(body.replace(BOARD_MARKER, ''))).toEqual([]);
  });

  it('applies reject, own and draft, and refuses a draft that is not proposed now', () => {
    const s = state();
    const tunisia = s.stories.find((x) => x.id === 'tunisia-saied-protest-crisis')!;
    const r = applyBoardChecks(s, [{ action: 'own', id: 'chile-truckers' }, { action: 'draft', id: 'tunisia-saied-protest-crisis' }], [], NOW);
    expect(r.drafts).toHaveLength(0);
    expect(r.ignored).toHaveLength(1);
    const own = r.state.stories.find((x) => x.id === 'chile-truckers')!;
    expect(own).toMatchObject({ status: 'queued', ownTracker: true });
    // an owner-marked story stays out of every tracker
    expect(step(r.state, { ctx: buildRouteContext([{ slug: 'chile', name: 'Chile', status: 'active', country: 'CL', tags: ['chile'] }]), lastRuns: {}, now: NOW })
      .stories.find((x) => x.id === 'chile-truckers')!.status).toBe('queued');

    const d = applyBoardChecks(s, [{ action: 'draft', id: tunisia.id }], [tunisia], NOW);
    expect(d.drafts.map((x) => x.slug)).toEqual(['tunisia-saied-protest-crisis']);
    expect(d.state.drafts).toEqual([{ slug: 'tunisia-saied-protest-crisis', at: NOW.toISOString() }]);

    const rej = applyBoardChecks(s, [{ action: 'reject', id: tunisia.id }], [], NOW);
    expect(rej.state.stories.find((x) => x.id === tunisia.id)).toMatchObject({ status: 'rejected' });
  });

  it('uses the title the workflow filters issue edits on', () => {
    expect(readFileSync('.github/workflows/tracker-lifecycle.yml', 'utf8')).toContain(`github.event.issue.title == '${BOARD_TITLE}'`);
  });
});

describe('detector adapters', () => {
  it('reads the heavy scan new_tracker entries record-heavy-triage writes', () => {
    const [p] = proposalsFromTriage([
      { timestamp: ago(1), decision: 'update', candidate: { matchedTracker: 'gaza-war', url: 'u0' } },
      {
        timestamp: ago(1), decision: 'new_tracker', confidence: 0.85,
        reason: 'heavy triage: new tracker gansu-earthquake-2026 (Gansu Earthquake 2026 Tracker) — A magnitude 6.1 quake struck Gansu, China (also cited by: update china)',
        candidate: { title: 'Quake hits China', url: 'https://example.org/q', timestamp: '2026-12-13T08:00:00Z', matchedTracker: 'gansu-earthquake-2026', sourceTier: 2 },
      },
    ]);
    expect(p).toMatchObject({
      slug: 'gansu-earthquake-2026', name: 'Gansu Earthquake 2026 Tracker', country: 'CN', startDate: '2026-12-13',
      topic: 'A magnitude 6.1 quake struck Gansu, China',
      sighting: { source: 'heavy', ref: 'https://example.org/q', confidence: 0.85, tier12: 1 },
    });
  });

  it('reads Scout structured output and keeps only valid slugs', () => {
    const ps = proposalsFromScout({ candidates: [
      { slug: 'albania-protests', name: 'Albania protests', topic: 'Tirana', country: 'al', startDate: '2026-11-28', confidence: 0.72 },
      { slug: 'Bad Slug', name: 'x', topic: 'y' },
    ] }, NOW.toISOString(), 'scout:1');
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({ country: 'AL', sighting: { ref: 'scout:1:albania-protests', confidence: 0.72 } });
  });

  it('finds a country in free text, multilingual', () => {
    expect(countryInText('Manifestations au Brésil contre le gouvernement')).toBe('BR');
    expect(countryInText('Chile and China')).toBe('CL'); // the first one named
    expect(countryInText('Nothing here')).toBeUndefined();
  });
});

describe('shock fast lane', () => {
  it('needs top confidence, two tier 1-2 sources and two scans within 6 h', () => {
    const a = sighting({ at: ago(0.1), confidence: 0.96, tier12: 1, source: 'heavy', ref: 'a' });
    const b = sighting({ at: ago(0.05), confidence: 0.9, tier12: 1, source: 'heavy', ref: 'b' });
    expect(isShock({ sightings: [a, b] })).toBe(true);
    expect(isShock({ sightings: [a] })).toBe(false);
    expect(isShock({ sightings: [a, { ...b, at: ago(1) }] })).toBe(false);
    expect(isShock({ sightings: [{ ...a, confidence: 0.9 }, b] })).toBe(false);
  });
});

describe('migration import', () => {
  const migration = JSON.parse(readFileSync('docs/proposals/scout-migration.json', 'utf8')) as { issues: MigrationRow[]; manual: MigrationRow[]; counts: Record<string, number> };

  it('classifies all 20 open Scout issues', () => {
    expect(migration.issues).toHaveLength(20);
    expect(Object.values(migration.counts).reduce((a, b) => a + b, 0)).toBe(20);
    for (const r of migration.issues) {
      expect(['fold', 'queue', 'close', 'duplicate']).toContain(r.action);
      expect(r.reason.length).toBeGreaterThan(10);
      if (r.action === 'fold' || r.action === 'duplicate') expect(r.tracker).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it('every fold target is an existing non-archived tracker', () => {
    const slugs = new Map(loadTrackers().trackers.map((t) => [t.slug, t.status]));
    for (const r of migration.issues.filter((x) => x.tracker)) expect(['active', 'draft']).toContain(slugs.get(r.tracker!));
  });

  it('imports once: folds, queue, tombstones; a second import changes nothing', () => {
    const rows = [...migration.issues, ...migration.manual];
    const s = importMigration(emptyState(NOW), rows, NOW);
    expect(s.stories).toHaveLength(rows.length);
    expect(s.stories.filter((x) => x.status === 'folded')).toHaveLength(migration.counts.fold + migration.counts.duplicate);
    expect(s.stories.filter((x) => x.status === 'expired')).toHaveLength(migration.counts.close);
    expect(s.stories.find((x) => x.issue === 395)).toMatchObject({ status: 'folded', fold: { tracker: 'papua-riots-2026', runsSeen: FOLD_HINT_RUNS } });
    expect(importMigration(s, rows, NOW).stories).toEqual(s.stories);
  });

  it('the committed state is the migration applied', () => {
    const committed = JSON.parse(readFileSync('scripts/state/story-queue.json', 'utf8')) as QueueState;
    const issues = new Set(committed.stories.map((x) => x.issue).filter(Boolean));
    for (const r of migration.issues) expect(issues.has(r.issue)).toBe(true);
  });
});
