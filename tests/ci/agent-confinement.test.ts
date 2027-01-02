/**
 * Agent security (plan step 5, security audit 2026-12-19): the Claude agents
 * that read the web, or text a model copied from it, run
 *
 *   - with an explicit `--allowedTools` list first in `claude_args`, without
 *     `Bash` and without `--dangerously-skip-permissions` (no agent step keeps
 *     that flag; the quota probes call no tool);
 *   - in a job whose checkout keeps no token in .git/config
 *     (`persist-credentials: false`; pushes set the remote themselves,
 *     tests/ci/push-after-claude-action.test.ts);
 *   - between a `confine-agent-writes.ts snapshot` step right before and a
 *     `check` step right after (`if: !cancelled()`), both with the same
 *     `--allow` list, so anything written outside it is put back before a
 *     later step runs repo code.
 *
 * Security audit round 2 (N1, N2): the list used to be opt-in, so a new agent
 * that nobody added here passed in green (four families did). Now EVERY
 * claude-code-action step must be CONFINED, a PROBE, or EXEMPT with a reason.
 * And every one of them:
 *   - passes `github_token: ${{ github.token }}`, so the session gets the
 *     job's token, scoped by the job's `permissions:`, instead of the Claude
 *     app's installation token; and `allowed_bots`, so the action puts that
 *     token behind a credential helper rather than in .git/config;
 *   - the check runs a copy of the checker kept outside the workspace
 *     (`node "$RUNNER_TEMP/<state>.mjs"`, its sha256 verified first), since
 *     the agent could rewrite scripts/ci/confine-agent-writes.ts or tsx;
 *   - an agent whose `if:` runs after a failure (`!cancelled()`, `always()`)
 *     also requires its snapshot to have succeeded, or it would run unconfined;
 *   - the job sets up Node 22+ before the snapshot (the copy is made with
 *     node's own type stripper);
 *   - an agent that can write under /tmp (`--add-dir /tmp`, or an
 *     `Edit(//tmp/…)` rule) runs in a job with TSX_DISABLE_CACHE=1: tsx keeps
 *     compiled scripts there.
 *
 * Security audit round 3 (N6): the snapshot/check pair only sees the working
 * tree, and a bare `Write` or `Edit` in `--allowedTools` lets the agent write
 * anywhere on the runner: the step's GITHUB_ENV file (`BASH_ENV=…` runs in
 * every later `run:`), another action's dist/, the action's own source,
 * ~/.curlrc. Checked with the CLI the action pins (2.1.345) and 2.1.353, in
 * a throwaway directory:
 *   - `Edit(/path/**)` is the rule for every file-writing tool (Write, Edit,
 *     MultiEdit); "/path" is relative to the directory the CLI runs in (the
 *     checkout), "//path" is absolute. New files and new sub-directories
 *     under it are allowed; `..`, a symlink that leaves it, a sibling with
 *     the same prefix (data-es/ for data/) and everything outside are refused.
 *   - `Write(/path/**)` grants NOTHING (every write is refused), so a rule
 *     spelled that way would silently stop the agent from writing at all.
 *   - `--add-dir` grants no write; Read, Glob and Grep stay unrestricted.
 * So: no agent step may list a bare file-writing tool, every write rule is an
 * `Edit(...)`, and each rule lies inside the paths the confinement step
 * allows, with the same slug expression. The rules are only a boundary in
 * the default permission mode: the action switches to `--permission-mode
 * auto` unless `allowed_bots` is set (checked above), and nothing here may
 * pass a permission mode or project settings of its own.
 *
 * What an agent reads: `Read` stays unrestricted but for `Read(//proc/**)`,
 * denied in every step that has it. /proc/<pid>/environ holds the session's
 * environment, its Claude token and the job's GitHub token included. The CLI
 * refuses those files itself since 2.1.128; this rule does not depend on the
 * version the action pins. A `Read` deny rule also covers Grep and Glob, wins
 * over any allow rule and follows symlinks
 * (code.claude.com/docs/en/permissions).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';

interface Step { id?: string; name?: string; uses?: string; run?: string; if?: string; with?: Record<string, unknown>; env?: Record<string, string> }
interface Job { steps?: Step[]; env?: Record<string, string> }

const load = (f: string) => (parse(readFileSync(join(WF, f), 'utf8')) as { jobs: Record<string, Job> }).jobs;
const isClaude = (s: Step) => String(s.uses ?? '').startsWith('anthropics/claude-code-action');
const key = (f: string, job: string, s: Step) => `${f}#${job}#${s.id ?? s.name}`;

/** Agents whose input reaches them from the web, and the paths each may write. */
const CONFINED: Record<string, string[]> = {
  'update-data.yml#update#update': ['trackers/$SLUG/data/'],
  'update-data.yml#update#update_fallback': ['trackers/$SLUG/data/'],
  'update-data.yml#finalize#fix_agent': ['trackers/'],
  // One file (round 3, N7): the directory is published as is.
  'update-data.yml#finalize#social': ['public/_social/raw-queue.json'],
  'hourly-scan.yml#act#update': ['trackers/$TRACKER/data/'],
  'hourly-scan.yml#act#update_fallback': ['trackers/$TRACKER/data/'],
  'kpi-refresh.yml#refresh#refresh': ['trackers/$SLUG/data/kpis.json'],
  'seed-tracker.yml#seed#Seed tracker with Claude Code': ['trackers/$TRACKER_SLUG/'],
  'init-tracker.yml#init#Initialize tracker with Claude Code': ['trackers/$TRACKER_SLUG/'],
  'init-tracker.yml#seed#Seed tracker with Claude Code': ['trackers/$TRACKER_SLUG/'],
  'batch-init-trackers.yml#init-all#Initialize trackers sequentially': ['README.md', 'trackers/$slug/'],
  'tracker-lifecycle.yml#scout#scout': [],
  'self-review.yml#review#analyse': [],
  // Round 2 (N1): reads raw headlines, writes its plan under /tmp only.
  'hourly-scan.yml#scan#triage-agent': [],
  'hourly-scan.yml#scan#triage-retry': [],
  'translate-data.yml#translate#translate1': ['.translate/'],
  'translate-data.yml#translate#translate2': ['.translate/'],
  'translate-data.yml#translate#translate3': ['.translate/'],
  'video-formats.yml#video#script': ['video/output/formats/script.json'],
  'video-formats.yml#video#translate': ['video/output/formats/es-strings.json'],
  'year-recap.yml#make#pick': ['video/output/recap/$EDITION/picks.json'],
  'year-recap.yml#make#mend': ['video/output/recap/$EDITION/picks.json'],
  'year-recap.yml#make#photo_pick': ['video/output/recap/$EDITION/photo-picks.json'],
  'edition.yml#edition#texts': ['.edition/raw.json'],
  'sections-refresh.yml#heroes#texts': ['.sections/heroes.json'],
  'sections-refresh.yml#sources#find': ['.sections/sources.json'],
  'sections-refresh.yml#history#find': ['.sections/history.json'],
  // Its edits are the product; the check still fails on .git/ and
  // node_modules/, and the publisher runs from a clean checkout.
  'self-heal.yml#repair#session': ['.'],
};

