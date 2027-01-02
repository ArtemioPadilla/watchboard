import { describe, it, expect } from 'vitest';
import {
  agreesWithHeavy,
  buildRequest,
  heavyVerdicts,
  lightCandidatesInWindow,
  lightRoute,
  mergeDay,
  parseAnswer,
  policyB,
  shadowWindow,
  stopBefore,
  summarize,
  type ShadowFile,
  type ShadowRow,
  type TriageEntry,
} from './decider-shadow';

const light = (ts: string, url: string, decision: string, tracker: string | null = null): TriageEntry => ({
  timestamp: ts,
  candidate: { title: `t ${url}`, url, matchedTracker: tracker },
  decision,
  scanType: 'light',
});

describe('policy B', () => {
  it('never touches a keyword alert, even when the model would discard it', () => {
    expect(policyB({ decision: 'alert', tracker: 'yemen-conflict' }, { route: 'discard', tracker: null })).toEqual({ decision: 'alert', tracker: 'yemen-conflict' });
  });
  it('never creates an alert: a model "alert" on a keyword queue is a queue', () => {
    expect(policyB({ decision: 'queue', tracker: 'iran' }, { route: 'alert', tracker: 'iran-conflict' })).toEqual({ decision: 'queue', tracker: 'iran-conflict' });
  });
  it('drops a keyword queue the model discards or puts under "none"', () => {
    expect(policyB({ decision: 'queue', tracker: 'world-cup-2026' }, { route: 'discard', tracker: 'world-cup-2026' }).decision).toBe('discard');
    expect(policyB({ decision: 'queue', tracker: 'world-cup-2026' }, { route: 'queue', tracker: null }).decision).toBe('discard');
  });
  it('rescues a keyword discard the model queues', () => {
    expect(policyB({ decision: 'discard', tracker: '' }, { route: 'queue', tracker: 'sudan-conflict' })).toEqual({ decision: 'queue', tracker: 'sudan-conflict' });
  });
  it('keeps the keyword decision when there is no model answer', () => {
    expect(policyB({ decision: 'queue', tracker: 'iran' }, null)).toEqual({ decision: 'queue', tracker: 'iran' });
  });
});

describe('triage log reading', () => {
  it('maps the light scan log values to routes', () => {
    expect([lightRoute('update'), lightRoute('defer'), lightRoute('discard')]).toEqual(['alert', 'queue', 'discard']);
  });
  it('keeps light entries inside (from, to], once per URL', () => {
    const e = [
      light('2026-12-10T00:00:00Z', 'a', 'defer'),
      light('2026-12-10T01:00:00Z', 'b', 'defer'),
      light('2026-12-10T01:30:00Z', 'b', 'discard'),
      { ...light('2026-12-10T01:00:00Z', 'c', 'discard'), scanType: 'heavy' },
      light('2026-12-10T03:00:00Z', 'd', 'defer'),
    ];
    const got = lightCandidatesInWindow(e, new Date('2026-12-10T00:00:00Z'), new Date('2026-12-10T02:00:00Z'));
    expect(got.map((x) => x.candidate.url)).toEqual(['b']);
  });
  it('reads the heavy verdict per URL, the latest entry winning', () => {
    const h = (url: string, decision: string, tracker: string | null) => ({ ...light('2026-12-10T00:00:00Z', url, decision, tracker), scanType: 'heavy' });
    const v = heavyVerdicts([h('a', 'discard', null), h('a', 'update', 'iran-conflict'), h('b', 'defer', null)]);
    expect(v.get('a')).toEqual({ decision: 'actionable', tracker: 'iran-conflict' });
    expect(v.get('b')).toEqual({ decision: 'discard', tracker: '' });
  });
});

describe('window', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  it('starts 30 h back on the first run and lags 8 h', () => {
    const w = shadowWindow(null, now);
    expect(w.from.toISOString()).toBe('2026-12-10T06:00:00.000Z');
    expect(w.to.toISOString()).toBe('2026-12-11T04:00:00.000Z');
  });
  it('continues from the previous window, never further back than the 7 days the triage log holds', () => {
    expect(shadowWindow('2026-12-11T01:00:00.000Z', now).from.toISOString()).toBe('2026-12-11T01:00:00.000Z');
    expect(shadowWindow('2026-12-01T00:00:00.000Z', now).from.toISOString()).toBe('2026-12-04T12:00:00.000Z');
  });
  it('loses nothing when runs are skipped: 30 Dec 2026, last window 50 h old', () => {
    const last = '2026-12-28T15:31:19.559Z';
    expect(shadowWindow(last, new Date('2026-12-30T21:47:00Z')).from.toISOString()).toBe(last);
  });
  it('stops at the maximum or when its time is spent, never inside a group with one timestamp', () => {
    const c = ['01', '02', '02', '03'].map((s, i) => light(`2026-12-28T00:00:${s}.000Z`, `u${i}`, 'discard'));
    expect(stopBefore(c, 1, 0, 1, 1000)).toBe(true);
    expect(stopBefore(c, 1, 0, 2, 1000)).toBe(false);
    expect(stopBefore(c, 2, 0, 2, 1000)).toBe(false); // same instant as the one before
    expect(stopBefore(c, 3, 0, 2, 1000)).toBe(true);
    expect(stopBefore(c, 1, 1000, 600, 1000)).toBe(true);
    expect(stopBefore(c, 0, 5000, 600, 1000)).toBe(false); // always asks one, so it advances
  });
  it('is empty, not backwards, when a run comes inside the lag', () => {
    const w = shadowWindow('2026-12-11T05:00:00.000Z', now);
    expect(w.to.getTime()).toBe(w.from.getTime());
  });
});

