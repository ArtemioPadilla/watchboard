import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Candidate } from '../hourly-types';
import { evaluateGate } from '../../src/lib/decider-gate';
import { lightAlertedUrls, planPrefilter, PREFILTER_REASON, verdict, type PrefilterRow } from './prefilter-plan';
import { gateVerdict, runPrefilter } from './prefilter';

const MODEL = 'StrandsAgents/strands-decider-E2B-gemma4-v2-2611';
const REV = 'eca68159a790d1e7ff93559d166dc3fbe24d5975';

const cand = (title: string, url = `https://example.com/${encodeURIComponent(title)}`): Candidate => ({
  title, url, source: 'reuters', timestamp: '2026-12-14T00:00:00Z', matchedTracker: null, feedOrigin: 'rss', sourceTier: 2,
});
const row = (over: Partial<PrefilterRow>): PrefilterRow => ({
  candidate: cand('t'),
  kw: { decision: 'queue', tracker: 'world-cup-2026' },
  lightAlerted: false,
  shortlist: ['world-cup-2026'],
  model: { route: 'discard', tracker: null },
  ...over,
});

describe('verdict: what the prefilter may drop', () => {
  it('drops a keyword queue that policy B discards', () => {
    expect(verdict(row({})).drop).toBe(true);
    expect(verdict(row({ model: { route: 'queue', tracker: null } })).drop).toBe(true);
    expect(verdict(row({ model: { route: 'discard', tracker: 'world-cup-2026' } })).drop).toBe(true);
  });
  it('never drops a keyword alert, even when the model discards it', () => {
    expect(verdict(row({ kw: { decision: 'alert', tracker: 'sudan-conflict' } }))).toMatchObject({ drop: false, why: 'keyword alert' });
  });
  it('never drops what the light scan alerted', () => {
    expect(verdict(row({ lightAlerted: true }))).toMatchObject({ drop: false, why: 'the light scan alerted it' });
  });
  it('leaves keyword discards alone: the shadow has no evidence on them', () => {
    expect(verdict(row({ kw: { decision: 'discard', tracker: '' } })).drop).toBe(false);
  });
  it('keeps breaking news no shortlisted tracker covers: only the triage can make it a new tracker', () => {
    expect(verdict(row({ model: { route: 'alert', tracker: null } }))).toMatchObject({ drop: false });
    expect(verdict(row({ model: { route: 'alert', tracker: 'world-cup-2026' } })).drop).toBe(false);
  });
  it('keeps a candidate the model was not asked about, or routed to a tracker', () => {
    expect(verdict(row({ model: null })).drop).toBe(false);
    expect(verdict(row({ model: { route: 'queue', tracker: 'mars-missions' } })).drop).toBe(false);
  });
});

describe('planPrefilter', () => {
  const rows = [
    row({ candidate: cand('a') }),
    row({ candidate: cand('b'), kw: { decision: 'alert', tracker: 'x' } }),
    row({ candidate: cand('c'), model: { route: 'queue', tracker: 'world-cup-2026' } }),
    row({ candidate: cand('d'), lightAlerted: true }),
  ];
  it('gate open: drops only the eligible discard, keeping the order of the rest', () => {
    const p = planPrefilter(rows, { gateOpen: true, failures: 0 });
    expect(p.mode).toBe('enforce');
    expect(p.drop.map((d) => d.row.candidate.title)).toEqual(['a']);
    expect(p.keep.map((c) => c.title)).toEqual(['b', 'c', 'd']);
  });
  it('gate closed: keeps everything and reports what it would drop', () => {
    const p = planPrefilter(rows, { gateOpen: false, failures: 0 });
    expect(p).toMatchObject({ mode: 'shadow', drop: [] });
    expect(p.keep).toHaveLength(4);
    expect(p.wouldDrop.map((d) => d.row.candidate.title)).toEqual(['a']);
  });
  it('any model failure: keeps everything, even with the gate open', () => {
    const p = planPrefilter(rows, { gateOpen: true, failures: 1 });
    expect(p).toMatchObject({ mode: 'fallback', drop: [], wouldDrop: [] });
    expect(p.keep).toHaveLength(4);
  });
});

