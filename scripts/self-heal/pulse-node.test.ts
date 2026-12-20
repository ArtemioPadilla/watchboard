import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { alertText, appendAudit, cadencePass, capFrom, cmdCadence, loadTrackers, otherPipelineEventTimes, promptContext, recentPulls, type LoadedTracker } from './pulse-node';
import { PULSE_COOLDOWN_DAYS, PULSE_MAX_PER_NIGHT_DEFAULT, daysSince, type CadenceFile, type PulseDecision } from './pulse';

const NOW = new Date('2026-12-18T15:00:00Z');
const policy = (...escalation: number[]) => ({ updatePolicy: { escalation, quietThreshold: 0 } });

const decision = (entries: Array<{ slug: string; action: 'due' | 'held' | 'shrink'; score?: number }>): PulseDecision => ({
  version: 1,
  at: NOW.toISOString(),
  windowDays: 3,
  cap: 8,
  thresholds: { due: 8, shrink: 4, cooldownDays: 7 },
  scheduled: 0,
  due: entries.filter((e) => e.action === 'due').map((e) => e.slug),
  entries: entries.map((e) => ({
    slug: e.slug,
    action: e.action,
    score: e.score ?? 10,
    reason: e.action === 'held' ? 'x — over the nightly cap (8)' : 'x',
    daysSinceRun: 20,
    parts: { crossEvents: 0, light: 0, lightMentions: 0, ownBreaking: 0, relatedBreaking: 0 },
    headlines: [{ kind: 'light', title: `Headline for ${e.slug}`, date: '2026-12-18' }],
  })),
});

const TRACKERS: LoadedTracker[] = [
  { slug: 'israel', status: 'active', ai: policy(30, 60, 90, 180, 365), quietRuns: 4 },
  { slug: 'gaza-war', status: 'active', ai: policy(1, 1, 1, 7, 7, 30), quietRuns: 0 },
  { slug: 'pakistan', status: 'active', ai: policy(7, 14, 30, 60, 90), quietRuns: 2 },
  { slug: 'world-war-1', status: 'active', endDate: '1918-11-11', ai: policy(30, 60, 90, 180), quietRuns: 2 },
  { slug: 'fixed', status: 'active', ai: { updateIntervalDays: 3 } },
  { slug: 'frozen-one', status: 'active', frozen: { since: '2026-12-01', reason: 'x' }, ai: policy(7, 14) },
];

