/**
 * The freezer (scripts/lib/freezer.ts): a frozen tracker stays active for the
 * site, leaves the nightly and the heavy scan's act matrix, and the light
 * scan thaws it on new coverage. The nightly gate is inline workflow shell
 * and the hourly one a CLI, so both run here against fixture trackers/ trees;
 * the thaw CLI runs with a fake `gh`, and light-scan.yml is checked to call
 * it in the right place.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { main as freezer, type Deps } from '../../scripts/ci/freezer';
import { TrackerConfigSchema } from '../../src/lib/tracker-config';
import { ownerOf } from '../../scripts/ci/state-branch';

const wf = (name: string) => readFileSync(`.github/workflows/${name}`, 'utf8');
const stepNames = (src: string) => [...src.matchAll(/\n\s+- name: (.+)/g)].map(m => m[1].trim());
const step = (src: string, name: string) => {
  const s = src.split(/\n\s+- name: /).find(x => x.startsWith(`${name}\n`));
  if (!s) throw new Error(`step "${name}" not found`);
  return s;
};

/** The `run: |` body of the step called `name`, dedented. */
function stepRun(workflow: string, name: string): string {
  const lines = step(wf(workflow), name).split('\n');
  const runAt = lines.findIndex(l => /^\s+run: \|\s*$/.test(l));
  if (runAt < 0) throw new Error(`step "${name}" has no run: | block`);
  const body = lines.slice(runAt + 1);
  const indent = Math.min(...body.filter(l => l.trim()).map(l => l.match(/^ */)![0].length));
  return body.map(l => l.slice(indent)).join('\n');
}

let root: string;

/** A schema-valid tracker.json (the thaw validates what it writes). */
function tracker(slug: string, extra: Record<string, unknown> = {}) {
  mkdirSync(join(root, 'trackers', slug, 'data'), { recursive: true });
  const config = {
    slug, name: slug, shortName: slug, description: 'd', status: 'active', ...extra,
    temporal: 'live', startDate: '2026-01-01', sections: ['hero'], navSections: [],
    ai: { systemPrompt: 's', searchContext: 'c', enabledSections: [], updateIntervalDays: 1 },
  };
  writeFileSync(join(root, 'trackers', slug, 'tracker.json'), JSON.stringify(config, null, 2) + '\n');
}
const config = (slug: string) => JSON.parse(readFileSync(join(root, 'trackers', slug, 'tracker.json'), 'utf8'));

const FROZEN = { since: '2026-12-01', reason: 'Prune: no event in 75 days (last 2026-10-01, from digest)' };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'freezer-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('schema', () => {
  it('accepts the markers and rejects a malformed one', () => {
    tracker('a', { frozen: FROZEN, thawed: { at: '2026-11-01T03:00:00.000Z', reason: 'r' } });
    expect(TrackerConfigSchema.safeParse(config('a')).success).toBe(true);
    expect(TrackerConfigSchema.safeParse({ ...config('a'), frozen: { since: 'last week', reason: 'r' } }).success).toBe(false);
    expect(TrackerConfigSchema.safeParse({ ...config('a'), frozen: { since: '2026-12-01' } }).success).toBe(false);
    expect(TrackerConfigSchema.safeParse({ ...config('a'), thawed: { at: '2026-11-01', reason: 'r' } }).success).toBe(false);
  });
});

