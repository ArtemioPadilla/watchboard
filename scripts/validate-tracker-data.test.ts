import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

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
