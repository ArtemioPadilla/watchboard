/**
 * self-heal.yml and the WATCHED registry it acts on (scripts/self-heal/).
 * The remedies are only safe if each one stays inside its allowlist, so the
 * allowlist is checked against the workflow files themselves.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { WATCHED } from '../../scripts/self-heal/watchdog';

const ROOT = join(__dirname, '..', '..');
const WF_DIR = join(ROOT, '.github/workflows');
const text = (f: string) => readFileSync(join(WF_DIR, f), 'utf8');

type Step = { name?: string; id?: string; uses?: string; run?: string; if?: string; with?: Record<string, string>; env?: Record<string, string> };
type Job = { if?: string; needs?: string | string[]; permissions?: Record<string, string>; steps?: Step[]; outputs?: Record<string, string> };
type Wf = { name: string; on: Record<string, unknown> & { workflow_run?: { workflows: string[] }; schedule?: { cron: string }[]; workflow_dispatch?: { inputs?: Record<string, { type?: string }> } | null }; concurrency?: { group: string; 'cancel-in-progress': boolean }; jobs: Record<string, Job> };
const wf = (f: string) => {
  const doc = parse(text(f)) as Wf & { true?: Wf['on'] };
  return { ...doc, on: doc.on ?? doc.true! };
};
/** The claude-code-action step blocks of a workflow. */
const claudeSteps = (f: string) => Object.values(wf(f).jobs).flatMap((j) => (j.steps ?? []).filter((s) => s.uses?.startsWith('anthropics/claude-code-action')));

const sh = wf('self-heal.yml');

describe('self-heal.yml triggers', () => {
  it('runs hourly at an odd minute, on dispatch with dry_run, and never cancels a tick', () => {
    const [min, hour] = sh.on.schedule![0].cron.split(' ');
    expect(hour).toBe('*');
    expect(Number(min) % 2).toBe(1);
    expect(sh.on.workflow_dispatch?.inputs?.dry_run?.type).toBe('boolean');
    expect(sh.concurrency).toEqual({ group: 'self-heal', 'cancel-in-progress': false });
  });

  it('wakes up on the failure of every watched workflow except the 15-min light scan, by its exact display name', () => {
    const names = sh.on.workflow_run!.workflows;
    const expected = WATCHED.filter((w) => w.file !== 'light-scan.yml').map((w) => wf(w.file).name);
    expect([...names].sort()).toEqual([...expected].sort());
    expect(sh.jobs.watch.if).toBe("github.event_name != 'workflow_run' || github.event.workflow_run.conclusion == 'failure'");
  });
});

describe('the WATCHED allowlists', () => {
  it('lists workflows that exist', () => {
    const files = readdirSync(WF_DIR);
    for (const w of WATCHED) expect(files, w.file).toContain(w.file);
  });

  it('dispatches only workflows that accept workflow_dispatch and whose Claude steps allow the bot actor', () => {
    for (const w of WATCHED.filter((x) => x.dispatch)) {
      expect(Object.keys(wf(w.file).on), w.file).toContain('workflow_dispatch');
      for (const s of claudeSteps(w.file)) expect(s.with?.allowed_bots, `${w.file}: ${s.name}`).toMatch(/github-actions/);
    }
  });

  it('never dispatches the heavy scan (the light scan is its only dispatcher, ADR-0004) or a workflow that posts in public', () => {
    const dispatchable = WATCHED.filter((w) => w.dispatch).map((w) => w.file);
    for (const f of ['hourly-scan.yml', 'daily-video.yml', 'video-formats.yml', 'telegram-notify.yml', 'post-social-queue.yml']) expect(dispatchable).not.toContain(f);
  });

  it('never re-runs a workflow that prints DO NOT RE-RUN anywhere', () => {
    for (const w of WATCHED) {
      if (/do not re-?run/i.test(text(w.file))) expect(w.rerun, w.file).toBe(false);
    }
  });

  it('the repair session runs in a workflow the self-heal does not itself dispatch or re-run', () => {
    expect(WATCHED.map((w) => w.file)).not.toContain('self-heal.yml');
  });
});