describe('nightly resolve (update-data.yml) skips frozen trackers', () => {
  it('lists the live tracker and not the frozen one', () => {
    tracker('live-one');
    tracker('frozen-one', { frozen: FROZEN });
    const script = stepRun('update-data.yml', 'Resolve eligible trackers');
    const out = join(root, 'gh-output');
    writeFileSync(out, '');
    const r = spawnSync('bash', ['-e', '-c', script], {
      cwd: root,
      env: { ...process.env, GITHUB_OUTPUT: out, MANUAL_SLUG: 'all' },
      encoding: 'utf8',
    });
    expect(r.status, r.stderr).toBe(0);
    const output = Object.fromEntries(readFileSync(out, 'utf8').trim().split('\n').map(l => l.split(/=(.*)/s).slice(0, 2)));
    expect(JSON.parse(output.slugs_json)).toEqual(['live-one']);
    expect(r.stdout).toContain('Skipping frozen-one: frozen');
  });

  it('still runs a frozen tracker when it is named by hand (the thaw dispatch path)', () => {
    tracker('frozen-one', { frozen: FROZEN });
    const out = join(root, 'gh-output');
    writeFileSync(out, '');
    const r = spawnSync('bash', ['-e', '-c', stepRun('update-data.yml', 'Resolve eligible trackers')], {
      cwd: root,
      env: { ...process.env, GITHUB_OUTPUT: out, MANUAL_SLUG: 'frozen-one' },
      encoding: 'utf8',
    });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain('slugs_json=["frozen-one"]');
  });
});

describe('heavy scan plan (scripts/ci/parse-triage-plan.ts) drops frozen trackers', () => {
  it('keeps the live update and drops the frozen one', () => {
    tracker('live-one');
    tracker('frozen-one', { frozen: FROZEN });
    const planPath = join(root, 'plan.json');
    const matrix = join(root, 'matrix.json');
    const out = join(root, 'gh-output');
    const ev = { summary: 's', sources: ['https://example.org/a'], timestamp: '2026-12-08T00:00:00Z' };
    writeFileSync(planPath, JSON.stringify({ updates: [{ tracker: 'live-one', events: [ev] }, { tracker: 'frozen-one', events: [ev] }], newTrackers: [] }));
    writeFileSync(out, '');
    const tsx = join(process.cwd(), 'node_modules', '.bin', 'tsx');
    const r = spawnSync(tsx, [join(process.cwd(), 'scripts', 'ci', 'parse-triage-plan.ts'), planPath, matrix], {
      cwd: root, env: { ...process.env, GITHUB_OUTPUT: out }, encoding: 'utf8',
    });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(readFileSync(matrix, 'utf8')).map((e: { tracker: string }) => e.tracker)).toEqual(['live-one']);
    expect(r.stderr).toContain('frozen-one (frozen): frozen-tracker');
  });
});

// Real light-scan entries (public/_hourly/triage-log-2026-W43.json), re-dated
// to fall after the fixture's freeze date.
const triageEntry = (timestamp: string, title: string, url: string, source: string, sourceTier: number, confidence: number) => ({
  timestamp,
  candidate: { title, url, source, timestamp, matchedTracker: 'frozen-one', feedOrigin: 'rss', sourceTier },
  decision: confidence >= 0.85 ? 'update' : 'defer',
  reason: `light-scan + queued (score ${confidence})`,
  confidence,
  model: null,
  scanType: 'light',
});
const COVERAGE = [
  triageEntry('2026-12-10T10:38:14.000Z', 'GDACS Orange drought alert · Austria, Bosnia & Herzegovina, Belgium',
    'http://www.gdacs.org/report.aspx?eventtype=DR&eventid=1027450#orange', 'gdacs', 1, 1),
  triageEntry('2026-12-10T15:39:02.000Z', 'Protests in Europe have highlighted debt squeeze, with France now paying more to borrow',
    'https://bsky.app/profile/aljazeera.com/post/3m3abc', 'bsky:aljazeera.com', 2, 0.95),
];

