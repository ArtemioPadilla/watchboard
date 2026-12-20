/**
 * E7-02 (Prune, which now freezes instead of filing issues) and E7-04 (hourly new_tracker lands as a
 * draft plus an approval issue). The CLIs run against fixture trackers/ trees
 * with a fake `gh`, and the workflows are checked to still call them in the
 * right order — a string match on the workflow alone would keep passing after
 * the scripts stopped working, and a script test alone after the workflow
 * stopped calling it.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run as runPrune } from '../../scripts/ci/prune-candidates';
import { main as runDraft } from '../../scripts/ci/draft-tracker';
import { ISSUE_FOOTER } from '../../scripts/lib/draft-tracker';

const wf = (name: string) => readFileSync(`.github/workflows/${name}`, 'utf8');
const stepNames = (src: string) => [...src.matchAll(/\n\s+- name: (.+)/g)].map(m => m[1].trim());
const step = (src: string, name: string) => {
  const s = src.split(/\n\s+- name: /).find(x => x.startsWith(`${name}\n`));
  if (!s) throw new Error(`step "${name}" not found`);
  return s;
};

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lifecycle-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

interface Call {
  args: string[];
  body?: string;
}
function fakeGh(opts: { list?: unknown[]; listFails?: boolean; createFails?: boolean } = {}) {
  const calls: Call[] = [];
  const gh = (args: string[]) => {
    const call: Call = { args };
    calls.push(call);
    if (args[0] === 'issue' && args[1] === 'list') {
      if (opts.listFails) throw new Error('HTTP 403');
      return JSON.stringify(opts.list ?? []);
    }
    if (args[0] === 'issue' && args[1] === 'create') {
      const f = args[args.indexOf('--body-file') + 1];
      call.body = readFileSync(f, 'utf8');
      if (opts.createFails) throw new Error('HTTP 403');
      return 'https://github.com/o/r/issues/99\n';
    }
    return '';
  };
  const created = () => calls.filter(c => c.args[1] === 'create' && c.args[0] === 'issue');
  return { gh, calls, created };
}

describe('Prune (scripts/ci/prune-candidates.ts)', () => {
  function tracker(slug: string, o: { status?: string; temporal?: string; policy?: boolean; quiet?: number; events?: string[]; extra?: Record<string, unknown> }) {
    const dir = join(root, 'trackers', slug, 'data', 'events');
    mkdirSync(dir, { recursive: true });
    const ai: Record<string, unknown> = { systemPrompt: 's', searchContext: 'c', enabledSections: [], updateIntervalDays: 1 };
    if (o.policy) ai.updatePolicy = { escalation: [1, 1, 3, 7, 14, 30, 60, 90], quietThreshold: 0 };
    // A schema-valid config: Prune validates what it writes.
    const config = {
      slug, name: slug, shortName: slug, description: 'd', status: o.status ?? 'active', ...(o.extra ?? {}),
      temporal: o.temporal ?? 'live', startDate: '2026-01-01', sections: ['hero'], navSections: [], ai,
    };
    writeFileSync(join(root, 'trackers', slug, 'tracker.json'), JSON.stringify(config, null, 2) + '\n');
    writeFileSync(join(root, 'trackers', slug, 'data', 'update-log.json'), JSON.stringify({ lastRun: '2026-12-07T00:00:00Z', consecutiveQuietRuns: o.quiet ?? 0 }));
    for (const e of o.events ?? ['2026-12-05']) writeFileSync(join(dir, `${e}.json`), '[]');
  }
  const config = (slug: string) => JSON.parse(readFileSync(join(root, 'trackers', slug, 'tracker.json'), 'utf8'));

  beforeEach(() => {
    tracker('no-policy-quiet', { quiet: 17 }); // paraguay-pena-impeachment's shape
    tracker('policy-quiet', { policy: true, quiet: 10 }); // below the old threshold of 12
    tracker('stale-events', { policy: true, events: ['2026-09-30'] });
    tracker('healthy', { policy: true, quiet: 2 });
    tracker('old-history', { temporal: 'historical', quiet: 40, events: ['2020-01-01'] });
    tracker('done', { status: 'archived', quiet: 70 });
    tracker('already-frozen', { quiet: 30, extra: { frozen: { since: '2026-11-01', reason: 'Prune: earlier' } } });
    tracker('just-thawed', { quiet: 12, extra: { thawed: { at: '2026-11-29T10:00:00.000Z', reason: '2 independent publishers' } } });
  });

  const argv = (...extra: string[]) => ['--trackers-dir', join(root, 'trackers'), '--now', '2026-12-08', ...extra];
  const exec = (args: string[]) => {
    const log: string[] = [];
    const summary: string[] = [];
    const output: string[] = [];
    const code = runPrune(args, { log: m => log.push(m), summary: m => summary.push(m), output: l => output.push(l) });
    return { code, log: log.join('\n'), summary: summary.join('\n'), output };
  };

  it('dry run lists candidates the old inline job skipped, and freezes nothing', () => {
    const { code, log, summary, output } = exec(argv('--dry-run'));
    expect(code).toBe(0);
    for (const slug of ['no-policy-quiet', 'policy-quiet', 'stale-events']) expect(log).toContain(`CANDIDATE ${slug}`);
    expect(log).not.toContain('CANDIDATE healthy');
    expect(log).not.toMatch(/old-history|CANDIDATE done/);
    expect(summary).toContain('3 freeze candidate(s) (dry run)');
    expect(output).toEqual(['frozen=']);
    for (const slug of ['no-policy-quiet', 'policy-quiet', 'stale-events']) expect(config(slug).frozen).toBeUndefined();
  });

  it('--include-archived audits archived trackers without freezing', () => {
    const { code, log } = exec(argv('--include-archived'));
    expect(code).toBe(0);
    expect(log).toContain('CANDIDATE done');
    expect(config('done').frozen).toBeUndefined();
  });

  it('freezes every candidate in its tracker.json, files nothing, and outputs the paths', () => {
    const { code, summary, output, log } = exec(argv());
    expect(code).toBe(0);
    for (const slug of ['no-policy-quiet', 'policy-quiet', 'stale-events']) {
      expect(config(slug).status).toBe('active');
      expect(config(slug).frozen).toEqual({ since: '2026-12-08', reason: expect.stringMatching(/^Prune: /) });
      // Placed right after status, layout kept.
      expect(Object.keys(config(slug)).slice(0, 6)).toEqual(['slug', 'name', 'shortName', 'description', 'status', 'frozen']);
    }
    expect(config('stale-events').frozen.reason).toBe('Prune: no event in 69 days (last 2026-09-30, from partition)');
    expect(config('healthy').frozen).toBeUndefined();
    const paths = output.find(l => l.startsWith('frozen='))!.slice('frozen='.length).split(' ');
    expect(paths.map(p => p.split('/').slice(-2, -1)[0]).sort()).toEqual(['no-policy-quiet', 'policy-quiet', 'stale-events']);
    expect(summary).toMatch(/froze 3 tracker\(s\); 1 were already frozen, 1 in post-thaw grace/);
    expect(log).toContain('skipped   just-thawed: thawed 9 day(s) ago (grace 30 days)');
  });

  it('leaves an already-frozen marker and a recent thaw alone', () => {
    exec(argv());
    expect(config('already-frozen').frozen).toEqual({ since: '2026-11-01', reason: 'Prune: earlier' });
    expect(config('just-thawed').frozen).toBeUndefined();
    expect(config('just-thawed').thawed.at).toBe('2026-11-29T10:00:00.000Z');
  });

  it('refreezes a tracker once the grace period is over, dropping `thawed`', () => {
    const { code } = exec(['--trackers-dir', join(root, 'trackers'), '--now', '2026-12-30']);
    expect(code).toBe(0);
    expect(config('just-thawed').frozen.since).toBe('2026-12-30');
    expect(config('just-thawed').thawed).toBeUndefined();
  });

  it('ends red, and leaves the file alone, when a frozen config would not validate', () => {
    const p = join(root, 'trackers', 'stale-events', 'tracker.json');
    const bad = { ...config('stale-events'), shortName: undefined };
    writeFileSync(p, JSON.stringify(bad, null, 2) + '\n');
    const before = readFileSync(p, 'utf8');
    const { code, log } = exec(argv());
    expect(code).toBe(1);
    expect(log).toContain('::error::could not freeze stale-events');
    expect(readFileSync(p, 'utf8')).toBe(before);
  });
});

describe('tracker-lifecycle.yml prune job', () => {
  const prune = () => wf('tracker-lifecycle.yml').slice(wf('tracker-lifecycle.yml').indexOf('\n  prune:\n'));

  it('runs the script instead of the inline loop that skipped trackers without updatePolicy', () => {
    const p = prune();
    expect(p).toContain('npx tsx scripts/ci/prune-candidates.ts');
    expect(p).not.toContain('ESC_LENGTH');
    expect(p).toContain('npm ci');
  });

  it('offers a dry run on manual dispatch', () => {
    const src = wf('tracker-lifecycle.yml');
    expect(src).toMatch(/\n      dry_run:\n[\s\S]*?type: boolean/);
    expect(prune()).toContain('scripts/ci/prune-candidates.ts --dry-run');
  });

  it('commits the markers it wrote, from main, with contents: write and no issue filing', () => {
    const p = prune();
    expect(stepNames(p)).toEqual(['Checkout', 'Freeze dormant trackers', 'Commit the frozen markers']);
    expect(p).toMatch(/permissions:\n\s+contents: write/);
    expect(p).toMatch(/ref: main/);
    const commit = step(p, 'Commit the frozen markers');
    expect(commit).toContain('FROZEN_CONFIGS: ${{ steps.prune.outputs.frozen }}');
    expect(commit).toContain('git add -- "$f"');
    expect(commit).toContain('bash scripts/ci/push-state.sh prune-freeze');
    expect(p).not.toMatch(/gh issue|issues: write/);
  });
});

describe('draft tracker CLI (scripts/ci/draft-tracker.ts)', () => {
  const slug = 'paraguay-pena-impeachment';
  const seed = (status = 'active') => {
    mkdirSync(join(root, 'trackers', slug), { recursive: true });
    const c = JSON.parse(readFileSync(`trackers/${slug}/tracker.json`, 'utf8'));
    c.status = status;
    writeFileSync(join(root, 'trackers', slug, 'tracker.json'), JSON.stringify(c));
  };
  const exec = (cmd: string, gh = fakeGh(), env: NodeJS.ProcessEnv = {}) => {
    const log: string[] = [];
    const code = runDraft([cmd, slug], { gh: gh.gh, env, root, log: m => log.push(m) });
    return { code, log: log.join('\n'), gh };
  };
  const written = () => JSON.parse(readFileSync(join(root, 'trackers', slug, 'tracker.json'), 'utf8'));

  it('mark writes status draft and an update policy', () => {
    seed('active');
    expect(exec('mark').code).toBe(0);
    expect(written().status).toBe('draft');
    expect(written().ai.updatePolicy.escalation).toEqual([1, 1, 3, 7, 14, 30]);
  });

  it('mark fails on an invalid config and leaves the file alone', () => {
    seed('active');
    const p = join(root, 'trackers', slug, 'tracker.json');
    const bad = { ...written(), shortName: undefined };
    writeFileSync(p, JSON.stringify(bad));
    const { code, log } = exec('mark');
    expect(code).toBe(1);
    expect(log).toContain('::error::');
    expect(written().status).toBe('active');
  });

  it('issue opens one approval issue for a draft, with the footer', () => {
    seed('draft');
    const gh = fakeGh();
    const entry = JSON.stringify({ triggerEvent: { summary: 'Peña resigns', sources: ['https://apnews.com/a'] } });
    const { code } = exec('issue', gh, { ENTRY_DATA: entry, SHOULD_SEED: 'true', GITHUB_REPOSITORY: 'o/r' });
    expect(code).toBe(0);
    const [c] = gh.created();
    expect(c.args).toContain('[Draft] New tracker awaiting approval: paraguay-pena-impeachment');
    expect(c.args).toContain('draft-tracker,auto-triage');
    expect(c.body).toContain('Peña resigns');
    expect(c.body!.endsWith('\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_')).toBe(true);
  });

  it('issue does not duplicate an open approval issue', () => {
    seed('draft');
    const gh = fakeGh({ list: [{ number: 7, title: '[Draft] New tracker awaiting approval: paraguay-pena-impeachment' }] });
    expect(exec('issue', gh).code).toBe(0);
    expect(gh.created()).toEqual([]);
  });

  it('issue refuses a tracker that is not a draft', () => {
    seed('active');
    const gh = fakeGh();
    expect(exec('issue', gh).code).toBe(1);
    expect(gh.created()).toEqual([]);
  });

  it('issue fails the step when the issue cannot be created', () => {
    seed('draft');
    const { code, log } = exec('issue', fakeGh({ createFails: true }));
    expect(code).toBe(1);
    expect(log).toContain('::error::could not open the approval issue');
  });

  it('rejects an invalid slug before touching the filesystem', () => {
    const log: string[] = [];
    expect(runDraft(['mark', 'a";id;"'], { gh: fakeGh().gh, env: {}, root, log: m => log.push(m) })).toBe(2);
  });
});

describe('hourly-scan.yml new_tracker branch', () => {
  const src = wf('hourly-scan.yml');

  it('asks the model for a draft with an update policy', () => {
    const create = step(src, 'Create new tracker');
    expect(create).toContain('- status: "draft", temporal: "live"');
    expect(create).not.toContain('status: "active"');
    expect(create).toContain('updatePolicy: {escalation: [1, 1, 3, 7, 14, 30], quietThreshold: 0}');
  });

  it('forces draft before anything is committed, and opens the issue after the push', () => {
    const names = stepNames(src);
    const at = (n: string) => {
      const i = names.indexOf(n);
      expect(i, n).toBeGreaterThanOrEqual(0);
      return i;
    };
    expect(at('Create new tracker')).toBeLessThan(at('Mark new tracker as draft'));
    expect(at('Mark new tracker as draft')).toBeLessThan(at('Commit and push'));
    expect(at('Commit and push')).toBeLessThan(at('Open approval issue for draft tracker'));
    expect(at('Open approval issue for draft tracker')).toBeLessThan(at('Trigger seed job'));
  });

  it('both gate steps run only for new_tracker entries and call the CLI', () => {
    const mark = step(src, 'Mark new tracker as draft');
    expect(mark).toContain("if: matrix.entry.type == 'new_tracker'");
    expect(mark).toContain('npx tsx scripts/ci/draft-tracker.ts mark "$TRACKER"');
    const issue = step(src, 'Open approval issue for draft tracker');
    expect(issue).toContain("if: matrix.entry.type == 'new_tracker'");
    expect(issue).toContain('npx tsx scripts/ci/draft-tracker.ts issue "$TRACKER"');
    expect(issue).toContain('ENTRY_DATA: ${{ matrix.entry.data }}');
  });

  it('runs the create agent without --dangerously-skip-permissions or a shell (S-02)', () => {
    const create = step(src, 'Create new tracker');
    const args = create.match(/claude_args: >-\n([\s\S]*?)\n\s+prompt: \|/)?.[1] ?? '';
    expect(args).not.toContain('--dangerously-skip-permissions');
    // Variadic flags first, so nothing after them is read as another tool.
    expect(args.trim().split('\n')[0]).toBe(
      '--allowedTools "Read,Edit(/trackers/${{ matrix.entry.tracker }}/**/*.json),Edit(//tmp/should-seed.txt),Glob,Grep,WebSearch,WebFetch" --add-dir /tmp',
    );
    expect(args).not.toMatch(/Bash/);
    expect(args).toContain("--model ${{ vars.CLAUDE_MODEL || 'claude-sonnet-5-5' }}");
    expect(create).toContain('Do not start sub-agents (Task/Agent) or background tasks');
    expect(create).not.toContain('Run: npx tsx');
  });

  // Per job since security audit round 3 (N5): the workflow default is
  // read-only, and the act job, which files the approval issue, asks for it.
  it('grants issues: write to the act job, not to the whole workflow', () => {
    expect(src).toMatch(/^permissions:\n {2}contents: read\n\n/m);
    const act = src.slice(src.indexOf('\n  act:\n'), src.indexOf('\n  trigger-deploy:\n'));
    expect(act).toMatch(/\n {4}permissions:\n(?: {6}.+\n)*? {6}issues: write/);
  });
});
