import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  countToolCalls,
  parseReported,
  describeChanges,
  buildReport,
  sectionsForLog,
  summarize,
  median,
  ReportSchema,
  type Report,
} from '../scripts/nightly-run-report';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'scripts/nightly-run-report.ts');

const assistant = (...tools: string[]) => ({
  type: 'assistant',
  message: { content: [{ type: 'text', text: 'x' }, ...tools.map((name) => ({ type: 'tool_use', name, input: {} }))] },
});

describe('countToolCalls', () => {
  it('counts searches, fetches and sub-agents in the execution log', () => {
    const log = JSON.stringify([
      { type: 'system', subtype: 'init' },
      assistant('Read', 'WebSearch', 'WebSearch'),
      assistant('WebSearch', 'WebFetch'),
      assistant('Task'),
      { type: 'result', num_turns: 7 },
    ]);
    expect(countToolCalls(log)).toEqual({ searches: 3, fetches: 1, subagents: 1, turns: 7 });
  });

  it('reads JSON lines too', () => {
    const log = [assistant('WebFetch'), { type: 'result', num_turns: 2 }].map((m) => JSON.stringify(m)).join('\n');
    expect(countToolCalls(log)).toEqual({ searches: 0, fetches: 1, subagents: 0, turns: 2 });
  });

  it('is null — "not measured", never "zero searches" — without a usable log', () => {
    expect(countToolCalls(null)).toBeNull();
    expect(countToolCalls('')).toBeNull();
    expect(countToolCalls('not json')).toBeNull();
  });
});

describe('parseReported', () => {
  it('accepts the --json-schema payload', () => {
    const r = parseReported(JSON.stringify({ searches: 6, fetches: 3, eventIds: ['a'], kpisUpdated: [], kpisUnverified: ['k'], sections: ['events'] }));
    expect(r.reported?.searches).toBe(6);
    expect(r.error).toBeUndefined();
  });

  it('reports missing and malformed output instead of throwing', () => {
    expect(parseReported(undefined)).toEqual({ reported: null, error: 'no structured output' });
    expect(parseReported('{').error).toBe('structured output is not JSON');
    expect(parseReported(JSON.stringify({ searches: -1 })).error).toMatch(/structured output invalid/);
  });
});

describe('buildReport after a turn overrun', () => {
  // claude-code-action fails a finished session that used more turns than
  // --max-turns and leaves `structured_output` empty; the execution file's
  // result message still carries the report (#642).
  const payload = { searches: 7, fetches: 4, eventIds: ['a'], kpisUpdated: [], kpisUnverified: [], sections: ['events'] };
  const exec = JSON.stringify([{ type: 'result', subtype: 'error_max_turns', num_turns: 44, structured_output: payload }]);
  const base = { slug: 'demo', temporal: 'live' as const, outcome: 'failure', files: [] };

  it('reads the report from the execution file when the step output is empty', () => {
    const r = buildReport({ ...base, structuredOutput: '', executionFile: exec });
    expect(r.reported?.searches).toBe(7);
    expect(r.reportedError).toBeUndefined();
  });

  it('prefers the step output, and still says when neither has one', () => {
    expect(buildReport({ ...base, structuredOutput: JSON.stringify({ ...payload, searches: 9 }), executionFile: exec }).reported?.searches).toBe(9);
    expect(buildReport({ ...base, structuredOutput: undefined, executionFile: null }).reportedError).toBe('no structured output');
  });
});

describe('describeChanges', () => {
  const ev = (id: string) => ({ id, year: 'Dec 5, 2026', title: id, type: 't', detail: 'd', sources: [] });

  it('finds new events in partitions and timeline eras, and changed KPIs', () => {
    const c = describeChanges([
      { path: 'data/events/2026-12-05.json', before: null, after: JSON.stringify([ev('new-a')]) },
      { path: 'data/events/2026-12-04.json', before: JSON.stringify([ev('old')]), after: JSON.stringify([ev('old'), ev('new-b')]) },
      { path: 'data/timeline.json', before: JSON.stringify([{ era: 'A', events: [ev('t1')] }]), after: JSON.stringify([{ era: 'A', events: [ev('t1'), ev('t2')] }]) },
      {
        path: 'data/kpis.json',
        before: JSON.stringify([{ id: 'k1', value: '1' }, { id: 'k2', value: '2' }]),
        after: JSON.stringify([{ id: 'k1', value: '1', lastUpdated: '2026-12-08' }, { id: 'k2', value: '2' }]),
      },
      { path: 'data/meta.json', before: '{"a":1}', after: '{"a":2}' },
    ]);
    expect(c.sections).toEqual(['events', 'kpis', 'timeline']);
    expect(c.newEventIds).toEqual(['new-a', 'new-b', 't2']);
    expect(c.kpisChanged).toEqual(['k1']);
    expect(c.files).not.toContain('data/meta.json');
  });

  it('treats a reformatted file as no change', () => {
    const c = describeChanges([{ path: 'data/kpis.json', before: '[{"id":"k"}]', after: '[\n  {\n    "id": "k"\n  }\n]' }]);
    expect(c).toEqual({ files: [], sections: [], newEventIds: [], kpisChanged: [] });
  });
});