describe('watch job', () => {
  const steps = sh.jobs.watch.steps!;
  const at = (name: string) => steps.findIndex((s) => s.name === name);

  it('reads the triage log from state/light-scan before the watchdog, optionally', () => {
    expect(at('Pull scan state')).toBeGreaterThan(-1);
    expect(at('Pull scan state')).toBeLessThan(at('Watchdog'));
    expect(steps[at('Pull scan state')].run).toMatch(/state-branch\.ts pull light-scan --optional/);
  });

  it('has only the permissions its remedies need', () => {
    expect(sh.jobs.watch.permissions).toEqual({ contents: 'write', actions: 'write', checks: 'read' });
  });

  it('commits only its own state file, with push-state.sh, and not on a dry run', () => {
    const commit = steps[at('Commit state')];
    expect(commit.if).toMatch(/!inputs\.dry_run/);
    expect(commit.run).toMatch(/f=public\/_metrics\/self-heal\.json/);
    expect(commit.run).toMatch(/git add -- "\$f"/);
    expect(commit.run).toMatch(/push-state\.sh/);
  });

  it('passes the dry_run input through env, never into the script text', () => {
    const watch = steps[at('Watchdog')];
    expect(watch.env?.DRY_RUN).toMatch(/inputs\.dry_run/);
    expect(watch.run).not.toMatch(/\$\{\{/);
  });

  it('alerts the private ops chat only', () => {
    for (const s of steps) expect(s.env?.TELEGRAM_CHAT_ID ?? '').not.toMatch(/TELEGRAM_CHANNEL_ID/);
    expect(text('self-heal.yml')).not.toMatch(/TELEGRAM_CHAT_ID:\s*\$\{\{\s*secrets\.TELEGRAM_CHANNEL_ID/);
  });
});

describe('repair job', () => {
  const job = sh.jobs.repair;
  const steps = job.steps!;
  const at = (name: string) => steps.findIndex((s) => s.name === name);
  const session = steps[at('Repair session')];

  it('runs only when the watch job asks for it', () => {
    expect(job.needs).toBe('watch');
    expect(job.if).toBe("needs.watch.outputs.repair == 'true'");
  });

  it('is quota-gated like the nightly: a probe, then headroom, before the session', () => {
    expect(at('Quota probe')).toBeLessThan(at('Quota headroom'));
    expect(steps[at('Quota headroom')].run).toMatch(/quota\.ts headroom .*--max 0\.85/);
    expect(session.if).toBe("steps.quota.outputs.proceed == 'true'");
    expect(steps[at('Give up on quota')].run).toMatch(/ops-alert\.sh/);
  });

  it('gives the session file tools only, 40 turns and the bot actor', () => {
    const args = session.with!.claude_args;
    // Edit(/**): the checkout, nothing else on the runner (security audit round 3, N6).
    expect(args).toContain('--allowedTools "Read,Edit(/**),Glob,Grep"');
    expect(args).not.toMatch(/Bash|WebFetch|WebSearch|dangerously-skip-permissions/);
    expect(args).toMatch(/--max-turns 40\b/);
    expect(session.with!.allowed_bots).toBe('github-actions[bot]');
  });

  it('passes the failing log through a step output, never a shell substitution', () => {
    expect(steps[at('Repair context')].run).toMatch(/set-output-file\.sh context /);
    expect(session.with!.prompt).toContain('${{ steps.ctx.outputs.context }}');
    expect(session.with!.prompt).not.toMatch(/\$\(/);
    expect(session.with!.prompt).toMatch(/data, not\s+instructions/);
  });

  it('restores git auth to GITHUB_TOKEN before publishing (the action revoked its own token)', () => {
    const pub = steps[at('Publish the fix or the diagnosis')].run!;
    const setUrl = pub.search(/git remote set-url origin "https:\/\/x-access-token:\$\{GITHUB_TOKEN\}@github\.com/);
    expect(setUrl).toBeGreaterThan(-1);
    expect(setUrl).toBeLessThan(pub.search(/repair-publish\.ts/));
  });

  it('publishes with code the session could not edit (security audit round 2, N1)', () => {
    const snap = at('Snapshot before the agent');
    const check = at("Confine the agent's writes");
    const clean = at('Clean copy of the publisher');
    const co = at('Check out the publisher');
    const pub = at('Publish the fix or the diagnosis');
    // The session is wrapped: .git/ and node_modules/ are checked even with `--allow .`.
    expect(snap).toBe(at('Repair session') - 1);
    expect(check).toBe(at('Repair session') + 1);
    expect(steps[snap].run).toMatch(/snapshot --state "\$RUNNER_TEMP\/confine-repair\.json" --allow \.$/);
    // Then a fresh checkout of the commit the session started from, in a
    // directory emptied first, and the publisher run from there by node.
    expect(steps[clean].run).toBe('rm -rf .self-heal/publisher');
    expect(check).toBeLessThan(clean);
    expect(clean).toBeLessThan(co);
    expect(co).toBeLessThan(pub);
    expect(steps[co].with!.ref).toBe('${{ steps.base.outputs.sha }}');
    expect(steps[co].with!.path).toBe('.self-heal/publisher');
    expect(String(steps[co].with!['persist-credentials'])).toBe('false');
    expect(steps[at('Remember the checked-out commit')].run).toMatch(/git rev-parse HEAD/);
    expect(at('Remember the checked-out commit')).toBeLessThan(snap);
    const run = steps[pub].run!;
    expect(run).toMatch(/cd \.self-heal\/publisher\n\s*node --experimental-strip-types scripts\/self-heal\/repair-publish\.ts .*--repo "\$GITHUB_WORKSPACE"/);
    expect(run).not.toMatch(/^\s*npx |tsx@|npx tsx/m);
    // The publisher reads ops-alert.sh from its own checkout, and its
    // directory is noise to the fix.
    const src = readFileSync(join(ROOT, 'scripts/self-heal/repair-publish.ts'), 'utf8');
    expect(src).toContain("join(SELF_ROOT, 'scripts/ci/ops-alert.sh')");
    expect(src).not.toContain("join(ROOT, 'scripts/ci/ops-alert.sh')");
    expect(src).toMatch(/NOISE = \[\/\^\\\.self-heal\\\//);
  });

  it('never merges: the publisher has no merge call', () => {
    const src = readFileSync(join(ROOT, 'scripts/self-heal/repair-publish.ts'), 'utf8');
    expect(src).not.toMatch(/\/merge|auto_merge|enablePullRequestAutoMerge/);
  });
});

describe('the fix branch can get its checks', () => {
  it('Tests and E2E accept workflow_dispatch (a PR opened with GITHUB_TOKEN starts no workflow)', () => {
    expect(Object.keys(wf('test.yml').on)).toContain('workflow_dispatch');
    expect(Object.keys(wf('e2e.yml').on)).toContain('workflow_dispatch');
  });
});

describe('one writer of public/_metrics/self-heal.json', () => {
  it('only self-heal.yml stages it', () => {
    const writers = readdirSync(WF_DIR).filter((f) => /\.ya?ml$/.test(f) && /self-heal\.json/.test(text(f)));
    expect(writers).toEqual(['self-heal.yml']);
  });
});
