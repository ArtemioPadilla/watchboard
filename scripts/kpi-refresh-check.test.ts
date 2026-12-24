import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { planRefresh } from './kpi-refresh-pick';
import {
  structuredOutputFromExecution,
  nextNotFoundStreak,
  staticCandidates,
  renderStaticCandidates,
  checkKpiEdits,
  mergeOntoMain,
  parseReport,
  urlsSeen,
  normalizeUrl,
  REPORT_JSON_SCHEMA,
  ReportSchema,
  type Report,
} from './kpi-refresh-check';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NOW = new Date('2026-12-16T09:10:00Z');
const DATE = '2026-12-16';

const kpi = (id: string, over: Record<string, unknown> = {}) => ({
  id, label: id, value: '10', color: 'red', source: 'Reuters (Jun 1, 2026)', contested: false, lastUpdated: '2026-06-01', ...over,
});
const REUTERS = 'https://www.reuters.com/world/some-story-2026-12-15/';
const SEEN = [normalizeUrl(REUTERS)!];
const report = (kpis: Report['kpis']): Report => ({ kpis });

describe('checkKpiEdits', () => {
  const before = [kpi('a'), kpi('b'), kpi('c'), kpi('days', { dayCounter: { from: 'startDate' } })];

  it('accepts a changed and a verified KPI backed by a tier 1-3 URL the session saw', () => {
    const after = [kpi('a', { value: '12', lastUpdated: DATE, source: 'Reuters (Dec 15, 2026)' }), kpi('b', { lastUpdated: DATE }), kpi('c'), before[3]];
    const r = checkKpiEdits({
      before, after, date: DATE, now: NOW, seen: SEEN,
      report: report([
        { id: 'a', outcome: 'changed', sources: [REUTERS] },
        { id: 'b', outcome: 'verified', sources: [REUTERS] },
        { id: 'c', outcome: 'not_found', sources: [] },
      ]),
    });
    expect([...r.accepted.keys()]).toEqual(['a', 'b']);
    expect(r.results.map((x) => [x.id, x.outcome])).toEqual([['a', 'changed'], ['b', 'verified'], ['c', 'not_found']]);
    expect(r.mismatches).toEqual([]);
  });

  it('takes a timestamp on the run date as the run date (2026-12-17: T12:00:00Z refused six KPIs)', () => {
    const after = [kpi('a', { lastUpdated: `${DATE}T12:00:00Z` }), kpi('b'), kpi('c'), before[3]];
    const r = checkKpiEdits({
      before, after, date: DATE, now: NOW, seen: SEEN,
      report: report([{ id: 'a', outcome: 'verified', sources: [REUTERS] }]),
    });
    expect([...r.accepted.keys()]).toEqual(['a']);
    expect(r.accepted.get('a')!.lastUpdated).toBe(DATE);
  });

  it('still refuses a timestamp on another day', () => {
    const after = [kpi('a', { lastUpdated: '2026-12-15T12:00:00Z' }), kpi('b'), kpi('c'), before[3]];
    const r = checkKpiEdits({
      before, after, date: DATE, now: NOW, seen: SEEN,
      report: report([{ id: 'a', outcome: 'verified', sources: [REUTERS] }]),
    });
    expect([...r.accepted.keys()]).toEqual([]);
  });

  it('refuses a stamp the report does not back (the silent-failure pattern)', () => {
    const after = [kpi('a', { lastUpdated: DATE }), kpi('b', { lastUpdated: DATE }), kpi('c', { lastUpdated: DATE }), before[3]];
    const r = checkKpiEdits({
      before, after, date: DATE, now: NOW, seen: SEEN,
      report: report([
        { id: 'b', outcome: 'not_found', sources: [] },
        { id: 'c', outcome: 'verified', sources: ['https://en.wikipedia.org/wiki/Thing', 'https://x.com/someone/status/1'] },
      ]),
    });
    expect(r.accepted.size).toBe(0);
    const reasons = Object.fromEntries(r.results.map((x) => [x.id, x.reason]));
    expect(reasons.a).toMatch(/without a "changed" or "verified" report entry/);
    expect(reasons.b).toMatch(/without a "changed" or "verified" report entry/);
    expect(reasons.c).toMatch(/no tier 1-3 source URL/);
  });

  it('refuses every edit when there is no report at all', () => {
    const after = [kpi('a', { value: '11', lastUpdated: DATE }), before[1], before[2], before[3]];
    const r = checkKpiEdits({ before, after, date: DATE, now: NOW, seen: SEEN, report: null, reportError: 'no structured report' });
    expect(r.accepted.size).toBe(0);
    expect(r.results).toEqual([expect.objectContaining({ id: 'a', outcome: 'rejected', reason: 'no structured report' })]);
  });

  it('refuses a URL the session never fetched or saw in a search result', () => {
    const after = [kpi('a', { lastUpdated: DATE }), before[1], before[2], before[3]];
    const r = checkKpiEdits({
      before, after, date: DATE, now: NOW, seen: [normalizeUrl('https://apnews.com/article/x')!],
      report: report([{ id: 'a', outcome: 'verified', sources: [REUTERS] }]),
    });
    expect(r.accepted.size).toBe(0);
    expect(r.results[0].reason).toMatch(/fetched or returned by a search/);
    // When the execution file cannot tell (null), the URL check is not enforced.
    const unknown = checkKpiEdits({
      before, after, date: DATE, now: NOW, seen: null,
      report: report([{ id: 'a', outcome: 'verified', sources: [REUTERS] }]),
    });
    expect(unknown.accepted.size).toBe(1);
  });

  it('refuses edits without a new stamp, stamps that are not today, schema failures, labels and day counters', () => {
    const long = 'x'.repeat(81);
    const relabel = checkKpiEdits({
      before, after: [kpi('a', { label: 'Something else', lastUpdated: DATE }), before[1], before[2], before[3]], date: DATE, now: NOW, seen: SEEN,
      report: report([{ id: 'a', outcome: 'verified', sources: [REUTERS] }]),
    });
    expect(relabel.results[0].reason).toMatch(/label/);
    const after = [
      kpi('a', { value: '99' }),
      kpi('b', { lastUpdated: '2026-12-10' }),
      kpi('c', { value: long, lastUpdated: DATE }),
      { ...before[3], value: '999', lastUpdated: DATE },
    ];
    const r = checkKpiEdits({
      before, after, date: DATE, now: NOW, seen: SEEN,
      report: report(['a', 'b', 'c', 'days'].map((id) => ({ id, outcome: 'changed' as const, sources: [REUTERS] }))),
    });
    expect(r.accepted.size).toBe(0);
    const reasons = Object.fromEntries(r.results.map((x) => [x.id, x.reason]));
    expect(reasons.a).toMatch(/without re-stamping lastUpdated/);
    expect(reasons.b).toMatch(/not the run's date/);
    expect(reasons.c).toMatch(/schema: value/);
    expect(reasons.days).toMatch(/day counters/);
    // A stamp in the future is refused too.
    const future = checkKpiEdits({
      before, after: [kpi('a', { lastUpdated: '2026-12-17' }), before[1], before[2], before[3]], date: DATE, now: NOW, seen: SEEN,
      report: report([{ id: 'a', outcome: 'verified', sources: [REUTERS] }]),
    });
    expect(future.accepted.size).toBe(0);
  });

  it('flags report claims the diff does not bear out, and ignores added or removed KPIs', () => {
    const after = [kpi('a'), kpi('b', { value: '11', lastUpdated: `${DATE}T09:00:00Z` }), before[3], kpi('new', { lastUpdated: DATE })];
    const r = checkKpiEdits({
      before, after, date: DATE, now: NOW, seen: SEEN,
      report: report([
        { id: 'a', outcome: 'verified', sources: [REUTERS] },
        { id: 'b', outcome: 'verified', sources: [REUTERS] },
        { id: 'ghost', outcome: 'changed', sources: [REUTERS] },
      ]),
    });
    expect([...r.accepted.keys()]).toEqual(['b']);
    expect(r.results.find((x) => x.id === 'b')?.outcome).toBe('changed');
    expect(r.mismatches).toEqual(expect.arrayContaining([
      'a: reported verified, but its lastUpdated did not change',
      'b: reported verified, but its value changed — counted as changed',
      'ghost: reported, but no KPI has that id',
      'new: new KPI id added by the agent — not applied',
      'c: removed by the agent — kept',
    ]));
  });

  it('survives a kpis.json the agent broke', () => {
    const r = checkKpiEdits({ before, after: null, date: DATE, now: NOW, seen: SEEN, report: report([{ id: 'a', outcome: 'changed', sources: [REUTERS] }]) });
    expect(r.accepted.size).toBe(0);
    expect(r.mismatches[0]).toMatch(/not a JSON array/);
  });
});

describe('mergeOntoMain', () => {
  const compact = (arr: unknown[]) => '[\n' + arr.map((k) => '  ' + JSON.stringify(k)).join(',\n') + '\n]\n';

  it('splices only the accepted KPIs and keeps the file layout', () => {
    const before = [kpi('a', { dayCounter: { from: 'startDate' } }), kpi('b'), kpi('c')];
    const mainText = compact(before);
    const agent = [before[0], kpi('b', { value: '20', lastUpdated: DATE }), kpi('c', { value: 'junk', lastUpdated: DATE })];
    const agentText = compact(agent);
    const m = mergeOntoMain(mainText, before, agentText, new Map([['b', agent[1]]]));
    expect(m.applied).toEqual(['b']);
    expect(JSON.parse(m.text)).toEqual([before[0], agent[1], before[2]]);
    // One line per KPI, as before: no reformatting of untouched objects.
    expect(m.text.split('\n')).toHaveLength(mainText.split('\n').length);
    expect(m.text).toContain(JSON.stringify(before[0]));
  });

  it("keeps main's copy of a KPI that main changed after the run started", () => {
    const before = [kpi('a'), kpi('b')];
    const main = [kpi('a', { value: '15', lastUpdated: DATE }), kpi('b')];
    const agent = [kpi('a', { value: '12', lastUpdated: DATE }), kpi('b', { lastUpdated: DATE })];
    const m = mergeOntoMain(JSON.stringify(main, null, 2), before, JSON.stringify(agent, null, 2), new Map([['a', agent[0]], ['b', agent[1]]]));
    expect(m.applied).toEqual(['b']);
    expect(m.skipped).toEqual([{ id: 'a', reason: 'changed on main after the run started; main kept' }]);
    expect(JSON.parse(m.text)).toEqual([main[0], agent[1]]);
  });
});

describe('urlsSeen', () => {
  it('collects WebFetch inputs and URLs inside tool results, not the agent\'s own text', () => {
    const exec = JSON.stringify([
      { type: 'assistant', message: { content: [
        { type: 'text', text: 'I will cite https://invented.example.com/story' },
        { type: 'tool_use', name: 'WebFetch', input: { url: 'https://www.bbc.com/news/world-1/' } },
        { type: 'tool_use', name: 'WebSearch', input: { query: 'x December 2026' } },
      ] } },
      { type: 'user', message: { content: [
        { type: 'tool_result', content: 'Links: [{"title":"t","url":"https://apnews.com/article/abc?utm_source=x"}]' },
        { type: 'tool_result', content: [{ type: 'text', text: 'See https://www.reuters.com/world/x/.' }] },
      ] } },
      { type: 'result', structured_output: { kpis: [{ sources: ['https://invented.example.com/report'] }] } },
    ]);
    const seen = urlsSeen(exec)!;
    expect(seen).toEqual(expect.arrayContaining(['bbc.com/news/world-1', 'apnews.com/article/abc', 'reuters.com/world/x']));
    expect(seen.some((u) => u.includes('invented'))).toBe(false);
  });

  it('returns null when the file holds no tool result (cannot tell)', () => {
    expect(urlsSeen(null)).toBeNull();
    expect(urlsSeen(JSON.stringify([{ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } }]))).toBeNull();
  });
});