describe('sectionsForLog', () => {
  it('records only this run\'s changed sections', () => {
    expect(sectionsForLog({ files: [], sections: ['events', 'kpis'], newEventIds: [], kpisChanged: [] }, 'T')).toEqual({
      events: { lastRun: 'T', status: 'updated' },
      kpis: { lastRun: 'T', status: 'updated' },
    });
  });
});

function report(slug: string, extra: Partial<Report> = {}, searches: number | null = 6): Report {
  return {
    slug,
    temporal: 'live',
    outcome: 'success',
    measured: { searches, fetches: 3, turns: 12, subagents: 0 },
    reported: { searches: searches ?? 0, fetches: 3, eventIds: [], kpisUpdated: [], kpisUnverified: [], sections: [] },
    changes: { files: ['data/kpis.json'], sections: ['kpis'], newEventIds: [], kpisChanged: ['k'] },
    quiet: false,
    ...extra,
  };
}

describe('summarize', () => {
  it('validates, aggregates and tables the reports', () => {
    const s = summarize(
      [
        { name: 'a.json', json: report('a') },
        { name: 'b.json', json: report('b', {}, 8) },
        { name: 'c.json', json: { slug: 'c' } },
      ],
      ['a', 'b', 'c', 'd'],
    );
    expect(s.aggregate).toMatchObject({ trackers: 2, reportsMissing: 2, medianSearches: 7, kpisUpdated: 2, quietLive: 0, liveTrackers: 2 });
    expect(s.missing).toEqual(['c', 'd']);
    expect(s.invalid).toHaveLength(1);
    expect(s.markdown).toContain('| a | live | success | 6 | 3 | 12 | 0 | 1 |');
    expect(s.warnings).toEqual([]);
  });

  it('warns on the patterns the audit found: 2 searches, mostly quiet, sub-agents', () => {
    const quiet = { quiet: true, changes: { files: [], sections: [], newEventIds: [], kpisChanged: [] } };
    const s = summarize(
      [
        { name: 'a', json: report('a', quiet, 2) },
        { name: 'b', json: report('b', quiet, 2) },
        { name: 'c', json: report('c', { measured: { searches: 7, fetches: 3, turns: 9, subagents: 2 } }) },
      ],
      ['a', 'b', 'c'],
    );
    expect(s.warnings.join('\n')).toMatch(/Median web searches per tracker is 2/);
    expect(s.warnings.join('\n')).toMatch(/2\/3 live trackers \(67%\) changed no data/);
    expect(s.warnings.join('\n')).toMatch(/Below the research minimum of 6 searches: a, b/);
    expect(s.warnings.join('\n')).toMatch(/Used sub-agents despite the prompt: c/);
  });

  it('falls back to the agent\'s own count, marked, when the log was unreadable', () => {
    const r = report('a', {}, null);
    r.reported!.searches = 5;
    expect(summarize([{ name: 'a', json: r }], ['a']).markdown).toContain('| a | live | success | 5* |');
  });

  it('flags event ids the agent claims but git does not show', () => {
    const r = report('a');
    r.reported!.eventIds = ['ghost-event'];
    expect(summarize([{ name: 'a', json: r }], ['a']).warnings.join()).toMatch(/Reported event ids not found.*a/);
  });

  it('adds the ON-07 duplicate line and warns at 2 % or more', () => {
    const block = { newEvents: 40, duplicates: 1, titleOnly: 1, linked: 3, sharedArticle: 2, duplicateShare: 0.025, sharedArticleShare: 0.05, examples: [] };
    const s = summarize([{ name: 'a', json: report('a') }], ['a'], block);
    expect(s.markdown).toContain('- Cross-tracker duplicates (ON-07): **1/40** (2.5 %, target < 2 %; 1 by title only) · linked to the other tracker\'s event: **3**');
    expect(s.warnings.join()).toMatch(/1\/40 new events \(2\.5 %\) retell a fact/);
    expect(summarize([{ name: 'a', json: report('a') }], ['a'], { ...block, duplicates: 0, duplicateShare: 0 }).warnings.join()).not.toMatch(/retell/);
    expect(summarize([{ name: 'a', json: report('a') }], ['a']).markdown).not.toContain('ON-07');
  });

  it('median', () => {
    expect(median([])).toBeNull();
    expect(median([2, 9, 4])).toBe(4);
    expect(median([1, 2, 3, 10])).toBe(2.5);
  });
});