describe('request and answer', () => {
  const trackers = new Map([['sudan-conflict', { slug: 'sudan-conflict', name: 'Sudan Conflict', tags: ['RSF', 'SAF'], searchContext: 'Sudan war' }]]);
  it('asks the route, and the tracker over the known shortlist plus "none"', () => {
    const r = buildRequest({ title: 'RSF shell El Fasher', source: 'reuters.com', sourceTier: 2 }, ['sudan-conflict', 'unknown-slug'], trackers) as any;
    expect(Object.keys(r.questions)).toEqual(['route', 'tracker']);
    expect(Object.keys(r.questions.tracker.criteria)).toEqual(['sudan-conflict', 'none']);
    expect(r.state.headline).toBe('RSF shell El Fasher');
  });
  it('asks only the route when the shortlist is empty', () => {
    expect(Object.keys((buildRequest({ title: 'x' }, [], trackers) as any).questions)).toEqual(['route']);
  });
  it('parses a response and refuses a malformed one', () => {
    expect(parseAnswer({ answers: { route: { choice: 'queue', probabilities: { queue: 0.7 } }, tracker: { choice: 'none' } } })).toMatchObject({ route: 'queue', tracker: null });
    expect(() => parseAnswer({ answers: {} })).toThrow();
  });
});

describe('summary', () => {
  const row = (kw: ShadowRow['kw'], b: ShadowRow['b'], heavy: ShadowRow['heavy'] = null, title = 't'): ShadowRow => ({
    at: '2026-12-10T00:00:00Z', url: title, title, source: '', kw, shortlist: ['x'], model: { route: 'queue', tracker: b.tracker || null }, b, heavy, ms: 1500,
  });
  it('compares both decisions with the heavy scan and counts the drops it confirms', () => {
    const s = summarize([
      row({ decision: 'queue', tracker: 'world-cup-2026' }, { decision: 'discard', tracker: '' }, { decision: 'discard', tracker: '' }),
      row({ decision: 'queue', tracker: 'iran' }, { decision: 'discard', tracker: '' }, { decision: 'actionable', tracker: 'iran' }),
      row({ decision: 'queue', tracker: 'iran' }, { decision: 'queue', tracker: 'iran-conflict' }, { decision: 'actionable', tracker: 'iran-conflict' }),
      row({ decision: 'discard', tracker: '' }, { decision: 'queue', tracker: 'sudan-conflict' }, null, 'RSF shell El Fasher'),
    ]);
    expect(s.vsHeavy).toEqual({ n: 3, kwRight: 1, bRight: 2, droppedHeavyAgreed: 1, droppedHeavyDisagreed: 1 });
    expect(s.transitions).toEqual({ 'queue→discard': 2, 'queue→queue': 1, 'discard→queue': 1 });
    expect(s.rescued).toEqual([{ title: 'RSF shell El Fasher', url: 'RSF shell El Fasher', tracker: 'sudan-conflict' }]);
  });
  it('agreement needs the same tracker when actionable', () => {
    expect(agreesWithHeavy({ decision: 'queue', tracker: 'iran' }, { decision: 'actionable', tracker: 'iran-conflict' })).toBe(false);
    expect(agreesWithHeavy({ decision: 'discard', tracker: '' }, { decision: 'discard', tracker: '' })).toBe(true);
  });
  it('merges runs of the same day and keeps 30 days', () => {
    let f: ShadowFile = { version: 1, model: 'm', revision: 'r', lastWindowEnd: null, days: {} };
    for (let d = 1; d <= 31; d++) f = mergeDay(f, `2026-11-${String(d).padStart(2, '0')}`, summarize([]), `w${d}`);
    expect(Object.keys(f.days)).toHaveLength(30);
    expect(f.days['2026-11-01']).toBeUndefined();
    const one = summarize([row({ decision: 'queue', tracker: 'a' }, { decision: 'discard', tracker: '' })]);
    f = mergeDay(mergeDay(f, '2026-12-01', one, 'x'), '2026-12-01', one, 'y');
    expect(f.days['2026-12-01'].runs).toBe(2);
    expect(f.days['2026-12-01'].transitions['queue→discard']).toBe(2);
    expect(f.lastWindowEnd).toBe('y');
  });
});