describe('report schema', () => {
  it('parses a report and explains a bad one', () => {
    expect(parseReport('{"kpis":[{"id":"a","outcome":"verified","sources":["https://x.gov/a"]}]}').report?.kpis[0].id).toBe('a');
    expect(parseReport('').error).toBe('no structured report');
    expect(parseReport('{"kpis":[{"id":"a","outcome":"maybe","sources":[]}]}').error).toMatch(/structured report invalid/);
  });

  it('the JSON schema given to the agent matches the Zod schema', () => {
    const items = REPORT_JSON_SCHEMA.properties.kpis.items;
    expect(Object.keys(items.properties).sort()).toEqual(Object.keys(ReportSchema.shape.kpis.element.shape).sort());
    expect(items.properties.outcome.enum).toEqual(['changed', 'verified', 'not_found']);
    const wf = readFileSync(join(ROOT, '.github/workflows/kpi-refresh.yml'), 'utf8');
    expect(wf).toContain(`--json-schema '${JSON.stringify(REPORT_JSON_SCHEMA)}'`);
  });
});

describe('apply (CLI, end to end)', () => {
  function sandbox(planExtra: Record<string, unknown> = {}) {
    const box = mkdtempSync(join(tmpdir(), 'kpi-apply-'));
    const before = [kpi('a'), kpi('b'), kpi('c')];
    const main = [kpi('a'), kpi('b'), kpi('c', { value: '30', lastUpdated: '2026-12-16' })];
    mkdirSync(join(box, 'trackers/t1/data'), { recursive: true });
    writeFileSync(join(box, 'trackers/t1/data/kpis.json'), JSON.stringify(main, null, 2) + '\n');
    const res = join(box, 'artifacts/kpi-result-t1');
    mkdirSync(res, { recursive: true });
    const agent = [kpi('a', { value: '11', lastUpdated: DATE }), kpi('b', { lastUpdated: DATE }), kpi('c', { lastUpdated: DATE })];
    writeFileSync(join(res, 'base.json'), JSON.stringify(before, null, 2) + '\n');
    writeFileSync(join(res, 'after.json'), JSON.stringify(agent, null, 2) + '\n');
    writeFileSync(join(res, 'result.json'), JSON.stringify({
      slug: 't1', agentOutcome: 'success', outOfScope: ['trackers/t1/data/meta.json'], seen: SEEN, tools: { searches: 4, fetches: 2 },
      structuredOutput: JSON.stringify(report([
        { id: 'a', outcome: 'changed', sources: [REUTERS] },
        { id: 'b', outcome: 'verified', sources: [] },
        { id: 'c', outcome: 'verified', sources: [REUTERS] },
      ])),
    }));
    const plan = { generatedAt: NOW.toISOString(), date: DATE, count: 2, eligible: 2, skipped: { recentlyUpdated: [], cooldown: [] },
      trackers: [{ slug: 't1', staleCount: 3, oldestAgeDays: 198, kpis: [] }, { slug: 't2', staleCount: 1, oldestAgeDays: 90, kpis: [] }], ...planExtra };
    writeFileSync(join(box, 'plan.json'), JSON.stringify(plan));
    return box;
  }

  it('applies what passed, records the attempt, and reports the tracker whose job did not finish', () => {
    const box = sandbox();
    const out = join(box, 'gh-output');
    const r = spawnSync('npx', ['tsx', join(ROOT, 'scripts/kpi-refresh-check.ts'), 'apply', '--dir', 'artifacts', '--plan', 'plan.json',
      '--state', 'public/_metrics/kpi-refresh.json', '--files-out', 'files.txt', '--now', NOW.toISOString()],
    { cwd: box, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: '' } });
    expect(r.status, r.stderr).toBe(0);
    const kpis = JSON.parse(readFileSync(join(box, 'trackers/t1/data/kpis.json'), 'utf8'));
    expect(kpis.map((k: { value: string; lastUpdated: string }) => [k.value, k.lastUpdated])).toEqual([
      ['11', DATE], // changed, sourced, seen
      ['10', '2026-06-01'], // stamped without a source URL: refused
      ['30', '2026-12-16'], // main changed it meanwhile: main kept
    ]);
    const state = JSON.parse(readFileSync(join(box, 'public/_metrics/kpi-refresh.json'), 'utf8'));
    expect(state.trackers.t1.lastAttempt).toBe(NOW.toISOString());
    // The effort decides how soon the tracker comes back (kpi-refresh-pick.ts trackerCooldownDays).
    expect(state.trackers.t1).toMatchObject({ checked: 3, found: 1, searches: 4, fetches: 2 });
    expect(state.adaptive).toBeUndefined(); // a plan without a size decision leaves none
    expect(state.trackers.t2).toBeUndefined();
    expect(state.runs).toEqual([expect.objectContaining({ trackers: 1, changed: 1, verified: 0, rejected: 2 })]);
    expect(readFileSync(join(box, 'files.txt'), 'utf8').trim().split('\n')).toEqual(['trackers/t1/data/kpis.json', 'public/_metrics/kpi-refresh.json']);
    const o = readFileSync(out, 'utf8');
    expect(o).toContain('data_changed=true');
    expect(o).toContain('changed=1');
    expect(o).toMatch(/problems=no result from t2/);
    expect(r.stdout).toContain('| t1 | 3 | 1 | 0 | 0 | 2 | 0 | 4 | 2 |');
    expect(r.stdout).toContain('1 edit(s) outside kpis.json reverted');
  });

  // Round-3 data audit, finding 7: on 2026-12-16 five sessions ended with
  // "no structured report" (22 edits refused) and were stamped as attempts,
  // so the trackers sat in the cooldown for a week without having been checked.
  it('a session without a structured report is not an attempt: no lastAttempt, twice in a row at most', () => {
    const box = sandbox();
    const res = join(box, 'artifacts/kpi-result-t1/result.json');
    const lose = () => {
      const r = JSON.parse(readFileSync(res, 'utf8'));
      writeFileSync(res, JSON.stringify({ ...r, structuredOutput: '' }));
    };
    const apply = (now: string) => {
      const r = spawnSync('npx', ['tsx', join(ROOT, 'scripts/kpi-refresh-check.ts'), 'apply', '--dir', 'artifacts', '--plan', 'plan.json',
        '--state', 'public/_metrics/kpi-refresh.json', '--now', now],
      { cwd: box, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '', GITHUB_STEP_SUMMARY: '' } });
      expect(r.status, r.stderr).toBe(0);
      return { out: r.stdout, state: JSON.parse(readFileSync(join(box, 'public/_metrics/kpi-refresh.json'), 'utf8')) };
    };
    // An earlier, real attempt is on record.
    const earlier = { lastAttempt: '2026-12-01T08:35:00.000Z', notFound: ['b'], checked: 3, found: 1, searches: 5, fetches: 2, notFoundStreak: { b: 1 } };
    mkdirSync(join(box, 'public/_metrics'), { recursive: true });
    writeFileSync(join(box, 'public/_metrics/kpi-refresh.json'), JSON.stringify({ version: 1, updatedAt: '', trackers: { t1: earlier }, runs: [] }));
    const mainBefore = readFileSync(join(box, 'trackers/t1/data/kpis.json'), 'utf8');

    lose();
    const first = apply('2026-12-16T09:00:00.000Z');
    // Nothing the session edited reaches main, and the record of the last real attempt is untouched.
    expect(readFileSync(join(box, 'trackers/t1/data/kpis.json'), 'utf8')).toBe(mainBefore);
    expect(first.state.trackers.t1).toEqual(earlier);
    expect(first.state.lostSessions).toEqual({ t1: 1 });
    expect(first.out).toContain('no structured report');
    expect(first.out).toContain('not counted as an attempt: no cooldown');
    // The pick therefore does not see a fresh attempt: the tracker is not in the cooldown.
    const inputs = [{ slug: 't1', config: { status: 'active', temporal: 'live' }, kpis: JSON.parse(mainBefore), kpisLastRun: null }];
    const pick = (state: unknown) => planRefresh(inputs, state as never, new Date('2026-12-17T08:29:00Z'), { count: 8 });
    expect(pick(first.state).skipped.cooldown).toEqual([]);
    expect(pick({ ...first.state, trackers: { t1: { ...earlier, lastAttempt: '2026-12-16T09:00:00.000Z' } } }).skipped.cooldown).toEqual(['t1']);

    const second = apply('2026-12-17T09:00:00.000Z');
    expect(second.state.trackers.t1).toEqual(earlier);
    expect(second.state.lostSessions).toEqual({ t1: 2 });

    // The third lost session in a row counts, so a session that always dies does not hold a slot every day.
    const third = apply('2026-12-18T09:00:00.000Z');
    expect(third.state.trackers.t1.lastAttempt).toBe('2026-12-18T09:00:00.000Z');
    expect(third.state.lostSessions).toBeUndefined();
    expect(third.out).not.toContain('not counted as an attempt');
  });

  it('a session that reports again clears the lost-session count', () => {
    const box = sandbox();
    mkdirSync(join(box, 'public/_metrics'), { recursive: true });
    writeFileSync(join(box, 'public/_metrics/kpi-refresh.json'), JSON.stringify({ version: 1, updatedAt: '', trackers: {}, runs: [], lostSessions: { t1: 2, other: 1 } }));
    const r = spawnSync('npx', ['tsx', join(ROOT, 'scripts/kpi-refresh-check.ts'), 'apply', '--dir', 'artifacts', '--plan', 'plan.json',
      '--state', 'public/_metrics/kpi-refresh.json', '--now', NOW.toISOString()],
    { cwd: box, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '', GITHUB_STEP_SUMMARY: '' } });
    expect(r.status, r.stderr).toBe(0);
    const state = JSON.parse(readFileSync(join(box, 'public/_metrics/kpi-refresh.json'), 'utf8'));
    expect(state.trackers.t1.lastAttempt).toBe(NOW.toISOString());
    expect(state.lostSessions).toEqual({ other: 1 });
  });
});

