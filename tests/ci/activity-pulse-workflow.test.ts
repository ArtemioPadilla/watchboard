/**
 * The activity pulse and the adaptive cadence in the nightly (update-data.yml,
 * rules in scripts/self-heal/pulse.ts): resolve pulls a country tracker in the
 * news forward and reads the cadence step from public/_metrics/cadence.json;
 * the update job tells the agent why it runs through a step output; finalize
 * moves the cadence and writes the audit. The resolve step's shell runs here
 * against a fixture trackers/ tree (the repository's scripts, ontology and
 * node_modules linked in).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const wf = (name: string) => readFileSync(`.github/workflows/${name}`, 'utf8');
const step = (src: string, name: string) => {
  const s = src.split(/\n\s+- name: /).find((x) => x.startsWith(`${name}\n`));
  if (!s) throw new Error(`step "${name}" not found`);
  return s;
};
function stepRun(workflow: string, name: string): string {
  const lines = step(wf(workflow), name).split('\n');
  const runAt = lines.findIndex((l) => /^\s+run: \|\s*$/.test(l));
  if (runAt < 0) throw new Error(`step "${name}" has no run: | block`);
  const body = lines.slice(runAt + 1);
  const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.match(/^ */)![0].length));
  return body.map((l) => l.slice(indent)).join('\n');
}
/** The text of one job of update-data.yml. */
const job = (name: string) => {
  const src = wf('update-data.yml');
  const start = src.indexOf(`\n  ${name}:\n`);
  const next = src.slice(start + 1).search(/\n  [a-z-]+:\n/);
  return next < 0 ? src.slice(start) : src.slice(start, start + 1 + next);
};

const NOW = Date.now();
const iso = (daysAgo: number) => new Date(NOW - daysAgo * 86_400_000).toISOString();
const day = (daysAgo: number) => iso(daysAgo).slice(0, 10);

let root: string;

function tracker(slug: string, cfg: Record<string, unknown>, lastRunDaysAgo: number, quietRuns = 0) {
  mkdirSync(join(root, 'trackers', slug, 'data', 'events'), { recursive: true });
  writeFileSync(join(root, 'trackers', slug, 'tracker.json'), JSON.stringify({ slug, status: 'active', ...cfg }));
  writeFileSync(
    join(root, 'trackers', slug, 'data', 'update-log.json'),
    JSON.stringify({ lastRun: iso(lastRunDaysAgo), consecutiveQuietRuns: quietRuns, sections: {} }),
  );
}
function events(slug: string, daysAgo: number, titles: string[]) {
  writeFileSync(
    join(root, 'trackers', slug, 'data', 'events', `${day(daysAgo)}.json`),
    JSON.stringify(titles.map((title, i) => ({ id: `${slug}-${daysAgo}-${i}`, title }))),
  );
}
const policy = (...escalation: number[]) => ({ ai: { updatePolicy: { escalation, quietThreshold: 0 } } });