describe('lightAlertedUrls', () => {
  it('takes pending entries at the alert threshold and light `update` log entries', () => {
    const s = lightAlertedUrls(
      [{ candidate: { url: 'p-high' }, score: 0.9 }, { candidate: { url: 'p-low' }, score: 0.4 }],
      [
        { candidate: { url: 'l-up' }, decision: 'update', scanType: 'light' },
        { candidate: { url: 'h-up' }, decision: 'update', scanType: 'heavy' },
        { candidate: { url: 'l-def' }, decision: 'defer', scanType: 'light' },
      ],
      0.85,
    );
    expect([...s].sort()).toEqual(['l-up', 'p-high']);
  });
});

// ── The script end to end, in-process, with a fake model server ─────────

const TRACKERS = [
  { slug: 'sudan-conflict', name: 'Sudan Conflict', status: 'active', tags: ['Sudan', 'RSF', 'Khartoum', 'El Fasher', 'Darfur'], ai: { searchContext: 'Sudan civil war between the SAF and the Rapid Support Forces' } },
  { slug: 'world-cup-2026', name: 'World Cup 2026', status: 'active', tags: ['FIFA', 'World Cup', 'football', 'stadium'], ai: { searchContext: 'FIFA World Cup 2026 in the US, Mexico and Canada' } },
  { slug: 'mars-missions', name: 'Mars Missions', status: 'active', tags: ['Mars', 'rover', 'Perseverance', 'NASA'], ai: { searchContext: 'robotic missions to Mars' } },
];
// Keyword routes (checked by the first test below): alert, queue ×4, discard.
const CANDIDATES = [
  cand('RSF drone strike kills 40 in El Fasher, Sudan'),
  cand('World Cup stadium ticket prices soar for FIFA fans'),
  cand('Perseverance rover finds new rock on Mars'),
  cand('Sudan Darfur aid convoy reaches Khartoum'),
  cand('Sudan RSF talks resume in Jeddah', 'https://example.com/alerted-by-light'),
  cand('Stock markets rally on tech earnings'),
];

/** Days of shadow data: open (7 good days) or closed (2). */
function shadow(days: number) {
  const d: Record<string, unknown> = {};
  for (let i = 0; i < days; i++) d[`2026-12-0${i + 1}`] = { vsHeavy: { n: 40, kwRight: 12, bRight: 20, droppedHeavyAgreed: 10, droppedHeavyDisagreed: 0 } };
  return { version: 1, model: MODEL, revision: REV, lastWindowEnd: null, days: d };
}