describe('collect (CLI)', () => {
  it('reverts edits outside kpis.json and saves base, after and the report', () => {
    const box = mkdtempSync(join(tmpdir(), 'kpi-collect-'));
    const g = (...a: string[]) => spawnSync('git', a, { cwd: box, encoding: 'utf8' });
    mkdirSync(join(box, 'trackers/t1/data'), { recursive: true });
    writeFileSync(join(box, 'trackers/t1/data/kpis.json'), JSON.stringify([kpi('a')], null, 2) + '\n');
    writeFileSync(join(box, 'trackers/t1/data/meta.json'), '{"lastUpdated":"2026-12-01"}\n');
    g('init', '-q'); g('add', '.'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
    writeFileSync(join(box, 'trackers/t1/data/kpis.json'), JSON.stringify([kpi('a', { lastUpdated: DATE })], null, 2) + '\n');
    writeFileSync(join(box, 'trackers/t1/data/meta.json'), '{"lastUpdated":"2026-12-16"}\n');
    writeFileSync(join(box, 'trackers/t1/data/digests.json'), '[]\n');
    const r = spawnSync('npx', ['tsx', join(ROOT, 'scripts/kpi-refresh-check.ts'), 'collect', '--slug', 't1', '--out', 'out'], {
      cwd: box, encoding: 'utf8', env: { ...process.env, STRUCTURED_OUTPUT: '{"kpis":[]}', AGENT_OUTCOME: 'success', EXECUTION_FILE: '' },
    });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(join(box, 'trackers/t1/data/meta.json'), 'utf8')).toBe('{"lastUpdated":"2026-12-01"}\n');
    expect(existsSync(join(box, 'trackers/t1/data/digests.json'))).toBe(false);
    const res = JSON.parse(readFileSync(join(box, 'out/result.json'), 'utf8'));
    expect(res.outOfScope.sort()).toEqual(['trackers/t1/data/digests.json', 'trackers/t1/data/meta.json']);
    expect(res.seen).toBeNull();
    expect(JSON.parse(readFileSync(join(box, 'out/after.json'), 'utf8'))[0].lastUpdated).toBe(DATE);
    expect(JSON.parse(readFileSync(join(box, 'out/base.json'), 'utf8'))[0].lastUpdated).toBe('2026-06-01');
    expect(r.stdout).toMatch(/::warning::kpi-refresh t1: reverted an edit outside/);
  });
});