/**
 * The file-writing rules each agent gets, exactly as written in `claude_args`
 * (round 3, N6). Every one must lie inside the agent's CONFINED paths, or be
 * one of the absolute /tmp files below. An agent that is not listed here may
 * not write at all.
 */
const EDIT_RULES: Record<string, string[]> = {
  'update-data.yml#update#update': ['Edit(/trackers/${{ matrix.slug }}/data/**/*.json)'],
  'update-data.yml#update#update_fallback': ['Edit(/trackers/${{ matrix.slug }}/data/**/*.json)'],
  'update-data.yml#finalize#fix_agent': ['Edit(/trackers/**/*.json)'],
  'update-data.yml#finalize#social': ['Edit(/public/_social/raw-queue.json)'],
  'hourly-scan.yml#act#update': ['Edit(/trackers/${{ matrix.entry.tracker }}/data/**/*.json)'],
  'hourly-scan.yml#act#update_fallback': ['Edit(/trackers/${{ matrix.entry.tracker }}/data/**/*.json)'],
  'kpi-refresh.yml#refresh#refresh': ['Edit(/trackers/${{ matrix.slug }}/data/kpis.json)'],
  'seed-tracker.yml#seed#Seed tracker with Claude Code': ['Edit(/trackers/${{ github.event.inputs.tracker_slug }}/**/*.json)'],
  'init-tracker.yml#init#Initialize tracker with Claude Code': ['Edit(/trackers/${{ github.event.inputs.slug }}/**/*.json)'],
  'init-tracker.yml#seed#Seed tracker with Claude Code': ['Edit(/trackers/${{ github.event.inputs.slug }}/**/*.json)'],
  // Built by the snapshot step from the slugs it validated (see the test below).
  'batch-init-trackers.yml#init-all#Initialize trackers sequentially': ['${{ steps.confine.outputs.edit_rules }}'],
  'hourly-scan.yml#scan#triage-agent': ['Edit(//tmp/hourly-action-plan.json)'],
  'hourly-scan.yml#scan#triage-retry': ['Edit(//tmp/hourly-action-plan.json)'],
  'translate-data.yml#translate#translate1': ['Edit(/.translate/out-*.json)'],
  'translate-data.yml#translate#translate2': ['Edit(/.translate/out-*.json)'],
  'translate-data.yml#translate#translate3': ['Edit(/.translate/out-*.json)'],
  'video-formats.yml#video#script': ['Edit(/video/output/formats/script.json)'],
  'video-formats.yml#video#translate': ['Edit(/video/output/formats/es-strings.json)'],
  'year-recap.yml#make#pick': ['Edit(/video/output/recap/${{ matrix.edition }}/picks.json)'],
  'year-recap.yml#make#mend': ['Edit(/video/output/recap/${{ matrix.edition }}/picks.json)'],
  'year-recap.yml#make#photo_pick': ['Edit(/video/output/recap/${{ matrix.edition }}/photo-picks.json)'],
  'edition.yml#edition#texts': ['Edit(/.edition/raw.json)'],
  'sections-refresh.yml#heroes#texts': ['Edit(/.sections/heroes.json)'],
  'sections-refresh.yml#sources#find': ['Edit(/.sections/sources.json)'],
  'sections-refresh.yml#history#find': ['Edit(/.sections/history.json)'],
  'self-heal.yml#repair#session': ['Edit(/**)'],
};

