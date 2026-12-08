/**
 * E7-02 (Prune that files issues) and E7-04 (hourly new_tracker lands as a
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
  function tracker(slug: string, o: { status?: string; temporal?: string; policy?: boolean; quiet?: number; events?: string[] }) {
    const dir = join(root, 'trackers', slug, 'data', 'events');
    mkdirSync(dir, { recursive: true });
    const ai: Record<string, unknown> = { updateIntervalDays: 1 };
    if (o.policy) ai.updatePolicy = { escalation: [1, 1, 3, 7, 14, 30, 60, 90], quietThreshold: 0 };
    writeFileSync(join(root, 'trackers', slug, 'tracker.json'), JSON.stringify({
      slug, name: slug, status: o.status ?? 'active', temporal: o.temporal ?? 'live', startDate: '2026-01-01', ai,
    }));
    writeFileSync(join(root, 'trackers', slug, 'data', 'update-log.json'), JSON.stringify({ lastRun: '2026-12-07T00:00:00Z', consecutiveQuietRuns: o.quiet ?? 0 }));
    for (const e of o.events ?? ['2026-12-05']) writeFileSync(join(dir, `${e}.json`), '[]');
  }

  beforeEach(() => {
    tracker('no-policy-quiet', { quiet: 17 }); // paraguay-pena-impeachment's shape
    tracker('policy-quiet', { policy: true, quiet: 10 }); // below the old threshold of 12
    tracker('stale-events', { policy: true, events: ['2026-09-30'] });
    tracker('healthy', { policy: true, quiet: 2 });
    tracker('old-history', { temporal: 'historical', quiet: 40, events: ['2020-01-01'] });
    tracker('done', { status: 'archived', quiet: 70 });
  });

  const argv = (...extra: string[]) => ['--trackers-dir', join(root, 'trackers'), '--now', '2026-12-08', ...extra];
  const exec = (args: string[], gh = fakeGh()) => {
    const log: string[] = [];
    const summary: string[] = [];
    const code = runPrune(args, { gh: gh.gh, log: m => log.push(m), summary: m => summary.push(m) });
    return { code, log: log.join('\n'), summary: summary.join('\n'), gh };
  };

  it('dry run lists candidates the old inline job skipped, and files nothing', () => {
    const { code, log, summary, gh } = exec(argv('--dry-run'));
    expect(code).toBe(0);
    for (const slug of ['no-policy-quiet', 'policy-quiet', 'stale-events']) expect(log).toContain(`CANDIDATE ${slug}`);
    expect(log).not.toContain('CANDIDATE healthy');
    expect(log).not.toMatch(/old-history|done/);
    expect(summary).toContain('3 archive candidate(s)');
    expect(gh.calls).toEqual([]);
  });

  it('--include-archived audits archived trackers without filing', () => {
    const { code, log, gh } = exec(argv('--include-archived'));
    expect(code).toBe(0);
    expect(log).toContain('CANDIDATE done');
    expect(gh.created()).toEqual([]);
  });

  it('files one issue per candidate with the footer, skipping existing ones', () => {
    const gh = fakeGh({ list: [{ number: 5, title: '[Prune] Archive candidate: policy-quiet', state: 'OPEN' }] });
    const { code, log } = exec(argv(), gh);
    expect(code).toBe(0);
    const created = gh.created();
    expect(created.map(c => c.args[c.args.indexOf('--title') + 1])).toEqual([
      '[Prune] Archive candidate: stale-events',
      '[Prune] Archive candidate: no-policy-quiet',
    ]);
    for (const c of created) expect(c.body!.endsWith(ISSUE_FOOTER)).toBe(true);
    expect(log).toContain('Skipping policy-quiet: open issue #5');
  });

  it('respects the per-run cap', () => {
    const gh = fakeGh();
    const { log } = exec(argv('--max-issues', '1'), gh);
    expect(gh.created()).toHaveLength(1);
    expect(log).toMatch(/Deferred to next run \(cap 1\): /);
  });

  it('refuses to file blind when the existing-issue lookup fails', () => {
    const gh = fakeGh({ listFails: true });
    const { code } = exec(argv(), gh);
    expect(code).toBe(1);
    expect(gh.created()).toEqual([]);
  });

  it('ends red when an issue cannot be created', () => {
    expect(exec(argv(), fakeGh({ createFails: true })).code).toBe(1);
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

  it('keeps issues: write', () => {
    expect(wf('tracker-lifecycle.yml')).toMatch(/^permissions:\n(?: {2}.+\n)*? {2}issues: write$/m);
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
    expect(args.trim()).toMatch(/^--allowedTools "Read,Write,Edit,Glob,Grep,WebSearch,WebFetch" --add-dir \/tmp\n/);
    expect(args).not.toMatch(/Bash/);
    expect(args).toContain("--model ${{ vars.CLAUDE_MODEL || 'claude-sonnet-5-5' }}");
    expect(create).toContain('Do not start sub-agents (Task/Agent) or background tasks');
    expect(create).not.toContain('Run: npx tsx');
  });

  it('grants issues: write to the workflow token', () => {
    expect(src).toMatch(/^permissions:\n(?: {2}.+\n)*? {2}issues: write/m);
  });
});