describe('structuredOutputFromExecution', () => {
  // The shape of claude-code-action's execution file on 2026-12-16: the
  // session finished ("subtype": "success") after 36 turns, the action failed
  // it for exceeding --max-turns 15, and its structured_output output was empty.
  const exec = JSON.stringify([
    { type: 'system', subtype: 'init', maxTurns: 15 },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'StructuredOutput', input: { kpis: [] } }] } },
    {
      type: 'result', subtype: 'success', is_error: false, num_turns: 36,
      structured_output: { kpis: [{ id: 'us-gdp-q4-2025', outcome: 'changed', sources: ['https://www.bea.gov/news/2026/gdp'] }], searches: 11, fetches: 8 },
    },
  ]);

  it('reads the report from the final result entry', () => {
    const out = structuredOutputFromExecution(exec);
    expect(parseReport(out).report?.kpis[0].id).toBe('us-gdp-q4-2025');
  });

  it('also reads JSON lines, and gives an empty string when there is no report', () => {
    const lines = JSON.parse(exec).map((m: unknown) => JSON.stringify(m)).join('\n');
    expect(parseReport(structuredOutputFromExecution(lines)).report).not.toBeNull();
    expect(structuredOutputFromExecution(null)).toBe('');
    expect(structuredOutputFromExecution(JSON.stringify([{ type: 'result', subtype: 'error_max_turns' }]))).toBe('');
  });

  it('collect uses it when the action left STRUCTURED_OUTPUT empty', () => {
    const box = mkdtempSync(join(tmpdir(), 'kpi-collect-exec-'));
    const g = (...a: string[]) => spawnSync('git', a, { cwd: box, encoding: 'utf8' });
    mkdirSync(join(box, 'trackers/t1/data'), { recursive: true });
    writeFileSync(join(box, 'trackers/t1/data/kpis.json'), JSON.stringify([kpi('a')], null, 2) + '\n');
    g('init', '-q'); g('add', '.'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
    // Outside the checkout, as in CI ($RUNNER_TEMP): collect reverts any new file in the repo.
    const temp = mkdtempSync(join(tmpdir(), 'kpi-exec-'));
    writeFileSync(join(temp, 'exec.json'), exec);
    const r = spawnSync('npx', ['tsx', join(ROOT, 'scripts/kpi-refresh-check.ts'), 'collect', '--slug', 't1', '--out', 'out'], {
      cwd: box, encoding: 'utf8', env: { ...process.env, STRUCTURED_OUTPUT: '', AGENT_OUTCOME: 'failure', EXECUTION_FILE: join(temp, 'exec.json') },
    });
    expect(r.status, r.stderr).toBe(0);
    const res = JSON.parse(readFileSync(join(box, 'out/result.json'), 'utf8'));
    expect(parseReport(res.structuredOutput).report?.searches).toBe(11);
  });
});