describe('cadence pass (nightly finalize)', () => {
  it('keeps the old quiet-run rule for visited trackers and moves every cadence step', () => {
    const logs = new Map<string, Record<string, unknown>>([
      ['israel', { lastRun: NOW.toISOString(), consecutiveQuietRuns: 4, sections: { meta: { status: 'updated' } } }],
      ['gaza-war', { lastRun: NOW.toISOString(), consecutiveQuietRuns: 0, sections: { events: { status: 'updated' } } }],
    ]);
    const res = cadencePass({
      trackers: TRACKERS,
      logs,
      visited: new Set(['israel', 'gaza-war']),
      decision: decision([
        { slug: 'israel', action: 'due' },
        { slug: 'pakistan', action: 'shrink', score: 5 },
      ]),
      cadence: null,
      now: NOW,
    });
    // quietRuns: meta alone is quiet (+1), events updated resets — unchanged rule.
    expect(res.logs.get('israel')!.consecutiveQuietRuns).toBe(5);
    expect(res.logs.get('gaza-war')!.consecutiveQuietRuns).toBe(0);
    // Cadence: the pulse visit was quiet, so israel restarts at the second step
    // (60 d), not at the 365 d its quiet runs would give.
    expect(res.cadence.trackers.israel).toMatchObject({ step: 1, intervalDays: 60, floorDays: 30, ceilingDays: 365 });
    // pakistan was not visited, the world was busy: one step down (30 → 14 d).
    expect(res.cadence.trackers.pakistan).toMatchObject({ step: 1, intervalDays: 14 });
    expect(res.cadence.trackers.pakistan.reason).toMatch(/busy world/);
    // world-war-1: no visit, no pulse → its step is carried over from quiet runs.
    expect(res.cadence.trackers['world-war-1']).toMatchObject({ step: 2, intervalDays: 90 });
    // Fixed-interval and frozen trackers have no cadence entry.
    expect(res.cadence.trackers.fixed).toBeUndefined();
    expect(res.cadence.trackers['frozen-one']).toBeUndefined();
    // Every change is logged with its reason.
    const changed = res.cadence.changes.map((c) => `${c.slug}:${c.fromDays}->${c.toDays}`).sort();
    expect(changed).toEqual(['israel:365->60', 'pakistan:30->14']);
  });

  it('reads the step from cadence.json once it exists, not from quiet runs', () => {
    const prev: CadenceFile = {
      version: 1,
      updatedAt: '2026-12-17T15:00:00Z',
      trackers: { israel: { step: 0, intervalDays: 30, floorDays: 30, ceilingDays: 365, since: '2026-12-17T15:00:00Z', reason: 'pulse visit found news' } },
      changes: [{ at: '2026-12-17T15:00:00Z', slug: 'israel', fromDays: 365, toDays: 30, fromStep: 4, toStep: 0, reason: 'pulse visit found news' }],
    };
    const res = cadencePass({ trackers: TRACKERS, logs: new Map(), visited: new Set(), decision: decision([{ slug: 'israel', action: 'shrink', score: 5 }]), cadence: prev, now: NOW });
    expect(res.cadence.trackers.israel).toMatchObject({ step: 0, intervalDays: 30, since: '2026-12-17T15:00:00Z' });
    expect(res.cadence.changes).toHaveLength(1); // nothing new: already at the floor
  });
});