describe('freezer CLI (scripts/ci/freezer.ts)', () => {
  function fakeGh(runs: { status: string }[] | 'fail') {
    const calls: string[][] = [];
    const gh = (args: string[]) => {
      calls.push(args);
      if (args[0] === 'run' && args[1] === 'list') {
        if (runs === 'fail') throw new Error('HTTP 403');
        return JSON.stringify(runs);
      }
      return '';
    };
    return { gh, calls };
  }
  const exec = (argv: string[], gh: Deps['gh'], env: NodeJS.ProcessEnv = {}) => {
    const log: string[] = [];
    const output: string[] = [];
    const code = freezer(argv, { gh, log: m => log.push(m), output: l => output.push(l), env });
    return { code, log: log.join('\n'), output: Object.fromEntries(output.map(l => l.split(/=(.*)/s).slice(0, 2))) };
  };
  const paths = () => [
    '--trackers-dir', join(root, 'trackers'),
    '--triage-log', join(root, 'triage-log.json'),
    '--log', join(root, 'freezer-log.json'),
    '--now', '2026-12-10T16:00:00.000Z',
  ];
  const freezerLog = () => JSON.parse(readFileSync(join(root, 'freezer-log.json'), 'utf8'));

  beforeEach(() => {
    tracker('live-one');
    tracker('frozen-one', { frozen: FROZEN });
    tracker('still-quiet', { frozen: FROZEN });
    writeFileSync(join(root, 'triage-log.json'), JSON.stringify({ version: 1, lastPruned: '', entries: COVERAGE }));
  });

  it('thaws on new coverage, logs it, and asks for the nightly when none is in flight', () => {
    const { gh, calls } = fakeGh([{ status: 'completed' }]);
    const { code, output, log } = exec(['thaw', ...paths()], gh);
    expect(code, log).toBe(0);
    expect(config('frozen-one').frozen).toBeUndefined();
    expect(config('frozen-one').thawed).toEqual({
      at: '2026-12-10T16:00:00.000Z',
      reason: '2 independent publishers in 72 h at score >= 0.85 (GDACS, Al Jazeera)',
    });
    expect(TrackerConfigSchema.safeParse(config('frozen-one')).success).toBe(true);
    expect(config('still-quiet').frozen).toEqual(FROZEN);
    expect(output.changed).toBe(join(root, 'trackers', 'frozen-one', 'tracker.json'));
    expect(output.dispatch).toBe('frozen-one');
    expect(calls).toEqual([['run', 'list', '--workflow', 'update-data.yml', '--limit', '20', '--json', 'status']]);

    const entries = freezerLog().entries;
    expect(entries.filter((e: { type: string }) => e.type === 'freeze').map((e: { slug: string }) => e.slug)).toEqual(['frozen-one', 'still-quiet']);
    const thaw = entries.find((e: { type: string }) => e.type === 'thaw');
    expect(thaw).toMatchObject({ slug: 'frozen-one', frozenSince: '2026-12-01', nightly: 'dispatch' });
    expect(thaw.evidence.map((e: { publisher: string }) => e.publisher)).toEqual(['GDACS', 'Al Jazeera']);
  });

  it('defers the nightly while one is queued or running, and when the run list cannot be read', () => {
    for (const runs of [[{ status: 'in_progress' }], 'fail'] as const) {
      tracker('frozen-one', { frozen: FROZEN });
      rmSync(join(root, 'freezer-log.json'), { force: true });
      const { code, output, log } = exec(['thaw', ...paths()], fakeGh(runs as never).gh);
      expect(code).toBe(0);
      expect(config('frozen-one').thawed).toBeDefined();
      expect(output.dispatch).toBe('');
      expect(freezerLog().entries.find((e: { type: string }) => e.type === 'thaw').nightly).toBe('deferred');
      if (runs === 'fail') expect(log).toContain('::warning::could not list update-data.yml runs');
    }
  });

  it('asks GitHub nothing and writes no log when no tracker is frozen', () => {
    rmSync(join(root, 'trackers', 'frozen-one'), { recursive: true });
    rmSync(join(root, 'trackers', 'still-quiet'), { recursive: true });
    const { gh, calls } = fakeGh([]);
    const { code, output } = exec(['thaw', ...paths()], gh);
    expect(code).toBe(0);
    expect(calls).toEqual([]);
    expect(output).toEqual({ changed: '', dispatch: '' });
    expect(existsSync(join(root, 'freezer-log.json'))).toBe(false);
  });

  it('keeps a frozen tracker frozen when nothing new reaches the rule, and asks GitHub nothing', () => {
    writeFileSync(join(root, 'triage-log.json'), JSON.stringify({ version: 1, lastPruned: '', entries: COVERAGE.slice(1) }));
    const { gh, calls } = fakeGh([]);
    const { code, output, log } = exec(['thaw', ...paths()], gh);
    expect(code).toBe(0);
    expect(config('frozen-one').frozen).toEqual(FROZEN);
    expect(output.changed).toBe('');
    expect(calls).toEqual([]);
    expect(log).toContain('frozen-one: stays frozen (1 qualifying publisher(s) in 72 h, 2 needed)');
  });

  it('dispatch runs the nightly for the thawed slugs on main, and refuses anything that is not a slug', () => {
    const { gh, calls } = fakeGh([]);
    expect(exec(['dispatch'], gh, { DISPATCH_SLUGS: 'frozen-one,still-quiet' }).code).toBe(0);
    expect(calls).toEqual([['workflow', 'run', 'update-data.yml', '--ref', 'main', '-f', 'tracker_slug=frozen-one,still-quiet']]);
    expect(exec(['dispatch'], gh, { DISPATCH_SLUGS: 'a;id' }).code).toBe(1);
    expect(exec(['dispatch'], gh, {}).code).toBe(0);
    expect(calls).toHaveLength(1);
  });
});