describe('CLI against a git checkout', () => {
  it('build writes a valid report and this run\'s sections; summarize reads it back', () => {
    const repo = mkdtempSync(join(tmpdir(), 'run-report-'));
    const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
    git('init', '-q');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    const data = join(repo, 'trackers', 'demo', 'data');
    mkdirSync(join(data, 'events'), { recursive: true });
    writeFileSync(join(repo, 'trackers', 'demo', 'tracker.json'), '{"temporal":"live"}');
    writeFileSync(join(data, 'kpis.json'), '[{"id":"k","value":"1"}]');
    writeFileSync(join(data, 'update-log.json'), '{"lastRun":"x","sections":{"map-points":{"status":"updated"}}}');
    git('add', '.');
    git('commit', '-qm', 'init');

    // The run: one new event, one KPI re-stamped.
    writeFileSync(join(data, 'events', '2026-12-07.json'), JSON.stringify([{ id: 'e-new' }]));
    writeFileSync(join(data, 'kpis.json'), '[{"id":"k","value":"1","lastUpdated":"2026-12-08"}]');
    const exec = join(repo, 'exec.json');
    writeFileSync(exec, JSON.stringify([assistant('WebSearch', 'WebSearch', 'WebFetch'), { type: 'result', num_turns: 4 }]));

    const out = join(repo, 'reports');
    const b = spawnSync('npx', ['tsx', SCRIPT, 'build', '--slug', 'demo', '--out', out, '--execution-file', exec, '--outcome', 'success', '--now', 'NOW', '--write-update-log'], {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, NIGHTLY_STRUCTURED_OUTPUT: JSON.stringify({ searches: 9, fetches: 1, eventIds: ['e-new'], kpisUpdated: [], kpisVerified: ['k'], kpisUnverified: [], sections: ['events', 'kpis'] }) },
    });
    expect(b.status, b.stderr).toBe(0);
    const rep = JSON.parse(readFileSync(join(out, 'demo.json'), 'utf8'));
    expect(ReportSchema.safeParse(rep).success).toBe(true);
    // Measured beats reported: 2 searches, not the 9 the agent claimed.
    expect(rep.measured).toEqual({ searches: 2, fetches: 1, turns: 4, subagents: 0 });
    expect(rep.reported.searches).toBe(9);
    expect(rep.changes).toMatchObject({ sections: ['events', 'kpis'], newEventIds: ['e-new'], kpisChanged: ['k'] });
    expect(rep.quiet).toBe(false);
    const log = JSON.parse(readFileSync(join(data, 'update-log.json'), 'utf8'));
    expect(log.lastRun).toBe('x');
    expect(log.sections).toEqual({ events: { lastRun: 'NOW', status: 'updated' }, kpis: { lastRun: 'NOW', status: 'updated' } });

    const summaryFile = join(repo, 'summary.md');
    const metrics = join(repo, 'research.json');
    const s = spawnSync('npx', ['tsx', SCRIPT, 'summarize', '--dir', out, '--slugs', 'demo other', '--summary-file', summaryFile, '--metrics-out', metrics], {
      cwd: repo,
      encoding: 'utf8',
    });
    // `other` has no report: the measurement failed for it, so the step is red.
    expect(s.status).toBe(1);
    expect(s.stdout).toContain('::error::No nightly run report for other');
    expect(s.stdout).toContain('::warning::Below the research minimum of 6 searches: demo.');
    expect(readFileSync(summaryFile, 'utf8')).toContain('| demo | live | success | 2 | 1 | 4 | 1 | 1 |');
    expect(JSON.parse(readFileSync(metrics, 'utf8'))).toMatchObject({ trackers: 1, reportsMissing: 1, medianSearches: 2, eventsAdded: 1 });
    expect(existsSync(join(out, 'other.json'))).toBe(false);
  }, 60_000);
});