describe('cadence: news filed by other pipelines is not a quiet run (round-3 data audit #2)', () => {
  const quietLog = (q: number) => ({ lastRun: NOW.toISOString(), consecutiveQuietRuns: q, sections: { meta: { status: 'updated' } } });
  const iran: LoadedTracker = { slug: 'iran-conflict', status: 'active', ai: policy(1, 1, 3, 7, 14, 30), quietRuns: 3 };
  const taiwan: LoadedTracker = { slug: 'taiwan-conflict', status: 'active', ai: policy(1, 3, 7, 14, 30, 60), quietRuns: 4 };
  const quiet: LoadedTracker = { slug: 'peru', status: 'active', ai: policy(7, 14, 30, 60), quietRuns: 1 };

  it('a visit that found nothing while the heavy scan filed events resets the tracker to its floor', () => {
    const res = cadencePass({
      trackers: [iran, quiet],
      logs: new Map([['iran-conflict', quietLog(3)], ['peru', quietLog(1)]]),
      visited: new Set(['iran-conflict', 'peru']),
      decision: null,
      cadence: null,
      now: NOW,
      otherEvents: new Map([['iran-conflict', ['2026-12-17T03:07:00Z', '2026-12-18T12:28:00Z', '2026-12-10T00:00:00Z']]]),
      previousNightly: new Map([['iran-conflict', '2026-12-16T14:10:00Z'], ['peru', '2026-11-18T14:10:00Z']]),
    });
    expect(res.logs.get('iran-conflict')!.consecutiveQuietRuns).toBe(0);
    expect(res.cadence.trackers['iran-conflict']).toMatchObject({ step: 0, intervalDays: 1 });
    expect(res.cadence.trackers['iran-conflict'].reason).toMatch(/other pipelines filed 2 event update/);
    // Nightly found nothing and nobody else filed anything: still a quiet run.
    expect(res.logs.get('peru')!.consecutiveQuietRuns).toBe(2);
    expect(res.cadence.trackers.peru).toMatchObject({ step: 2, intervalDays: 30 });
  });

  it('without a known previous nightly, the window is the interval the tracker was on', () => {
    const res = cadencePass({
      trackers: [iran], logs: new Map([['iran-conflict', quietLog(3)]]), visited: new Set(['iran-conflict']),
      decision: null, cadence: null, now: NOW,
      otherEvents: new Map([['iran-conflict', ['2026-12-05T00:00:00Z']]]), // 13 days ago, interval 7 d
    });
    expect(res.logs.get('iran-conflict')!.consecutiveQuietRuns).toBe(4);
    expect(res.cadence.trackers['iran-conflict']).toMatchObject({ step: 4, intervalDays: 14 });
  });

  it('an unvisited tracker with events filed in the last day moves one step down, once', () => {
    const res = cadencePass({
      trackers: [taiwan], logs: new Map(), visited: new Set(), decision: decision([{ slug: 'taiwan-conflict', action: 'shrink', score: 5 }]),
      cadence: null, now: NOW,
      otherEvents: new Map([['taiwan-conflict', ['2026-12-18T05:00:00Z']]]),
    });
    expect(res.cadence.trackers['taiwan-conflict']).toMatchObject({ step: 3, intervalDays: 14 });
    const calm = cadencePass({
      trackers: [taiwan], logs: new Map(), visited: new Set(), decision: null, cadence: null, now: NOW,
      otherEvents: new Map([['taiwan-conflict', ['2026-12-18T05:00:00Z']]]),
    });
    expect(calm.cadence.trackers['taiwan-conflict']).toMatchObject({ step: 3 });
    expect(calm.cadence.trackers['taiwan-conflict'].reason).toMatch(/filed by other pipelines in the last 24 h/);
  });

  it('reads breaking digests that recorded events, not nightly or hollow ones', () => {
    expect(otherPipelineEventTimes([
      { date: '2026-12-18', source: 'breaking', eventIds: ['a'], provenance: { pipeline: 'hourly-scan', generatedAt: '2026-12-18T03:07:14.130Z' } },
      { date: '2026-12-17', source: 'breaking', sectionsUpdated: ['events', 'meta'] },
      { date: '2026-12-17', source: 'breaking', sectionsUpdated: ['meta'] },
      { date: '2026-12-16', sectionsUpdated: ['events'], provenance: { pipeline: 'nightly' } },
      { date: '2026-12-15', eventIds: ['b'], provenance: { pipeline: 'local-hourly', generatedAt: 'nope' } },
    ])).toEqual(['2026-12-18T03:07:14.130Z', '2026-12-17T12:00:00.000Z', '2026-12-15T12:00:00.000Z']);
    expect(otherPipelineEventTimes(null)).toEqual([]);
  });
});

describe('manual runs (context only)', () => {
  it('a context-only decision moves no cadence', () => {
    const d = { ...decision([{ slug: 'pakistan', action: 'held' }]), contextOnly: true };
    const res = cadencePass({ trackers: TRACKERS, logs: new Map(), visited: new Set(), decision: d, cadence: null, now: NOW });
    expect(res.cadence.trackers.pakistan).toMatchObject({ step: 2, intervalDays: 30 });
    expect(res.cadence.changes).toEqual([]);
  });
});

describe('prompt context', () => {
  it('a country tracker gets the present-day paragraph, another tracker does not', () => {
    const root = mkdtempSync(join(tmpdir(), 'pulse-ctx-'));
    for (const [slug, country] of [['israel', 'IL'], ['israel-palestine', 'IL']]) {
      mkdirSync(join(root, 'trackers', slug), { recursive: true });
      writeFileSync(join(root, 'trackers', slug, 'tracker.json'), JSON.stringify({ slug, status: 'active', country }));
    }
    mkdirSync(join(root, 'ontology', 'entities'), { recursive: true });
    writeFileSync(
      join(root, 'ontology', 'entities', 'states.json'),
      JSON.stringify({ entities: [{ id: 'Q801', kind: 'state', iso2: 'IL', labels: { en: 'Israel' } }] }),
    );
    expect(promptContext(null, 'israel', root)).toMatch(/^PRESENT-DAY COVERAGE: this is the tracker of Israel\.[\s\S]*\n\nWHY THIS RUN: the tracker is due on its regular cadence\.\n$/);
    expect(promptContext(null, 'israel-palestine', root)).toBe('WHY THIS RUN: the tracker is due on its regular cadence.\n');
  });
});