describe('light-scan.yml wiring', () => {
  const job = () => wf('light-scan.yml').split('\n  scan:\n')[1].split('\n  notify-failure:\n')[0];

  it('thaws after the scan and before the commit, and dispatches the nightly after the commit', () => {
    const names = stepNames(job());
    const at = (n: string) => names.indexOf(n);
    expect(at('Run light scan')).toBeLessThan(at('Thaw frozen trackers with new coverage'));
    expect(at('Thaw frozen trackers with new coverage')).toBeLessThan(at('Commit pending-candidates + triage-log + state'));
    expect(at('Commit pending-candidates + triage-log + state')).toBeLessThan(at('Dispatch the nightly for thawed trackers'));
    expect(step(job(), 'Thaw frozen trackers with new coverage')).toContain('npx tsx scripts/ci/freezer.ts thaw');
    const dispatch = step(job(), 'Dispatch the nightly for thawed trackers');
    expect(dispatch).toContain('npx tsx scripts/ci/freezer.ts dispatch');
    expect(dispatch).toContain("steps.commit.outcome == 'success'");
    expect(dispatch).toContain('DISPATCH_SLUGS: ${{ steps.freezer.outputs.dispatch }}');
  });

  it('pushes the freezer log to state/light-scan and commits the thawed tracker.json files to main first (ADR-0005)', () => {
    // freezer-log.json is scan state: it rides on the light scan's branch.
    expect(ownerOf('freezer-log.json')).toBe('light-scan');
    const commit = step(job(), 'Commit pending-candidates + triage-log + state');
    expect(commit).toContain('THAWED_CONFIGS: ${{ steps.freezer.outputs.changed }}');
    expect(commit).toMatch(/for f in \$THAWED_CONFIGS; do[\s\S]*trackers\/\*\/tracker\.json\) git add -- "\$f"/);
    // The thaw lands on main before the state push records it in the log
    // (which blocks another thaw for 24 h); a failed main push puts the log
    // back to the copy the freezer step started from.
    const mainPush = commit.indexOf('scripts/ci/push-state.sh light-scan-thaw');
    const statePush = commit.indexOf('scripts/ci/state-branch.ts push light-scan');
    expect(mainPush).toBeGreaterThan(0);
    expect(statePush).toBeGreaterThan(mainPush);
    expect(commit).toContain('cp "$before" public/_hourly/freezer-log.json');
    expect(step(job(), 'Thaw frozen trackers with new coverage')).toContain('cp public/_hourly/freezer-log.json "$RUNNER_TEMP/freezer-log.before.json"');
    // Never staged on main.
    expect(commit).not.toMatch(/git add[^\n]*freezer-log/);
  });
});