/**
 * Files outside the checkout an agent may write: one exact file under /tmp,
 * which the working-tree check cannot see. Never a directory or a glob.
 */
const ABSOLUTE_RULES: Record<string, string[]> = {
  'hourly-scan.yml#scan#triage-agent': ['Edit(//tmp/hourly-action-plan.json)'],
  'hourly-scan.yml#scan#triage-retry': ['Edit(//tmp/hourly-action-plan.json)'],
};

/** Tools that write files. Bare, they reach the whole runner; as `X(path)` only `Edit(path)` works. */
const FILE_WRITERS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];

/** The comma list of the one `--allowedTools` of a claude_args string ([] when there is none). */
function toolList(args: string): string[] {
  return (args.match(/--allowedTools\s+"([^"]*)"/)?.[1] ?? '').split(',').map((t) => t.trim()).filter(Boolean);
}

/** `Edit(/a/b/**)` → `a/b/**`; null for anything that is not a project-relative Edit rule. */
function relativeRulePath(rule: string): string | null {
  const m = /^Edit\(\/(?!\/)([^()]+)\)$/.exec(rule);
  return m ? m[1] : null;
}

/**
 * Is the rule's path inside one allowlist entry? `$VAR` in the entry is
 * replaced by the expression the snapshot step's environment gives it, so
 * `trackers/$SLUG/data/` only holds a rule that interpolates that same
 * expression. Directory entries hold whatever starts with them; a file entry
 * holds itself; "." holds everything in the checkout.
 */
