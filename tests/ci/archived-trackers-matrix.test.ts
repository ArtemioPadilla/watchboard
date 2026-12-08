/**
 * Archived trackers (E7-01) must never reach the nightly or the hourly update
 * matrix. Both gates live as inline scripts in workflow YAML, so these tests
 * extract the real step script and run it against a fixture trackers/ tree:
 * a string match on the YAML would keep passing after the check stopped
 * working.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const wf = (name: string) => readFileSync(`.github/workflows/${name}`, 'utf8');

/** The `run: |` body of the step called `name`, dedented. */
function stepRun(workflow: string, name: string): string {
  const steps = wf(workflow).split(/\n\s+- name: /);
  const step = steps.find(s => s.startsWith(`${name}\n`));
  if (!step) throw new Error(`step "${name}" not found in ${workflow}`);
  const lines = step.split('\n');
  const runAt = lines.findIndex(l => /^\s+run: \|\s*$/.test(l));
  if (runAt < 0) throw new Error(`step "${name}" has no run: | block`);
  const body = lines.slice(runAt + 1);
  const indent = Math.min(...body.filter(l => l.trim()).map(l => l.match(/^ */)![0].length));
  return body.map(l => l.slice(indent)).join('\n');
}

let root: string;

function tracker(slug: string, status: string, ai: Record<string, unknown> = {}) {
  mkdirSync(join(root, 'trackers', slug, 'data'), { recursive: true });
  writeFileSync(
    join(root, 'trackers', slug, 'tracker.json'),
    JSON.stringify({ slug, status, ai: { updateIntervalDays: 1, ...ai } }),
  );
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'archived-matrix-'));
  tracker('live-one', 'active');
  tracker('done-one', 'archived');
  tracker('wip-one', 'draft');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('nightly resolve (update-data.yml)', () => {
  it('lists only active trackers as eligible', () => {
    const script = stepRun('update-data.yml', 'Resolve eligible trackers')
      .replace("${{ github.event.inputs.tracker_slug || 'all' }}", 'all');
    expect(script).not.toContain('${{');
    const out = join(root, 'gh-output');
    writeFileSync(out, '');
    const r = spawnSync('bash', ['-e', '-c', script], {
      cwd: root,
      env: { ...process.env, GITHUB_OUTPUT: out },
      encoding: 'utf8',
    });
    expect(r.status, r.stderr).toBe(0);
    const output = Object.fromEntries(
      readFileSync(out, 'utf8').trim().split('\n').map(l => l.split(/=(.*)/s).slice(0, 2)),
    );
    expect(JSON.parse(output.slugs_json)).toEqual(['live-one']);
  });
});

describe('hourly triage parse (hourly-scan.yml)', () => {
  function runParse(plan: unknown) {
    const step = stepRun('hourly-scan.yml', 'Parse triage results');
    const m = step.match(/node -e "\n([\s\S]*?)\n\s*" >> "\$GITHUB_OUTPUT"/);
    if (!m) throw new Error('node -e script not found in Parse triage results');
    // bash passes a double-quoted string through unchanged only when it holds
    // none of these; if one appears, this test must learn to expand it.
    expect(m[1]).not.toMatch(/[$`\\"]/);
    const planPath = join(root, 'plan.json');
    const triagePath = join(root, 'triage-plan.json');
    expect(m[1]).toContain("'/tmp/hourly-action-plan.json'");
    expect(m[1]).toContain("'/tmp/triage-plan.json'");
    const js = m[1]
      .replaceAll("'/tmp/hourly-action-plan.json'", JSON.stringify(planPath))
      .replaceAll("'/tmp/triage-plan.json'", JSON.stringify(triagePath));
    writeFileSync(planPath, JSON.stringify(plan));
    const r = spawnSync(process.execPath, ['-e', js], { cwd: root, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    return { stdout: r.stdout, stderr: r.stderr, entries: JSON.parse(readFileSync(triagePath, 'utf8')) };
  }

  const ev = { summary: 's', sources: ['https://example.org/a'], timestamp: '2026-12-08T00:00:00Z' };

  it('drops updates for archived, draft and unknown trackers', () => {
    const { entries, stderr } = runParse({
      updates: [
        { tracker: 'live-one', events: [ev] },
        { tracker: 'done-one', events: [ev] },
        { tracker: 'wip-one', events: [ev] },
        { tracker: 'no-such-tracker', events: [ev] },
      ],
      newTrackers: [],
    });
    expect(entries.map((e: { tracker: string }) => e.tracker)).toEqual(['live-one']);
    expect(stderr).toContain('done-one (archived)');
    expect(stderr).toContain('wip-one (draft)');
    expect(stderr).toContain('no-such-tracker');
  });

  it('writes only name=value lines to stdout (it is appended to GITHUB_OUTPUT)', () => {
    const { stdout } = runParse({
      updates: [
        { tracker: 'done-one', events: [ev] },
        { tracker: 'no-such-tracker', events: [ev] },
      ],
      newTrackers: [],
    });
    const lines = stdout.trim().split('\n');
    for (const l of lines) expect(l).toMatch(/^[a-z_]+=/);
    expect(lines).toContain('has_actions=false');
  });
});