function resolve() {
  const out = join(root, 'gh-output');
  const summary = join(root, 'summary.md');
  writeFileSync(out, '');
  writeFileSync(summary, '');
  const r = spawnSync('bash', ['-e', '-c', stepRun('update-data.yml', 'Resolve eligible trackers')], {
    cwd: root,
    env: { ...process.env, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary, MANUAL_SLUG: 'all', PULSE_MAX_PER_NIGHT: '' },
    encoding: 'utf8',
    timeout: 120_000,
  });
  expect(r.status, r.stderr).toBe(0);
  const output = Object.fromEntries(readFileSync(out, 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)));
  return { output, stdout: r.stdout, stderr: r.stderr, summary: readFileSync(summary, 'utf8') };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pulse-wf-'));
  for (const d of ['scripts', 'src', 'ontology', 'node_modules']) symlinkSync(join(process.cwd(), d), join(root, d));
  for (const f of ['package.json', 'tsconfig.json']) symlinkSync(join(process.cwd(), f), join(root, f));
  mkdirSync(join(root, 'public', '_metrics'), { recursive: true });
  mkdirSync(join(root, 'public', '_hourly'), { recursive: true });
  // Israel: a country tracker on its 365-day step, last visited 25 days ago.
  tracker('israel', { country: 'IL', ...policy(30, 60, 90, 180, 365) }, 25, 4);
  // The news lands in israel-palestine, visited this morning.
  tracker('israel-palestine', { country: 'IL', ...policy(1, 1, 1, 7) }, 0.2);
  // A closed arc named in the same news.
  tracker('world-war-1', { country: 'FR', endDate: '1918-11-11', ...policy(30, 60, 90) }, 40, 2);
  // A quiet tracker nothing names.
  tracker('peru', { country: 'PE', ...policy(30, 60, 90) }, 20);
  events('israel-palestine', 0, [
    "Israel's government collapses as Knesset votes to dissolve",
    'Israeli cabinet approves inquiry',
    'Israeli strikes hit Gaza City',
  ]);
  events('israel-palestine', 1, ['Israel heads to elections', 'Israeli opposition names candidate', 'France recalls envoy to Israel']);
  events('israel-palestine', 2, ['Israeli forces raid Jenin', 'Israel and Hamas trade fire']);
  writeFileSync(
    join(root, 'public', '_hourly', 'triage-log.json'),
    JSON.stringify({
      version: 1,
      entries: [
        { timestamp: iso(0.1), scanType: 'light', decision: 'update', confidence: 0.95, candidate: { title: 'Israel seeks diplomatic reset', url: 'https://example.org/a', matchedTracker: 'israel-palestine', alsoTrackers: ['israel'] } },
      ],
    }),
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// Each case spawns the resolve shell and tsx: slow on a busy runner.
describe('nightly resolve with the activity pulse', { timeout: 120_000 }, () => {
  it('pulls the country tracker in the news forward, not the closed arc nor the quiet tracker', () => {
    const { output, stdout, stderr: resolveStderr, summary } = resolve();
    const slugs = JSON.parse(output.slugs_json) as string[];
    expect(slugs, `${stdout}\n${resolveStderr}`).toContain('israel');
    expect(slugs).not.toContain('israel-palestine'); // visited this morning, not due, and in the cooldown
    expect(slugs).not.toContain('world-war-1');
    expect(slugs).not.toContain('peru');
    expect(stdout).toContain('Eligible: israel (activity pulse)');
    expect(output.pulsed).toBe('israel');
    expect(summary).toMatch(/### Activity pulse[\s\S]*\| israel \| due \|/);
    const decision = JSON.parse(readFileSync('/tmp/pulse/decision.json', 'utf8'));
    expect(decision.due).toEqual(['israel']);
  });

  it('PULSE_MAX_PER_NIGHT=0 pulls nothing', () => {
    const out = join(root, 'gh-output');
    writeFileSync(out, '');
    const r = spawnSync('bash', ['-e', '-c', stepRun('update-data.yml', 'Resolve eligible trackers')], {
      cwd: root,
      env: { ...process.env, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: join(root, 's.md'), MANUAL_SLUG: 'all', PULSE_MAX_PER_NIGHT: '0' },
      encoding: 'utf8',
      timeout: 120_000,
    });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(out, 'utf8')).not.toMatch(/slugs_json=.*"israel"/);
  });

  it('eligibility follows the cadence step of public/_metrics/cadence.json over the quiet runs', () => {
    // peru, last run 20 days ago: two quiet runs say 90 d (not due); the
    // cadence file, which the world moved back to step 0, says 14 d (due).
    tracker('peru', { country: 'PE', ...policy(14, 30, 90) }, 20, 2);
    expect(JSON.parse(resolve().output.slugs_json)).not.toContain('peru');
    writeFileSync(
      join(root, 'public', '_metrics', 'cadence.json'),
      JSON.stringify({ version: 1, updatedAt: iso(1), trackers: { peru: { step: 0, intervalDays: 14, floorDays: 14, ceilingDays: 90, since: iso(1), reason: 'busy world' } }, changes: [] }),
    );
    expect(JSON.parse(resolve().output.slugs_json)).toContain('peru');
  });

  it('a manual run is exactly the slugs asked for: no pull, but the prompts get the headlines', () => {
    const out = join(root, 'gh-output');
    writeFileSync(out, '');
    const r = spawnSync('bash', ['-e', '-c', stepRun('update-data.yml', 'Resolve eligible trackers')], {
      cwd: root,
      env: { ...process.env, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: join(root, 's.md'), MANUAL_SLUG: 'israel,peru' },
      encoding: 'utf8',
      timeout: 120_000,
    });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain('slugs_json=["israel","peru"]');
    const decision = JSON.parse(readFileSync('/tmp/pulse/decision.json', 'utf8'));
    expect(decision).toMatchObject({ contextOnly: true, due: [] });
    expect(decision.entries.find((e: { slug: string }) => e.slug === 'israel')).toMatchObject({ action: 'scheduled' });
  });
});

describe('update-data.yml wiring', () => {
  it('resolve pulls the light-scan state read-only before the pulse, and uploads the decision', () => {
    const resolveJob = job('resolve');
    const names = [...resolveJob.matchAll(/\n\s+- name: (.+)/g)].map((m) => m[1].trim());
    expect(names.indexOf('Pull triage log for the activity pulse')).toBeLessThan(names.indexOf('Resolve eligible trackers'));
    expect(step(resolveJob, 'Pull triage log for the activity pulse')).toContain('state-branch.ts pull light-scan --optional');
    expect(resolveJob).not.toMatch(/state-branch\.ts push/);
    expect(step(resolveJob, 'Resolve eligible trackers')).toContain('PULSE_MAX_PER_NIGHT: ${{ vars.PULSE_MAX_PER_NIGHT || steps.savings.outputs.pulse_max }}');
    expect(step(resolveJob, 'Upload activity pulse decision')).toContain('name: pulse-decision');
    // The ops line goes to the private chat helper, never the public channel.
    const alert = step(resolveJob, 'Tell the ops chat what the activity pulse did');
    expect(alert).toContain('scripts/ci/ops-alert.sh');
    expect(alert).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
    expect(alert).toMatch(/PULSE_FAILED: \$\{\{ steps\.resolve\.outputs\.pulse_failed \}\}/);
  });

  it('the update prompt gets the pulse line as a step output, never a shell substitution', () => {
    const update = job('update');
    expect(stepRun('update-data.yml', 'Build pulse context for prompt')).toContain('set-output-file.sh pulse /tmp/pulse-line.txt');
    const prompt = step(update, 'Update data with Claude Code');
    expect(prompt).toContain('${{ steps.pulse.outputs.pulse }}');
    expect(prompt).not.toMatch(/\$\((?!\.)/);
  });

  it('finalize moves the cadence with the decision and the metrics commit carries its files', () => {
    const fin = job('finalize');
    const s = step(fin, 'Update adaptive frequency state');
    expect(s).toContain('scripts/self-heal/pulse-node.ts cadence');
    expect(s).toContain('--artifacts /tmp/artifacts');
    expect(step(fin, 'Download activity pulse decision')).toContain('name: pulse-decision');
    expect(step(fin, 'Commit and push metrics')).toContain('git add public/_metrics/');
  });
});
