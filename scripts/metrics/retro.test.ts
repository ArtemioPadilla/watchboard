import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  collectIncidents,
  compareGoals,
  computeRetro,
  lastCompleteWeek,
  parseWeekId,
  postmortemPath,
  postmortemStub,
  previousWeek,
  retroMarkdown,
  retroMessage,
  TARGETS,
  type RetroFile,
  type RetroInputs,
  type WeekNumbers,
} from './retro';

const FIX = join(__dirname, 'fixtures', 'retro');
const fx = <T>(name: string): T => JSON.parse(readFileSync(join(FIX, name), 'utf8')) as T;

const W51 = parseWeekId('2026-W51');

function inputs(over: Partial<RetroInputs> = {}): RetroInputs {
  return {
    week: W51,
    selfHeal: [fx('self-heal-early.json'), fx('self-heal-late.json')],
    triage: fx('triage.json'),
    social: [
      { publishedAt: '2026-12-15T08:00:00Z', platform: 'bluesky', utmClicks: 3 },
      { publishedAt: '2026-12-16T08:00:00Z', utmClicks: 1 },
      { publishedAt: '2026-12-10T08:00:00Z', platform: 'bluesky', utmClicks: 9 },
    ],
    engagement: [
      { channel: 'bluesky', kind: 'breaking', week: '2026-W51', posts: 5, interactions: 4 },
      { channel: 'bluesky', kind: 'digest', week: '2026-W51', posts: 2, interactions: 1 },
      { channel: 'bluesky', kind: 'breaking', week: '2026-W50', posts: 5, interactions: 2 },
    ],
    monitors: {
      current: {
        heroFreshness: { trackersChecked: 80, staleCount: 60, political: [{ slug: 'israel-palestine', name: 'Benjamin Netanyahu', office: 'prime minister', rule: 'ousted' }] },
        kpiContradictions: { count: 1, contradictions: [{ tracker: 'sheinbaum-presidency', kpiId: 'banxico-rate', label: 'Banxico Policy Rate', value: '6.50%' }] },
        happenings: { duplicateShare: 0.0781, recent: { unlinkedSameFactShare: 0.0381 } },
      },
      previous: {
        heroFreshness: { trackersChecked: 80, staleCount: 70, political: [] },
        kpiContradictions: { count: 0, contradictions: [] },
        happenings: { duplicateShare: 0.09, recent: { unlinkedSameFactShare: 0.05 } },
      },
    },
    freshness: fx('freshness.json'),
    quota: fx('quota.json'),
    esHeroes: { done: 70, total: 100 },
    previousRetro: { current: { esHeroes: { done: 60, total: 100, share: 0.6 } } } as unknown as RetroFile,
    ...over,
  };
}

describe('weeks', () => {
  it('on a Monday, the last complete week is the one that just ended', () => {
    expect(lastCompleteWeek(Date.parse('2026-12-21T13:29:00Z'))).toEqual(W51);
    expect(W51).toEqual({ id: '2026-W51', start: '2026-12-14T00:00:00.000Z', end: '2026-12-21T00:00:00.000Z' });
    expect(previousWeek(W51).id).toBe('2026-W50');
  });

  it('reads ISO week ids, including week 1 that starts in December', () => {
    expect(parseWeekId('2026-W01').start).toBe('2025-12-29T00:00:00.000Z');
    expect(() => parseWeekId('2026-51')).toThrow();
    expect(() => parseWeekId('2026-W60')).toThrow();
  });
});