function insideAllow(rulePath: string, allow: string[], env: Record<string, string>): boolean {
  // Expressions are opaque tokens (they contain braces, which are also glob characters).
  const exprs: string[] = [];
  const mask = (t: string) => t.replace(/\$\{\{[^}]*\}\}/g, (e) => `\u0000${exprs.includes(e) ? exprs.indexOf(e) : exprs.push(e) - 1}\u0000`);
  const masked = mask(rulePath);
  if (masked.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')) return false;
  const fixed = masked.replace(/[*?[{].*$/, ''); // up to the first glob character
  return allow.some((entry) => {
    if (entry === '.') return true;
    const e = mask(entry.replace(/\$\{?([A-Za-z_]+)\}?/g, (_, v: string) => env[v] ?? `<unset ${v}>`));
    return e.endsWith('/') ? fixed.startsWith(e) : masked === e;
  });
}

/** Agent steps that are neither confined nor probes, each with the reason. Keep it empty if you can. */
const EXEMPT: Record<string, string> = {};

/**
 * The one-word quota probes: they read no web content and write nothing, so
 * they are not confined. Since the round-2 audit (N7) they no longer get
 * --dangerously-skip-permissions either: they call no tool, and in print mode
 * a tool nobody allowed is refused, not prompted for.
 */
const PROBES = new Set([
  'credential-canary.yml#canary#claude',
  'kpi-refresh.yml#resolve#quota_probe',
  'sections-refresh.yml#resolve#quota_probe',
  'self-heal.yml#repair#quota_probe',
  'translate-data.yml#translate#quota_probe',
  'update-data.yml#resolve#quota_probe',
]);

const files = readdirSync(WF).filter((f) => /\.ya?ml$/.test(f)).sort();
const all = files.flatMap((f) =>
  Object.entries(load(f)).flatMap(([job, j]) =>
    (j.steps ?? []).map((s, i) => ({ f, job, steps: j.steps!, i, s })).filter((x) => isClaude(x.s)),
  ),
);

/** `--allow` values of a confine step, in order (quotes dropped). */
function allows(run: string): string[] {
  return [...run.matchAll(/--allow\s+("[^"]*"|[^\s)]+)/g)].map((m) => m[1].replace(/^"|"$/g, ''));
}

describe('web-reading agents are confined', () => {
  it('finds every listed agent (a renamed step must be renamed here)', () => {
    const live = new Set(all.map((a) => key(a.f, a.job, a.s)));
    expect(Object.keys(CONFINED).filter((k) => !live.has(k))).toEqual([]);
    expect([...PROBES].filter((k) => !live.has(k))).toEqual([]);
    expect(Object.keys(EXEMPT).filter((k) => !live.has(k))).toEqual([]);
  });

  it('every agent step is confined, a probe, or exempt with a reason (a new one fails here)', () => {
    const unlisted = all.map((a) => key(a.f, a.job, a.s)).filter((k) => !(k in CONFINED) && !PROBES.has(k) && !(k in EXEMPT));
    expect(unlisted).toEqual([]);
    for (const [k, why] of Object.entries(EXEMPT)) expect(why.trim().length, k).toBeGreaterThan(20);
  });

  it("every agent step gets the job's own token and the bot allowance (N2)", () => {
    for (const a of all) {
      const k = key(a.f, a.job, a.s);
      expect(String(a.s.with?.github_token ?? '').replace(/\s+/g, ''), k).toBe('${{github.token}}');
      expect(String(a.s.with?.allowed_bots ?? ''), k).toBe('github-actions[bot]');
    }
  });

  it('an agent that can write under /tmp runs with the tsx cache off', () => {
    let seen = 0;
    for (const a of all) {
      if (!/--add-dir\s+\/tmp\b|Edit\(\/\/tmp\//.test(String(a.s.with?.claude_args ?? ''))) continue;
      seen++;
      const jobs = load(a.f);
      expect(jobs[a.job].env?.TSX_DISABLE_CACHE, key(a.f, a.job, a.s)).toBe('1');
    }
    expect(seen).toBeGreaterThanOrEqual(2);
  });

  // ── Round 3, N6: what an agent may write is a path rule, not a bare tool ──

  it('no agent step lists a bare file-writing tool, or a write rule the CLI ignores', () => {
    const bad: string[] = [];
    for (const a of all) {
      const k = key(a.f, a.job, a.s);
      for (const tool of toolList(String(a.s.with?.claude_args ?? ''))) {
        const name = tool.replace(/\(.*$/, '');
        if (!FILE_WRITERS.includes(name)) continue;
        // Bare = the whole runner. Write(path)/MultiEdit(path) grant nothing: only Edit(path) is a write rule.
        if (tool === name || name !== 'Edit') bad.push(`${k}: ${tool}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('no agent step that reads files may read /proc, where the tokens of the session are', () => {
    let seen = 0;
    for (const a of all) {
      const args = String(a.s.with?.claude_args ?? '');
      if (!toolList(args).some((t) => /^(Read|Glob|Grep)\b/.test(t))) continue;
      seen++;
      const denied = [...args.matchAll(/--disallowedTools\s+"([^"]*)"/g)].map((m) => m[1]);
      expect(denied, key(a.f, a.job, a.s)).toEqual(['Read(//proc/**)']);
    }
    expect(seen).toBeGreaterThanOrEqual(20);
  });

  it('no agent step can widen its tools another way (second list, permission mode, settings, inputs)', () => {
    for (const a of all) {
      const k = key(a.f, a.job, a.s);
      const args = String(a.s.with?.claude_args ?? '');
      expect((args.match(/--allowed-?[tT]ools\b/g) ?? []).length, `${k}: one --allowedTools at most`).toBeLessThanOrEqual(1);
      expect(args, k).not.toMatch(/--allowed-tools\b/);
      // acceptEdits, auto and bypassPermissions all approve writes the rules refuse.
      expect(args, k).not.toMatch(/--permission-mode|--settings\b|--setting-sources/);
      for (const input of ['settings', 'allowed_tools', 'additional_permissions', 'path_to_claude_code_executable']) {
        expect(a.s.with?.[input], `${k}: with.${input}`).toBeUndefined();
      }
    }
    // The action loads the repository's own Claude settings: an allow rule
    // there would be added to every agent's list.
    for (const f of ['.claude/settings.json', '.claude/settings.local.json']) {
      if (!existsSync(f)) continue;
      const perms = (JSON.parse(readFileSync(f, 'utf8')) as { permissions?: { allow?: string[]; defaultMode?: string } }).permissions ?? {};
      expect((perms.allow ?? []).filter((r) => /^(Write|Edit|MultiEdit|NotebookEdit|Bash)\b/.test(r)), f).toEqual([]);
      expect(perms.defaultMode, f).toBeUndefined();
    }
  });

  it('every agent has exactly the write rules listed for it, and one that is not listed has none', () => {
    expect(Object.keys(EDIT_RULES).filter((k) => !(k in CONFINED))).toEqual([]);
    for (const a of all) {
      const k = key(a.f, a.job, a.s);
      const tools = toolList(String(a.s.with?.claude_args ?? ''));
      const writes = tools.filter((t) => /^Edit\(/.test(t) || /^\$\{\{/.test(t));
      expect(writes, k).toEqual(EDIT_RULES[k] ?? []);
      // Nothing but tool names, Edit rules and the batch job's output: no other rule syntax.
      for (const t of tools) expect(t, k).toMatch(/^([A-Za-z]+|Edit\([^()]+\)|\$\{\{ steps\.confine\.outputs\.edit_rules \}\})$/);
    }
  });

  it("each write rule lies inside the agent's confinement allowlist, with the same slug expression", () => {
    for (const [k, rules] of Object.entries(EDIT_RULES)) {
      const a = all.find((x) => key(x.f, x.job, x.s) === k)!;
      const before = a.steps[a.i - 1];
      const job = load(a.f)[a.job];
      const env = { ...(job.env ?? {}), ...(before.env ?? {}) };
      const absolute = ABSOLUTE_RULES[k] ?? [];
      for (const rule of rules) {
        if (rule.startsWith('${{')) continue; // the batch job, below
        if (absolute.includes(rule)) {
          // One exact file under /tmp: no glob, no directory, no "..".
          expect(rule, k).toMatch(/^Edit\(\/\/tmp\/[A-Za-z0-9._-]+\)$/);
          continue;
        }
        const p = relativeRulePath(rule);
        expect(p, `${k}: ${rule} is not Edit(/<path in the checkout>)`).not.toBeNull();
        expect(insideAllow(p!, CONFINED[k], env), `${k}: ${rule} is outside ${JSON.stringify(CONFINED[k])}`).toBe(true);
      }
    }
  });

  it('the containment check itself refuses what it should', () => {
    const env = { SLUG: '${{ matrix.slug }}' };
    const allow = ['trackers/$SLUG/data/'];
    expect(insideAllow('trackers/${{ matrix.slug }}/data/**/*.json', allow, env)).toBe(true);
    expect(insideAllow('trackers/${{ matrix.slug }}/data/kpis.json', allow, env)).toBe(true);
    expect(insideAllow('trackers/${{ matrix.slug }}/**', allow, env)).toBe(false); // wider than data/
    expect(insideAllow('trackers/${{ matrix.slug }}/data-es/**', allow, env)).toBe(false);
    expect(insideAllow('trackers/${{ github.event.inputs.slug }}/data/**', allow, env)).toBe(false); // another expression
    expect(insideAllow('trackers/**', allow, env)).toBe(false);
    expect(insideAllow('trackers/${{ matrix.slug }}/data/../../../scripts/**', allow, env)).toBe(false);
    expect(insideAllow('**', allow, env)).toBe(false);
    expect(insideAllow('**', ['.'], env)).toBe(true);
    expect(insideAllow('public/_social/raw-queue.json', ['public/_social/raw-queue.json'], {})).toBe(true);
    expect(insideAllow('public/_social/*.json', ['public/_social/raw-queue.json'], {})).toBe(false);
    expect(insideAllow('public/_social/x.html', ['public/_social/raw-queue.json'], {})).toBe(false);
    expect(relativeRulePath('Edit(//tmp/x.json)')).toBeNull();
    expect(relativeRulePath('Edit(~/x.json)')).toBeNull();
    expect(relativeRulePath('Edit(/a/**)')).toBe('a/**');
  });

  it('the batch job builds its write rules from the slugs its snapshot step validated', () => {
    const a = all.find((x) => key(x.f, x.job, x.s) === 'batch-init-trackers.yml#init-all#Initialize trackers sequentially')!;
    const run = a.steps[a.i - 1].run ?? '';
    // Kebab-case only, before anything is built from a slug.
    expect(run).toContain('const re = /^[a-z0-9][a-z0-9-]{0,59}$/;');
    expect(run).toContain('RULES="Edit(/README.md)"');
    // The allowlist entry and the rule come from the same loop variable.
    expect(run).toContain('ARGS+=(--allow "trackers/$slug/")\n  RULES="$RULES,Edit(/trackers/$slug/**/*.json)"\ndone');
    expect(run).toContain('echo "edit_rules=$RULES" >> "$GITHUB_OUTPUT"');
    expect(a.steps[a.i - 1].id).toBe('confine');
  });

  it('no agent step skips permissions, the quota probes included', () => {
    const bad = all
      .filter((a) => String(a.s.with?.claude_args ?? '').includes('--dangerously-skip-permissions'))
      .map((a) => key(a.f, a.job, a.s));
    expect(bad).toEqual([]);
  });

  for (const [k, allow] of Object.entries(CONFINED)) {
    describe(k, () => {
      const a = all.find((x) => key(x.f, x.job, x.s) === k)!;

      it('lists its tools first, with no shell', () => {
        const args = String(a.s.with?.claude_args ?? '').trim();
        expect(args).toMatch(/^--allowedTools "[^"]+"/);
        const tools = args.match(/^--allowedTools "([^"]+)"/)![1].split(',').map((t) => t.replace(/\(.*$/, ''));
        for (const banned of ['Bash', 'Task', 'Agent']) expect(tools).not.toContain(banned);
      });

      it('runs in a job whose checkout keeps no token', () => {
        const checkouts = a.steps.filter((s) => String(s.uses ?? '').startsWith('actions/checkout@'));
        expect(checkouts.length).toBeGreaterThan(0);
        for (const c of checkouts) expect(c.with?.['persist-credentials'], `${k} checkout`).toBe(false);
      });

      it('is wrapped by a snapshot right before and a check right after, with the same allowlist', () => {
        const before = a.steps[a.i - 1];
        const after = a.steps[a.i + 1];
        const state = (before.run ?? '').match(/scripts\/ci\/confine-agent-writes\.ts snapshot --state "\$RUNNER_TEMP\/([\w-]+\.json)"/)?.[1];
        expect(state, 'snapshot step').toBeTruthy();
        // The check runs the copy the snapshot made, after verifying it.
        const run = after.run ?? '';
        const verify = run.indexOf(`echo "$CONFINE_CHECKER  $RUNNER_TEMP/${state}.mjs" | sha256sum --check --status`);
        const exec = run.indexOf(`node "$RUNNER_TEMP/${state}.mjs" check --state "$RUNNER_TEMP/${state}" --sha "$CONFINE_SHA"`);
        expect(verify, 'sha256sum of the checker copy').toBeGreaterThan(-1);
        expect(exec, 'node runs the checker copy').toBeGreaterThan(verify);
        expect(run).not.toMatch(/npx|tsx|scripts\/ci\/confine-agent-writes/);
        expect(after.if ?? '').toMatch(new RegExp(`!cancelled\\(\\) && steps\\.${before.id}\\.outcome == 'success'`));
        expect(after.env?.CONFINE_SHA).toBe(`\${{ steps.${before.id}.outputs.sha }}`);
        expect(after.env?.CONFINE_CHECKER).toBe(`\${{ steps.${before.id}.outputs.checker }}`);
        // The batch job builds its list in a loop over the new slugs.
        expect(allows(before.run ?? '').sort()).toEqual([...allow].sort());
        expect(allows(after.run ?? '').sort()).toEqual([...allow].sort());
      });

      it('never runs unconfined: an agent that runs after a failure needs its snapshot', () => {
        const before = a.steps[a.i - 1];
        const cond = String(a.s.if ?? '');
        if (/!cancelled\(\)|always\(\)/.test(cond)) {
          expect(cond).toContain(`steps.${before.id}.outcome == 'success'`);
        }
        // Same gate otherwise: the snapshot runs whenever the agent would.
        if (cond && !/!cancelled\(\)|always\(\)/.test(cond)) expect(String(before.if ?? '')).toBe(cond);
      });

      it('sets up Node 22 or later before the snapshot (the checker copy is type-stripped by node)', () => {
        const setup = a.steps.findIndex((s) => String(s.uses ?? '').startsWith('actions/setup-node@'));
        expect(setup).toBeGreaterThan(-1);
        expect(setup).toBeLessThan(a.i - 1);
        expect(Number(String(a.steps[setup].with?.['node-version'] ?? '0').replace(/\D.*$/, ''))).toBeGreaterThanOrEqual(22);
      });
    });
  }
});
