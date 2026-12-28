import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  SelfHealPanel, detectMinutes, isFailedOutcome, parseHeroFreshness, parseKpiContradictions,
  parseSelfHealFile, readerIncidentDetail, readerIncidentSubject, repairSearchUrl, restoreCutDetail, summarizeSelfHeal,
} from './SelfHealPanel';

const NOW = new Date('2026-12-19T18:00:00Z');

// The shape scripts/self-heal/watchdog.ts writes (SelfHealState, version 1).
const state = {
  version: 1,
  updatedAt: '2026-12-19T17:47:00Z',
  actions: [
    { at: '2026-12-19T09:47:00Z', kind: 'rerun', workflow: 'hourly-scan.yml', key: 'run:11', runId: 11, reason: 'transient failure at "Commit state": 502', outcome: 'ok' },
    { at: '2026-12-18T20:02:00Z', kind: 'repair', workflow: 'hourly-scan.yml', key: 'sig:abcdef0123', signature: 'hourly-scan.yml|scan|Commit state|x', reason: '3 failed runs', outcome: 'ok' },
    { at: '2026-12-17T08:00:00Z', kind: 'dispatch', workflow: 'light-scan.yml', key: 'stopped:light-scan.yml', reason: 'schedule stopped', outcome: 'HTTP 403' },
    { at: '2026-12-01T08:00:00Z', kind: 'dispatch', workflow: 'light-scan.yml', key: 'stopped:light-scan.yml', reason: 'old', outcome: 'ok' },
    { at: 'nonsense', kind: 'explode', workflow: 'x', key: 'k', reason: 'r' },
  ],
  problems: {
    'wf:update-data.yml': { since: '2026-12-19T15:47:00Z', detail: 'Nightly (update-data.yml) failing: 2 failed runs' },
    'out:videos': { since: '2026-12-19T12:47:00Z', detail: 'videos: no video record in 48 h' },
  },
  resolved: [
    { key: 'wf:hourly-scan.yml', since: '2026-12-18T18:46:00Z', at: '2026-12-19T10:46:00Z', detail: 'Heavy scan failing' },
    { key: 'out:deploy-lag', since: '2026-12-17T00:00:00Z', at: '2026-12-17T03:00:00Z', detail: 'old, outside nothing' },
  ],
  failures: {
    '1': { runId: 1, at: '2026-12-19T14:30:00Z', job: 'u', step: 's', error: 'e', signature: 'update-data.yml|u|s|e', transient: false, doNotRerun: false },
    '2': { runId: 2, at: '2026-12-19T15:10:00Z', job: 'u', step: 's', error: 'e', signature: 'update-data.yml|u|s|e', transient: false, doNotRerun: false },
    '3': { runId: 3, at: '2026-12-18T18:00:00Z', job: 'scan', step: 'c', error: 'e', signature: 'hourly-scan.yml|scan|c|e', transient: false, doNotRerun: false },
    '4': { runId: 4, at: '2026-12-10T18:00:00Z', job: 'scan', step: 'c', error: 'e', signature: 'hourly-scan.yml|scan|c|e', transient: false, doNotRerun: false },
  },
  gaveUp: {},
};

describe('parseSelfHealFile', () => {
  it('keeps well-formed entries and drops the rest', () => {
    const p = parseSelfHealFile(state)!;
    expect(p.actions).toHaveLength(4);
    expect(Object.keys(p.problems)).toEqual(['wf:update-data.yml', 'out:videos']);
    expect(p.resolved).toHaveLength(2);
    expect(Object.keys(p.failures)).toHaveLength(4);
  });

  it('is null for anything that is not the state (404 page, empty, wrong shape)', () => {
    expect(parseSelfHealFile(null)).toBeNull();
    expect(parseSelfHealFile('<html>')).toBeNull();
    expect(parseSelfHealFile({ actions: 'x', problems: {} })).toBeNull();
    expect(parseSelfHealFile({ actions: [] })).toBeNull();
  });
});

describe('summarizeSelfHeal', () => {
  const s = summarizeSelfHeal(parseSelfHealFile(state)!, NOW);

  it('counts open and closed incidents, oldest open first', () => {
    expect(s.open.map((r) => r.key)).toEqual(['out:videos', 'wf:update-data.yml']);
    expect(s.open[1].ageMin).toBe(133);
    expect(s.closed.map((r) => r.key)).toEqual(['wf:hourly-scan.yml', 'out:deploy-lag']);
    expect(s.closed[0].repairMin).toBe(16 * 60);
  });

  it('counts the actions of the window by kind, failed outcomes apart', () => {
    expect(s.actions).toHaveLength(3); // the 2026-12-01 dispatch is outside 14 days
    expect(s.actionCounts).toEqual({ rerun: { total: 1, failed: 0 }, dispatch: { total: 1, failed: 1 }, repair: { total: 1, failed: 0 } });
    expect(s.actions[0].kind).toBe('rerun');
  });

  it('time to detect: first failure of the workflow → incident opened, only for workflows', () => {
    expect(s.open[1].detectMin).toBe(77); // 14:30 → 15:47
    expect(s.open[0].detectMin).toBeNull(); // an output check has no failure to start from
    // A failure nine days earlier is another outage, not this one.
    expect(s.closed[0].detectMin).toBe(46);
    expect(s.medianDetectMin).toBe((46 + 77) / 2);
    expect(s.medianRepairMin).toBe((16 * 60 + 180) / 2);
  });

  it('flags a record the watchdog stopped writing', () => {
    expect(s.stale).toBe(false);
    expect(summarizeSelfHeal(parseSelfHealFile({ ...state, updatedAt: '2026-12-19T06:00:00Z' })!, NOW).stale).toBe(true);
  });
});

