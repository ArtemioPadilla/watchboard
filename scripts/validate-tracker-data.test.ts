import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { frozenDayCountKpis, similarColorIssues, whoIssues } from './validate-tracker-data';

const ROOT = resolve(__dirname, '..');
const SCRIPT = join(ROOT, 'scripts/validate-tracker-data.ts');

/** Async spawn: the validator writes a lot to stdout/stderr and the pipes must keep draining. */
function run(
  cwd: string,
  args: string[] = [],
  { slowPipe = false } = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const tsx = join(ROOT, 'node_modules/.bin/tsx');
    // A real pipe whose reader starts late (as `npm run validate-data -- --json | …`
    // can be): the 64 KB pipe buffer fills and the rest of the output is still
    // queued when the validator finishes.
    const child = slowPipe
      ? spawn('sh', ['-c', `"${tsx}" "${SCRIPT}" ${args.join(' ')} | (sleep 1; cat)`], { cwd })
      : spawn(tsx, [SCRIPT, ...args], { cwd });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => done({ code, stdout, stderr }));
  });
}

const event = (id: string, year = '2026') => ({
  id,
  year,
  title: `Event ${id}`,
  type: 'political',
  detail: 'Something happened.',
  sources: [{ name: 'Reuters', tier: 2, url: `https://reuters.com/${id}`, pole: 'western' }],
});

let cwd: string;
let data: string;
const write = (rel: string, value: unknown) => {
  const fp = join(data, rel);
  mkdirSync(join(fp, '..'), { recursive: true });
  writeFileSync(fp, JSON.stringify(value, null, 2) + '\n');
};

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'validate-data-'));
  data = join(cwd, 'trackers', 'demo', 'data');
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

describe('validate-tracker-data: duplicate event IDs', () => {
  it('passes when every event ID in a tracker is unique', async () => {
    write('timeline.json', [{ era: 'E', events: [event('a', 'Apr 1, 2026')] }]);
    write('events/2026-04-30.json', [event('b')]);
    const r = await run(cwd);
    expect(r.stderr).toBe('');
    expect(r.code).toBe(0);
  }, 30_000);

  it('fails with the file, line and ID when two events share an ID', async () => {
    write('timeline.json', [{ era: 'E', events: [event('a', 'Apr 1, 2026'), event('dup-id', 'Apr 30, 2026')] }]);
    write('events/2026-04-30.json', [event('dup-id')]);
    const r = await run(cwd);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('::error file=trackers/demo/data/events/2026-04-30.json,line=2::DUPLICATE [id]');
    expect(r.stderr).toContain('Duplicate event ID "dup-id"');
    expect(r.stderr).toContain('trackers/demo/data/timeline.json:');
  }, 30_000);

  it('treats IDs that only differ in punctuation as duplicates (they share a URL)', async () => {
    write('events/2026-09-15.json', [event('a_b'), event('a-b')]);
    const r = await run(cwd);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('"a_b" and "a-b" make the same URL');
  }, 30_000);

  it('emits complete --json even when the report is larger than a pipe buffer', async () => {
    const many = Array.from({ length: 300 }, (_, i) => event(`dup-${i}`));
    write('events/2026-05-01.json', many);
    write('events/2026-05-02.json', many);
    const r = await run(cwd, ['--json'], { slowPipe: true });
    expect(r.stdout.length).toBeGreaterThan(65_536);
    const report = JSON.parse(r.stdout);
    expect(report.issues.filter((i: { kind: string }) => i.kind === 'duplicate')).toHaveLength(300);
  }, 30_000);
});

const kpi = (id: string, value: string, extra: Record<string, unknown> = {}) => ({
  id, label: `KPI ${id}`, value, color: 'red', source: 'Watchboard calculation', contested: false, ...extra,
});

describe('validate-tracker-data: duplicate KPI IDs', () => {
  it('fails when two KPIs share an ID (yemen-conflict carried one twice, 39 and 75)', async () => {
    write('kpis.json', [kpi('a', '1'), kpi('days-since-truce-broken', '39'), kpi('days-since-truce-broken', '75')]);
    const r = await run(cwd);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('::error file=trackers/demo/data/kpis.json,line=1::DUPLICATE [2.id]');
    expect(r.stderr).toContain('Duplicate KPI ID "days-since-truce-broken" — KPI #2 repeats KPI #1');
  }, 30_000);

  it('passes unique KPI IDs', async () => {
    write('kpis.json', [kpi('a', '1'), kpi('b', '2')]);
    const r = await run(cwd);
    expect(r.code).toBe(0);
  }, 30_000);
});