describe('apply records the adaptive size', () => {
  it('keeps the size the pick chose (and any quota trim) for tomorrow\'s pick to step from', () => {
    const box = mkdtempSync(join(tmpdir(), 'kpi-apply-size-'));
    mkdirSync(join(box, 'artifacts'), { recursive: true });
    const plan = { generatedAt: NOW.toISOString(), date: DATE, count: 12, eligible: 0, skipped: { recentlyUpdated: [], cooldown: [] }, trackers: [],
      adaptive: { count: 12, floor: 8, direction: 'up', reason: 'raised 8 → 12', changedAt: NOW.toISOString(), adaptive: true, cooldownDays: 5,
        trend: null, trendLine: null, trimmed: '12 → 8 trackers: quota' } };
    writeFileSync(join(box, 'plan.json'), JSON.stringify(plan));
    const r = spawnSync('npx', ['tsx', join(ROOT, 'scripts/kpi-refresh-check.ts'), 'apply', '--dir', 'artifacts', '--plan', 'plan.json',
      '--state', 'state.json', '--now', NOW.toISOString()], { cwd: box, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '', GITHUB_STEP_SUMMARY: '' } });
    expect(r.status, r.stderr).toBe(0);
    const state = JSON.parse(readFileSync(join(box, 'state.json'), 'utf8'));
    expect(state.adaptive).toEqual({ count: 12, changedAt: NOW.toISOString(), reason: 'raised 8 → 12; trimmed for quota: 12 → 8 trackers: quota', ran: 0 });
  });
});