describe('cadence command', () => {
  it('writes update-log, cadence.json and pulse.json from the artifacts and the decision', () => {
    const root = mkdtempSync(join(tmpdir(), 'pulse-'));
    const tracker = (slug: string, ai: unknown, log: unknown) => {
      mkdirSync(join(root, 'trackers', slug, 'data'), { recursive: true });
      writeFileSync(join(root, 'trackers', slug, 'tracker.json'), JSON.stringify({ slug, status: 'active', ai }));
      writeFileSync(join(root, 'trackers', slug, 'data', 'update-log.json'), JSON.stringify(log));
    };
    tracker('israel', policy(30, 60, 90), { lastRun: NOW.toISOString(), consecutiveQuietRuns: 2, sections: { events: { status: 'updated' } } });
    tracker('peru', policy(30, 60, 90), { lastRun: '2026-11-01T00:00:00Z', consecutiveQuietRuns: 2, sections: {} });
    mkdirSync(join(root, 'artifacts', 'tracker-israel'), { recursive: true });
    mkdirSync(join(root, 'public', '_metrics'), { recursive: true });
    const decFile = join(root, 'decision.json');
    writeFileSync(decFile, JSON.stringify(decision([{ slug: 'israel', action: 'due' }, { slug: 'peru', action: 'held' }])));
    const summary = join(root, 'summary.md');
    cmdCadence(['--decision', decFile, '--artifacts', join(root, 'artifacts'), '--now', NOW.toISOString(), '--summary', summary], root);

    const log = JSON.parse(readFileSync(join(root, 'trackers', 'israel', 'data', 'update-log.json'), 'utf8'));
    expect(log.consecutiveQuietRuns).toBe(0);
    const cad = JSON.parse(readFileSync(join(root, 'public', '_metrics', 'cadence.json'), 'utf8')) as CadenceFile;
    expect(cad.trackers.israel).toMatchObject({ step: 0, intervalDays: 30 });
    expect(cad.trackers.peru).toMatchObject({ step: 1, intervalDays: 60 });
    const audit = JSON.parse(readFileSync(join(root, 'public', '_metrics', 'pulse.json'), 'utf8'));
    expect(audit.nights[0]).toMatchObject({ due: ['israel'], ran: ['israel'] });
    expect(readFileSync(summary, 'utf8')).toMatch(/### Adaptive cadence[\s\S]*peru \| 90 d → 60 d/);
  });
});

describe('audit, alert and cap', () => {
  it('keeps the newest nights first, at most 60', () => {
    let a = appendAudit(null, decision([{ slug: 'israel', action: 'due' }]), ['israel']);
    for (let i = 0; i < 70; i++) a = appendAudit(a, decision([]), []);
    expect(a.nights).toHaveLength(60);
    expect(appendAudit(a, null, []).nights).toHaveLength(60);
  });

  it('the ops line names what was pulled and what the quota guard dropped', () => {
    const d = decision([{ slug: 'israel', action: 'due', score: 16 }, { slug: 'japan', action: 'due' }, { slug: 'peru', action: 'held' }]);
    const text = alertText(d, ['israel', 'gaza-war']);
    expect(text).toMatch(/^🫀 Activity pulse: 2 tracker\(s\) pulled forward/);
    expect(text).toMatch(/• israel \(score 16, last run 20 d ago\): Headline for israel/);
    expect(text).toMatch(/Dropped by the quota guard: japan/);
    expect(text).toMatch(/1 more held back by the cap/);
    expect(alertText(decision([{ slug: 'peru', action: 'shrink' }]), [])).toBe('');
    expect(alertText(null, null)).toBe('');
  });

  it('the cap comes from PULSE_MAX_PER_NIGHT, falling back to the default on junk', () => {
    const warn: string[] = [];
    expect(capFrom(undefined)).toBe(PULSE_MAX_PER_NIGHT_DEFAULT);
    expect(capFrom('')).toBe(PULSE_MAX_PER_NIGHT_DEFAULT);
    expect(capFrom('0')).toBe(0);
    expect(capFrom('3')).toBe(3);
    expect(capFrom('lots', (m) => warn.push(m))).toBe(PULSE_MAX_PER_NIGHT_DEFAULT);
    expect(warn[0]).toMatch(/::warning::/);
  });
});

describe('recentPulls (bounds the cooldown waiver)', () => {
  it('counts the nights of the cooldown window on which the pulse pulled a tracker and it ran', () => {
    const now = new Date('2026-12-20T14:00:00Z');
    const night = (at: string, ran: string[], contextOnly = false) =>
      ({ at, ran, due: ran, entries: [], windowDays: 3, cap: 8, thresholds: { due: 8, shrink: 4, cooldownDays: 7 }, scheduled: 0, ...(contextOnly ? { contextOnly } : {}) });
    const audit = {
      version: 1 as const,
      nights: [
        night('2026-12-19T14:00:00Z', ['israel', 'mexico']),
        night('2026-12-18T14:00:00Z', ['israel']),
        night('2026-12-18T20:00:00Z', ['japan'], true),
        night('2026-12-10T14:00:00Z', ['israel']),
      ],
    };
    const m = recentPulls(audit, now);
    expect(m.get('israel')).toBe(2);
    expect(m.get('mexico')).toBe(1);
    expect(m.has('japan')).toBe(false);
    expect(recentPulls(null, now).size).toBe(0);
  });
});

describe('loadTrackers: the cooldown counts from the last nightly, not the heavy scan', () => {
  it('reads lastNightlyRun, else the newest nightly metrics run capped at lastRun, else lastRun', () => {
    const root = mkdtempSync(join(tmpdir(), 'pulse-clock-'));
    const tracker = (slug: string, log: Record<string, unknown> | null) => {
      mkdirSync(join(root, 'trackers', slug, 'data'), { recursive: true });
      writeFileSync(join(root, 'trackers', slug, 'tracker.json'), JSON.stringify({ slug, status: 'active' }));
      if (log) writeFileSync(join(root, 'trackers', slug, 'data', 'update-log.json'), JSON.stringify(log));
    };
    // The heavy scan stamped lastRun yesterday; the nightly last came on 24 Nov.
    tracker('taiwan-conflict', { lastRun: '2026-12-17T18:38:00Z', lastNightlyRun: '2026-11-24T02:06:00Z' });
    // Written before the field existed: the nightly metrics run stands in.
    tracker('iran-conflict', { lastRun: '2026-12-18T12:28:00Z' });
    // Neither: lastRun, as before.
    tracker('peru', { lastRun: '2026-12-01T00:00:00Z' });
    tracker('never', null);
    mkdirSync(join(root, 'public', '_metrics', 'runs'), { recursive: true });
    writeFileSync(
      join(root, 'public', '_metrics', 'runs', '2026-11-24T23-54-00Z.json'),
      JSON.stringify({ pipeline: 'nightly', trackersResolved: ['iran-conflict'] }),
    );
    const by = new Map(loadTrackers(root).map((t) => [t.slug, t.lastRun]));
    expect(by.get('taiwan-conflict')).toBe('2026-11-24T02:06:00Z');
    expect(by.get('iran-conflict')).toBe('2026-11-24T23:54:00Z');
    expect(by.get('peru')).toBe('2026-12-01T00:00:00Z');
    expect(by.get('never')).toBeUndefined();
    // So a tracker the heavy scan touched yesterday is outside the cooldown.
    expect(daysSince(by.get('taiwan-conflict'), NOW)!).toBeGreaterThan(PULSE_COOLDOWN_DAYS);
    expect(daysSince('2026-12-17T18:38:00Z', NOW)!).toBeLessThan(PULSE_COOLDOWN_DAYS);
  });
});