describe('collectIncidents', () => {
  const incidents = collectIncidents(inputs().selfHeal, W51.end);
  const byKey = new Map(incidents.map((i) => [i.key, i]));

  it('keeps problems the watchdog has already dropped, from earlier versions of its state', () => {
    expect([...byKey.keys()].sort()).toEqual(['out:videos', 'wf:hourly-scan.yml', 'wf:metrics-daily.yml']);
  });

  it('measures detection from the first failed run it analysed (within 3 days), and the duration', () => {
    const heavy = byKey.get('wf:hourly-scan.yml')!;
    expect(heavy.firstFailureAt).toBe('2026-12-15T18:05:00Z');
    expect(heavy.detectMin).toBe(41);
    expect(heavy.durationMin).toBe(2 * 1440 + 8 * 60 + 1);
    expect(heavy.healing).toBe('self-healed');
    expect(heavy.actions.map((a) => a.kind)).toEqual(['rerun', 'repair']);
  });

  it('tells a recovery without action from a self-heal, and leaves stalls without a detection time', () => {
    const videos = byKey.get('out:videos')!;
    expect(videos.healing).toBe('recovered');
    expect(videos.detectMin).toBeNull();
    const metrics = byKey.get('wf:metrics-daily.yml')!;
    expect(metrics.healing).toBe('open');
    expect(metrics.resolvedAt).toBeNull();
    expect(metrics.actions.map((a) => a.kind)).toEqual(['dispatch']);
  });
});

describe('computeRetro', () => {
  const r = computeRetro(inputs(), '2026-12-21T13:30:00.000Z');

  it('counts incidents, healing and watcher actions for the week', () => {
    expect(r.current).toMatchObject({
      week: '2026-W51',
      incidents: 3,
      detectMedianMin: 41,
      detectMaxMin: 41,
      selfHealed: 1,
      recovered: 1,
      openAtEnd: 1,
      watcherActions: { rerun: 1, repair: 1, dispatch: 1 },
    });
    expect(r.previous.incidents).toBe(0);
    expect(r.selfHealed.map((x) => x.key)).toEqual(['wf:hourly-scan.yml']);
  });

  it('counts alerts sent, held, filed under another tracker and dropped by the heavy triage', () => {
    expect(r.current.alerts).toEqual({ sent: 3, held: 2, wrongTracker: 1, notUsed: 1, wrongTrackerShare: 0.3333 });
    expect(r.previous.alerts).toEqual({ sent: 1, held: 0, wrongTracker: 1, notUsed: 0, wrongTrackerShare: 1 });
  });

  it('counts posts, UTM clicks and interactions of the week only', () => {
    expect(r.current.social).toEqual({ posts: 2, byPlatform: { bluesky: 1, x: 1 }, utmClicks: 4, interactions: 5 });
    expect(r.previous.social).toEqual({ posts: 1, byPlatform: { bluesky: 1 }, utmClicks: 9, interactions: 2 });
  });

  it('reads monitors as of the end of each week and KPI staleness from the last point inside it', () => {
    expect(r.current.kpiStaleShare).toBe(0.82);
    expect(r.current.kpiStaleDate).toBe('2026-12-20');
    expect(r.previous.kpiStaleShare).toBe(0.935);
    expect(r.current.staleHeroes).toEqual({ stale: 60, checked: 80, share: 0.75 });
    expect(r.current.duplicateShare).toBe(0.0381);
    expect(r.current.kpiContradictions).toBe(1);
    expect(r.current.politicalFlags).toBe(1);
    expect(r.current.quota).toEqual({ worstLevel: 'warn', maxUtilization: 0.86, readings: 2 });
    expect(r.previous.quota).toEqual({ worstLevel: 'ok', maxUtilization: null, readings: 1 });
  });

  it("takes last week's Spanish heroes from last week's retro", () => {
    expect(r.current.esHeroes).toEqual({ done: 70, total: 100, share: 0.7 });
    expect(r.previous.esHeroes).toEqual({ done: 60, total: 100, share: 0.6 });
    expect(computeRetro(inputs({ previousRetro: null }), 'x').previous.esHeroes).toBeNull();
  });

  it('compares each goal with its target and with last week', () => {
    const g = Object.fromEntries(r.goals.map((x) => [x.id, x]));
    expect(g.detect).toMatchObject({ value: 41, previous: null, met: true, trend: null });
    expect(g.kpiStale).toMatchObject({ value: 0.82, previous: 0.935, target: 0.5, met: false, trend: 'better' });
    expect(g.staleHeroes).toMatchObject({ value: 0.75, previous: 0.875, met: false, trend: 'better' });
    expect(g.duplicates).toMatchObject({ value: 0.0381, previous: 0.05, met: false, trend: 'better' });
    expect(g.wrongTracker).toMatchObject({ value: 0.3333, previous: 1, met: false, trend: 'better' });
    expect(g.esHeroes).toMatchObject({ value: 0.7, previous: 0.6, met: false, trend: 'better' });
    expect(r.goals.map((x) => x.id)).toEqual(Object.keys(TARGETS));
  });

  it('lists what waits on a decision: open incidents, repair proposals, contradictions, political roles', () => {
    expect(r.waiting.map((w) => w.kind)).toEqual(['incident', 'repair', 'kpi-contradiction', 'political-role']);
  });

  it('says n/d rather than 0 when a source is missing', () => {
    const empty = computeRetro(
      inputs({ selfHeal: [], triage: [], social: [], engagement: [], monitors: { current: {}, previous: {} }, freshness: null, quota: null, esHeroes: null, previousRetro: null }),
      'x',
    );
    expect(empty.current).toMatchObject({ incidents: 0, detectMedianMin: null, kpiStaleShare: null, staleHeroes: null, duplicateShare: null, kpiContradictions: null, esHeroes: null, quota: null });
    expect(empty.current.alerts.wrongTrackerShare).toBeNull();
    expect(empty.current.social.interactions).toBeNull();
    expect(empty.goals.every((g) => g.met === null)).toBe(true);
    expect(retroMessage(empty)).toContain('n/d');
  });
});