describe('static candidates (not found twice in a row)', () => {
  it('nextNotFoundStreak counts attempts in a row, resets a found KPI, keeps unchecked ones', () => {
    const first = nextNotFoundStreak(undefined, [{ id: 'adiz-2022', outcome: 'not_found' }, { id: 'sorties', outcome: 'changed' }]);
    expect(first).toEqual({ 'adiz-2022': 1 });
    const prev = { lastAttempt: '2026-12-12T08:35:00Z', notFound: ['adiz-2022'], notFoundStreak: { ...first, 'old-one': 3 } };
    expect(nextNotFoundStreak(prev, [{ id: 'adiz-2022', outcome: 'not_found' }, { id: 'old-one', outcome: 'verified' }])).toEqual({ 'adiz-2022': 2 });
    // A state from before streaks: its last notFound list counts as one attempt.
    expect(nextNotFoundStreak({ lastAttempt: 'x', notFound: ['a', 'b'] }, [{ id: 'a', outcome: 'not_found' }, { id: 'b', outcome: 'rejected' }])).toEqual({ a: 2 });
  });

  it('staticCandidates lists streaks of 2+, skipping KPIs already static, day counters and gone ones', () => {
    const state = {
      version: 1 as const,
      updatedAt: '',
      runs: [],
      trackers: {
        'taiwan-conflict': { lastAttempt: 'x', notFound: [], notFoundStreak: { 'adiz-incursions-2022': 3, 'pla-sorties': 1, gone: 4, marked: 2 } },
        'cuba-crises': { lastAttempt: 'x', notFound: [], notFoundStreak: { 'missile-crisis-days': 2 } },
      },
    };
    const kpis: Record<string, unknown> = {
      'taiwan-conflict': [{ id: 'adiz-incursions-2022', label: 'ADIZ Incursions (2022)' }, { id: 'pla-sorties', label: 'x' }, { id: 'marked', label: 'm', static: true }],
      'cuba-crises': [{ id: 'missile-crisis-days', label: 'Cuban Missile Crisis Duration' }],
    };
    const c = staticCandidates(state, (s) => kpis[s]);
    expect(c.map((x) => `${x.slug}/${x.id}/${x.streak}`)).toEqual(['taiwan-conflict/adiz-incursions-2022/3', 'cuba-crises/missile-crisis-days/2']);
    const md = renderStaticCandidates(c);
    expect(md).toContain('### Candidates for `static: true` (2)');
    expect(md).toContain('| taiwan-conflict | adiz-incursions-2022 | ADIZ Incursions (2022) | 3 |');
    expect(renderStaticCandidates([])).toBe('');
  });
});

describe('the page of an accepted KPI', () => {
  it('is kept in the figure, of the source it names before any other, and reaches main', () => {
    const before = [kpi('a')];
    const after = [kpi('a', { value: '12', lastUpdated: DATE })];
    const other = 'https://www.bbc.com/news/world-1';
    const check = checkKpiEdits({ before, after, report: { kpis: [{ id: 'a', outcome: 'changed', sources: [other, REUTERS] }] }, date: DATE, now: NOW, seen: [normalizeUrl(other)!, normalizeUrl(REUTERS)!] });
    expect(check.accepted.get('a')!.sourceUrl).toBe(REUTERS);
    const main = `${JSON.stringify(before, null, 2)}\n`;
    const out = mergeOntoMain(main, before, `${JSON.stringify(after, null, 2)}\n`, check.accepted);
    expect(JSON.parse(out.text)[0]).toMatchObject({ value: '12', sourceUrl: REUTERS });
  });
});