describe('helpers', () => {
  it('detectMinutes ignores other workflows and later failures', () => {
    const f = { a: { at: '2026-12-19T15:00:00Z', signature: 'other.yml|x' }, b: { at: '2026-12-19T16:00:00Z', signature: 'w.yml|x' } };
    expect(detectMinutes('wf:w.yml', '2026-12-19T15:30:00Z', f)).toBeNull();
    expect(detectMinutes('wf:other.yml', '2026-12-19T15:30:00Z', f)).toBe(30);
  });

  it('isFailedOutcome: ok and dry-run are not failures, an API error is', () => {
    expect(isFailedOutcome('ok')).toBe(false);
    expect(isFailedOutcome('dry-run')).toBe(false);
    expect(isFailedOutcome(undefined)).toBe(false);
    expect(isFailedOutcome('no token')).toBe(true);
  });

  it('repairSearchUrl links the signature id that the PR and issue titles carry', () => {
    expect(repairSearchUrl({ kind: 'repair', key: 'sig:abcdef0123' }))
      .toBe('https://github.com/ArtemioPadilla/watchboard/issues?q=%22abcdef0123%22%20in%3Atitle');
    expect(repairSearchUrl({ kind: 'rerun', key: 'run:1' })).toBeNull();
    expect(repairSearchUrl({ kind: 'repair', key: 'sig:"><script>' })).toBeNull();
  });

  it('parses the monitor files of #661 and rejects anything else', () => {
    const hero = parseHeroFreshness({ version: 1, generatedAt: '2026-12-19T18:14:33Z', maxLagDays: 7, trackersChecked: 83, staleCount: 70, stale: [], undated: ['a', 'b'], trackers: [], political: [{}] });
    expect(hero).toMatchObject({ trackersChecked: 83, staleCount: 70, maxLagDays: 7 });
    expect(hero!.undated).toEqual(['a', 'b']);
    expect(parseHeroFreshness({ generatedAt: 'x' })).toBeNull();
    const kpi = parseKpiContradictions({
      version: 1, generatedAt: '2026-12-19T18:14:33Z', windowDays: 45, trackersChecked: 83, kpisChecked: 1077, count: 1,
      contradictions: [{ tracker: 't', kpiId: 'k', label: 'Rate', value: '6.50%', eventFigures: ['6.25%'], event: { id: 'e', date: '2026-11-05', title: 'Cut' } }, { bad: true }],
    });
    expect(kpi!.count).toBe(1);
    expect(kpi!.contradictions).toHaveLength(1);
    expect(parseKpiContradictions([])).toBeNull();
  });
});

describe('readerIncidentDetail', () => {
  it('says the quota window in words and leaves the rest', () => {
    expect(readerIncidentDetail('window seven_day · resets')).toBe('seven-day window · resets');
    expect(readerIncidentDetail('heavy-queue: 56 candidates')).toBe('breaking queue: 56 candidates');
    expect(readerIncidentSubject('heavy-queue')).toBe('breaking queue');
    expect(readerIncidentSubject('update-data.yml')).toBe('update-data.yml');
  });

  it('completes a line the watchdog cut, from the failure error still in the file', () => {
    const full = 'Claude Max quota REJECTED: below the warning band (no figure reported) · window seven_day · resets 2026-12-28 02:00 UTC · overage rejected — this session was cut off by the plan limit';
    const cut = `Quota reading: ${full.slice(0, 160)}`;
    expect(restoreCutDetail(cut, [full])).toBe(`Quota reading: ${full}`);
    expect(restoreCutDetail('already whole.', [full])).toBe('already whole.');
  });
});

describe('SelfHealPanel', () => {
  it('without any file it says "no data yet", never zeros', () => {
    const html = renderToStaticMarkup(createElement(SelfHealPanel, { data: null, hero: null, kpi: null, now: NOW }));
    expect(html).toContain('data-testid="self-heal-panel"');
    expect(html).toMatch(/No data yet/);
    expect(html).toContain('no data yet (hero-freshness.json)');
    expect(html).toContain('no data yet (kpi-contradictions.json)');
    expect(html).not.toContain('Open incidents');
  });

  it('renders incidents, actions with the repair link, and the monitors', () => {
    const html = renderToStaticMarkup(createElement(SelfHealPanel, {
      data: parseSelfHealFile(state), now: NOW,
      hero: parseHeroFreshness({ generatedAt: '2026-12-19T18:14:33Z', maxLagDays: 7, trackersChecked: 83, staleCount: 70, undated: [], political: [] }),
      kpi: parseKpiContradictions({ generatedAt: '2026-12-19T18:14:33Z', windowDays: 45, trackersChecked: 83, kpisChecked: 1077, count: 0, contradictions: [] }),
    }));
    expect(html).toContain('data-incident="wf:update-data.yml" data-state="open"');
    expect(html).toContain('data-incident="wf:hourly-scan.yml" data-state="closed"');
    expect((html.match(/data-action="/g) ?? []).length).toBe(3);
    expect(html).toContain('failed: HTTP 403');
    expect(html).toContain('issues?q=%22abcdef0123%22%20in%3Atitle');
    expect(html).toContain('70 / 83');
    expect(html).toMatch(/<th scope="col"[^>]*>Time to detect<\/th>/);
    expect(html).toContain('<caption class="sr-only">');
    // The file changes only with the state: its time is the last change, not the last run (round 2, #6).
    expect(html).toContain('Last state change 2026-12-19 17:47 UTC');
    expect(html).not.toContain('Updated 2026-12-19');
  });
});