describe('compareGoals', () => {
  const base = { alerts: { wrongTrackerShare: null }, staleHeroes: null, esHeroes: null } as unknown as WeekNumbers;
  it('uses the freshness alarm threshold for KPIs and the direction of each goal', () => {
    const goals = compareGoals({ ...base, kpiStaleShare: 0.4, detectMedianMin: 200, duplicateShare: 0.015 }, { ...base, kpiStaleShare: 0.4, detectMedianMin: 100, duplicateShare: 0.01 }, 0.3);
    const g = Object.fromEntries(goals.map((x) => [x.id, x]));
    expect(g.kpiStale).toMatchObject({ target: 0.3, met: false, trend: 'same' });
    expect(g.detect).toMatchObject({ met: false, trend: 'worse' });
    expect(g.duplicates).toMatchObject({ met: true, trend: 'worse' });
  });
});

describe('text', () => {
  const r = computeRetro(inputs(), '2026-12-21T13:30:00.000Z');

  it('the ops message says what healed, what waits and the goals, within Telegram limits', () => {
    const m = retroMessage(r);
    expect(m).toContain('2026-W51');
    expect(m).toContain('Se arregló solo (1)');
    expect(m).toContain('Espera una decisión (4)');
    expect(m).toContain('KPIs con más de 30 días: 82.0 % · 93.5 %');
    expect(m.length).toBeLessThanOrEqual(3800);
    expect(retroMessage(r, 200).length).toBeLessThanOrEqual(200);
  });

  it('the markdown has the goals table and one row per incident', () => {
    const md = retroMarkdown(r);
    expect(md).toContain('| Meta | Esta semana | Anterior | Meta | Cumple | Tendencia |');
    expect(md.match(/\| self-healed \||\| recovered \||\| open \|/g)).toHaveLength(3);
  });

  it('postmortem stubs name the incident and leave TODOs where the record has no answer', () => {
    const heavy = r.incidents.find((x) => x.key === 'wf:hourly-scan.yml')!;
    expect(postmortemPath(heavy)).toBe('docs/incidents/2026-12-15-wf-hourly-scan.md');
    const stub = postmortemStub(heavy, r.week.id);
    expect(stub).toContain('Time to detect: 41 min');
    expect(stub).toContain('Test added: TODO');
    expect(stub).toContain('2026-12-17T20:02:00Z: repair hourly-scan.yml');
    const metrics = r.incidents.find((x) => x.key === 'wf:metrics-daily.yml')!;
    expect(postmortemStub(metrics, r.week.id)).toContain('unknown (TODO');
  });
});