/** A fake /v1/systemone: discards football, routes the rest to its first tracker option. */
function server(fail = false) {
  const asked: string[] = [];
  const fetchImpl = (async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    asked.push(body.state.headline);
    if (fail) return new Response('boom', { status: 500 });
    const football = /World Cup/.test(body.state.headline);
    const first = Object.keys(body.questions.tracker?.criteria ?? {})[0] ?? 'none';
    return new Response(
      JSON.stringify({
        answers: {
          route: { choice: football ? 'discard' : 'queue', probabilities: { alert: 0.05, queue: football ? 0.1 : 0.8, discard: football ? 0.85 : 0.15 } },
          tracker: { choice: football ? 'none' : first, confidence: 0.7 },
        },
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  return { asked, fetchImpl };
}

describe('runPrefilter', () => {
  let dir: string;
  let paths: { candidatesPath: string; shadowFile: string; heavyTriageFile: string; pendingFile: string; triageLogFile: string };
  const env = { DECIDER_URL: 'http://127.0.0.1:8011', DECIDER_MODEL: MODEL, DECIDER_REVISION: REV, DECIDER_SERVE_OUTCOME: 'success' };
  const run = (over: Record<string, unknown> = {}, srv = server()) =>
    runPrefilter({ ...paths, env, trackers: TRACKERS, ask: { fetchImpl: srv.fetchImpl, sleep: async () => {} }, log: () => {}, ...over });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'prefilter-'));
    paths = {
      candidatesPath: join(dir, 'hourly-candidates.json'),
      shadowFile: join(dir, 'decider-shadow.json'),
      heavyTriageFile: join(dir, 'heavy-triage.json'),
      pendingFile: join(dir, 'pending-candidates.json'),
      triageLogFile: join(dir, 'triage-log.json'),
    };
    writeFileSync(paths.candidatesPath, JSON.stringify(CANDIDATES));
    writeFileSync(paths.shadowFile, JSON.stringify(shadow(7)));
    writeFileSync(paths.pendingFile, JSON.stringify({ version: 1, entries: [] }));
    writeFileSync(
      paths.triageLogFile,
      JSON.stringify({ version: 1, lastPruned: '', entries: [{ timestamp: '2026-12-14T00:00:00Z', candidate: { url: 'https://example.com/alerted-by-light' }, decision: 'update', scanType: 'light' }] }),
    );
  });
  const candidatesNow = () => JSON.parse(readFileSync(paths.candidatesPath, 'utf8')) as Candidate[];

  it('the fixture is open-gate evidence', () => {
    expect(evaluateGate(shadow(7), { model: MODEL, revision: REV }).open).toBe(true);
    expect(evaluateGate(shadow(2)).open).toBe(false);
  });

  it('gate open: asks only the keyword-queued, unalerted candidates and drops the one policy B discards', async () => {
    const srv = server();
    const r = await run({}, srv);
    expect(srv.asked).toEqual([
      'World Cup stadium ticket prices soar for FIFA fans',
      'Perseverance rover finds new rock on Mars',
      'Sudan Darfur aid convoy reaches Khartoum',
    ]);
    expect(r).toMatchObject({ mode: 'enforce', dropped: 1, remaining: 5, recorded: 1 });
    expect(candidatesNow().map((c) => c.title)).not.toContain('World Cup stadium ticket prices soar for FIFA fans');
    // The alert, the light-alerted story and the keyword discard all still go to the triage.
    expect(candidatesNow().map((c) => c.title)).toEqual([
      'RSF drone strike kills 40 in El Fasher, Sudan',
      'Perseverance rover finds new rock on Mars',
      'Sudan Darfur aid convoy reaches Khartoum',
      'Sudan RSF talks resume in Jeddah',
      'Stock markets rally on tech earnings',
    ]);
    const log = JSON.parse(readFileSync(paths.heavyTriageFile, 'utf8'));
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0]).toMatchObject({
      decision: 'discard', reason: PREFILTER_REASON, scanType: 'heavy', confidence: 0.85,
      candidate: { title: 'World Cup stadium ticket prices soar for FIFA fans' },
    });
    expect(log.entries[0].model).toBe(`strands-decider ${MODEL}@${REV.slice(0, 12)}`);
    expect(existsSync(`${paths.candidatesPath}.prefilter`)).toBe(false);
  });

  it('gate closed: shadow only — the same verdict is logged, nothing changes', async () => {
    writeFileSync(paths.shadowFile, JSON.stringify(shadow(2)));
    const before = readFileSync(paths.candidatesPath, 'utf8');
    const r = await run();
    expect(r).toMatchObject({ mode: 'shadow', dropped: 0, wouldDrop: 1, remaining: 6, recorded: 0 });
    expect(r.summary.join('\n')).toMatch(/would drop 1/);
    expect(r.summary.join('\n')).toContain('World Cup stadium ticket prices soar for FIFA fans');
    expect(readFileSync(paths.candidatesPath, 'utf8')).toBe(before);
    expect(existsSync(paths.heavyTriageFile)).toBe(false);
  });

  it('a failing model falls back to sending everything, gate open or not', async () => {
    const before = readFileSync(paths.candidatesPath, 'utf8');
    const srv = server(true);
    const r = await run({}, srv);
    expect(r).toMatchObject({ mode: 'fallback', dropped: 0, remaining: 6 });
    expect(srv.asked).toHaveLength(1); // nobody else is asked after the first failure
    expect(readFileSync(paths.candidatesPath, 'utf8')).toBe(before);
    expect(existsSync(paths.heavyTriageFile)).toBe(false);
  });

  it('falls back without asking when the serve step did not succeed', async () => {
    const srv = server();
    const r = await run({ env: { ...env, DECIDER_SERVE_OUTCOME: 'failure' } }, srv);
    expect(r.mode).toBe('fallback');
    expect(srv.asked).toEqual([]);
  });

  it('falls back without asking when the runner\'s CPU could not serve it (step green, no URL)', async () => {
    const srv = server();
    const r = await run({ env: { ...env, DECIDER_URL: '' } }, srv);
    expect(r).toMatchObject({ mode: 'fallback', dropped: 0 });
    expect(r.summary.join()).toMatch(/CPU cannot serve it in time/);
    expect(srv.asked).toEqual([]);
  });

  it('falls back without asking when the server is up but its speed probe was slow', async () => {
    const srv = server();
    const r = await run({ env: { ...env, DECIDER_SLOW: 'true' } }, srv);
    expect(r).toMatchObject({ mode: 'fallback', dropped: 0, remaining: 6 });
    expect(r.summary.join()).toMatch(/CPU cannot serve it in time/);
    expect(srv.asked).toEqual([]);
  });

  it('falls back when the time budget is spent', async () => {
    const r = await run({ env: { ...env, DECIDER_PREFILTER_BUDGET_S: '-1' } });
    expect(r.mode).toBe('fallback');
    expect(r.summary.join()).toMatch(/time budget/);
  });

  it('does nothing below 3 candidates', async () => {
    writeFileSync(paths.candidatesPath, JSON.stringify(CANDIDATES.slice(0, 2)));
    const srv = server();
    expect((await run({}, srv)).mode).toBe('skipped');
    expect(srv.asked).toEqual([]);
  });

  it('leaves the candidates file alone when recording the drops fails', async () => {
    // heavy-triage.json "is" a directory: the write throws.
    const before = readFileSync(paths.candidatesPath, 'utf8');
    await expect(run({ heavyTriageFile: dir })).rejects.toThrow();
    expect(readFileSync(paths.candidatesPath, 'utf8')).toBe(before);
    expect(existsSync(`${paths.candidatesPath}.prefilter`)).toBe(false);
  });
});

describe('gateVerdict (read before the model is served)', () => {
  const file = (content: string | null) => {
    const p = join(mkdtempSync(join(tmpdir(), 'gate-')), 'decider-shadow.json');
    if (content !== null) writeFileSync(p, content);
    return p;
  };

  it('is open on the shadow numbers alone, whatever model the file names (the prefilter checks that after serving)', () => {
    expect(gateVerdict(file(JSON.stringify(shadow(7)))).open).toBe(true);
    expect(gateVerdict(file(JSON.stringify({ ...shadow(7), model: 'other/model' }))).open).toBe(true);
  });

  it('is closed with too few days, no file or an unreadable one, so the model is not served', () => {
    expect(gateVerdict(file(JSON.stringify(shadow(2)))).open).toBe(false);
    expect(gateVerdict(file(null)).open).toBe(false);
    expect(gateVerdict(file('{not json')).open).toBe(false);
  });

  it('closed before serving means closed after serving too', () => {
    for (const days of [0, 2, 6, 7]) {
      const content = JSON.stringify(shadow(days));
      const before = gateVerdict(file(content)).open;
      const after = evaluateGate(JSON.parse(content), { model: MODEL, revision: REV }).open;
      if (!before) expect(after).toBe(false);
    }
  });
});