describe('validate-tracker-data: thumbnails that are not images', () => {
  const withMedia = (id: string, thumbnail: string, url = `https://example.com/story/${id}`) => ({
    ...event(id),
    media: [{ type: 'article', url, thumbnail, source: 'Example' }],
  });

  it('warns once per tracker on stdout and still exits 0', async () => {
    write('events/2026-05-01.json', [
      withMedia('page', 'https://example.com/story/page'), // same as the article URL
      withMedia('wiki', 'https://en.wikipedia.org/wiki/Example'),
      withMedia('ok', 'https://cdn.example.com/photo.jpg'),
    ]);
    const r = await run(cwd);
    expect(r.code).toBe(0);
    expect(r.stderr).toBe('');
    const warnings = r.stdout.split('\n').filter((l) => l.startsWith('::warning'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('file=trackers/demo/data/events/2026-05-01.json');
    expect(warnings[0]).toContain('2 media thumbnail(s) are not images (same-as-page: 1, page-host: 1)');
    expect(warnings[0]).toContain('first: event "page"');
  }, 30_000);

  it('reports them under "warnings" in --json without failing', async () => {
    write('timeline.json', [{ era: 'E', events: [{ ...withMedia('x', 'https://news.google.com/rss/articles/abc'), year: 'Apr 1, 2026' }] }]);
    const r = await run(cwd, ['--json']);
    expect(r.code).toBe(0);
    const report = JSON.parse(r.stdout);
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual([
      expect.objectContaining({ tracker: 'demo', kind: 'thumbnail', count: 1, file: 'trackers/demo/data/timeline.json' }),
    ]);
  }, 30_000);
});

describe('validate-tracker-data: "Days since" KPIs without dayCounter', () => {
  it('warns on stdout, exits 0, and is silent once the KPI counts itself', async () => {
    write('kpis.json', [
      kpi('mencho', '212', { label: 'Days Since El Mencho Killed' }),
      kpi('ok', '657', { label: 'Days since Assad regime fell', dayCounter: { from: '2024-12-08', mode: 'daysSince' } }),
      kpi('other', '5', { label: 'Days of fighting' }),
    ]);
    const r = await run(cwd);
    expect(r.code).toBe(0);
    const warnings = r.stdout.split('\n').filter((l) => l.startsWith('::warning'));
    expect(warnings).toEqual([expect.stringContaining('DAY COUNTER: 1 "Days since" KPI(s) without dayCounter (mencho)')]);
  }, 30_000);

  it('frozenDayCountKpis reads labels only', () => {
    expect(frozenDayCountKpis([{ id: 'a', label: 'Days Since Debut' }, { id: 'b', label: 'Day since x', dayCounter: { from: 'startDate' } }, { id: 'c', label: 'Since 2020' }, null])).toEqual(['a']);
    expect(frozenDayCountKpis({})).toEqual([]);
  });
});

describe('similarColorIssues', () => {
  it('rejects two categories whose colours look alike, naming both', () => {
    const issues = similarColorIssues('reforestation', 'trackers/reforestation/tracker.json', [
      { id: 'mangrove', label: 'Mangrove', color: '#16a085' },
      { id: 'recovery', label: 'Recovery', color: '#1abc9c' },
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0].kind).toBe('color');
    expect(issues[0].message).toContain('"mangrove"');
    expect(issues[0].message).toContain('"recovery"');
  });

  it('accepts distinct colours and a tracker without categories', () => {
    expect(similarColorIssues('x', 'f', [
      { id: 'a', label: 'A', color: '#e74c3c' },
      { id: 'b', label: 'B', color: '#3498db' },
    ])).toEqual([]);
    expect(similarColorIssues('x', 'f', undefined)).toEqual([]);
  });
});

describe('whoIssues', () => {
  const row = (id: string, name: string, role: string) => ({ id, name, role });
  it('a news log and a second row for the same person are errors', () => {
    const rows = [row('a', 'Donald Trump', 'US President'), row('b', 'Donald Trump', 'US President — Day 17'), row('c', 'X Y', 'Minister. '.repeat(12))];
    const r = whoIssues([{ slug: 'iran-conflict', open: true, rows }], new Map());
    expect(r.issues.map((i) => i.field).sort()).toEqual(['b', 'c']);
  });
  it('two topics with different offices for one person, or an office the statements gave to another, are warnings', () => {
    const r = whoIssues([
      { slug: 'lebanon', open: true, rows: [row('a', 'Ann Lee', 'Finance Minister of X')] },
      { slug: 'gaza-war', open: true, rows: [row('a', 'Ann Lee', 'Former Finance Minister of X (2020–2026)')] },
      { slug: 'old-war', open: false, rows: [row('a', 'Ann Lee', 'Student leader')] },
    ], new Map(), (slug) => (slug === 'lebanon' ? ['netanyahu: Gadi Eisenkot holds that office'] : []));
    expect(r.issues).toEqual([]);
    expect(r.warnings.map((w) => [w.tracker, w.count])).toEqual([['lebanon', 1], ['lebanon', 2]]);
  });
});
