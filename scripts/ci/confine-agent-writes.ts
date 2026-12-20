#!/usr/bin/env tsx
/**
 * confine-agent-writes.ts — undo what a Claude agent wrote outside the paths
 * its job is allowed to change.
 *
 * The agents that read the web (the nightly update, the hourly act job, seed,
 * init) edit files with Read/Write/Edit and no shell, but Write and Edit are
 * not limited to a directory. A page that talks the model into writing
 * `scripts/settle-run-meta.ts` would have that code run by the next
 * `npx tsx` step of the same job, with the job's token. So the job takes a
 * snapshot right before the agent and checks right after it:
 *
 *   - id: confine
 *     run: npx tsx scripts/ci/confine-agent-writes.ts snapshot --state "$RUNNER_TEMP/confine.json" --allow "trackers/$SLUG/data/"
 *   - uses: anthropics/claude-code-action@v1 …
 *   - run: npx tsx scripts/ci/confine-agent-writes.ts check --state "$RUNNER_TEMP/confine.json" --sha "$CONFINE_SHA" --allow "trackers/$SLUG/data/"
 *     env: { CONFINE_SHA: ${{ steps.confine.outputs.sha }} }
 *
 * `check` puts every path outside the allowlist back as it was at the
 * snapshot, with a `::warning::` naming it:
 *   - a file that was already dirty at the snapshot (the nightly finalize has
 *     staged data and written metrics before its fix agent runs) gets the
 *     content it had then, kept in the state file;
 *   - a tracked file that was clean is checked out from the index;
 *   - an untracked file that did not exist is deleted;
 *   - a gitignored file written after the snapshot is deleted;
 *   - a write under node_modules/ or .git/ (hooks) cannot be restored file by
 *     file: the hook is deleted and node_modules/ removed whole, so no later
 *     step (an `if: always()` one included) runs that code, and `check`
 *     exits 1 to stop the job.
 *
 * The state file lives outside the workspace and its sha256 travels as a step
 * output, which the agent cannot change; a state file that does not match is
 * an error. Exit 0 = nothing or only reverted paths, 1 = unrecoverable write
 * or tampered state, 2 = usage.
 *
 * Security audit round 2 (N1, N2) added three things:
 *
 *   - The check does not run this file from the workspace. The agent could
 *     rewrite it (or tsx under node_modules/) and the check would then be its
 *     code. `snapshot` writes a type-stripped copy next to the state file,
 *     `<state>.mjs`, which needs only node and the standard library, and puts
 *     its sha256 in the `checker` output; the check step verifies it with
 *     sha256sum before running it with node:
 *
 *       run: |
 *         echo "$CONFINE_CHECKER  $RUNNER_TEMP/confine.json.mjs" | sha256sum --check --status
 *         node "$RUNNER_TEMP/confine.json.mjs" check --state "$RUNNER_TEMP/confine.json" --sha "$CONFINE_SHA" --allow …
 *       env: { CONFINE_SHA: …outputs.sha, CONFINE_CHECKER: …outputs.checker }
 *
 *   - .git/config. A `core.fsmonitor`, `core.hooksPath`, alias, filter driver
 *     or include written there runs a command at the next `git status` — this
 *     script's own included. `snapshot` keeps the file; `check` compares it
 *     (read with `git config --file`, which parses and runs nothing) before
 *     any other git call. claude-code-action itself sets user.name/email, the
 *     origin URL and its credential helper during the step; those keys are
 *     accepted only with the values the action writes. Anything else puts the
 *     snapshot's file back and fails the job, like a planted hook. Every git
 *     call here also passes `-c core.fsmonitor=false -c core.hooksPath=/dev/null`.
 *
 *   - `--allow .` allows the whole working tree (the self-heal repair session,
 *     whose edits are the product) while still checking .git/ and
 *     node_modules/, which no allowlist entry ever covers.
 *
 * Round 3 (N6): this check only sees the working tree, and a bare `Write` or
 * `Edit` in `--allowedTools` writes anywhere on the runner. The first line of
 * defence is now the agent's own rule, `Edit(/<same path>/**)`, which the CLI
 * enforces everywhere; this script stays as the second one for the working
 * tree. Because the rule interpolates the same slug as `--allow`, an entry
 * with anything but plain path characters is refused (`allowEntryProblem`),
 * exit 2, before the agent runs. tests/ci/agent-confinement.test.ts holds
 * each agent's rules inside its allowlist.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface StatusEntry {
  /** two-letter porcelain code, e.g. ' M', '??', 'D ', 'R ' */
  code: string;
  path: string;
}

export interface ConfineState {
  version: 2;
  startedAt: number;
  allow: string[];
  /** Paths outside the allowlist that were dirty at the snapshot: base64 content, or null when absent. */
  backup: Record<string, string | null>;
  /** .git/config and every file it includes, at the snapshot: absolute path → base64 content, or null when absent. */
  gitConfig: Record<string, string | null>;
}

export type Action =
  | { kind: 'restore-backup'; path: string }
  | { kind: 'checkout'; path: string }
  | { kind: 'delete'; path: string; why: 'untracked' | 'ignored' }
  | { kind: 'unrecoverable'; path: string };

/** The allowlist entry for the whole working tree (never .git/ or node_modules/). */
export const ALL = '.';

/** Normalises an allowlist entry: repo-relative, forward slashes, no leading "./"; "." or "./" = ALL. */
export function normaliseAllow(entry: string): string {
  const e = entry.trim().replace(/\\/g, '/');
  if (e === '.' || e === './') return ALL;
  return e.replace(/^\.\//, '').replace(/^\/+/, '');
}

/**
 * Why an allowlist entry is refused, or null. The entries are built from
 * workflow context (`--allow "trackers/$SLUG/data/"`), and the same slug is
 * interpolated into the agent's own write rule right after this step
 * (`--allowedTools "Read,Edit(/trackers/<slug>/data/**),…"`, security audit
 * round 3, N6). A slug holding `)`, `,`, a quote, a space or `*` would turn
 * that rule into other rules, a bare `Bash` included, so anything but plain
 * path characters stops the snapshot, and with it the agent.
 */
export function allowEntryProblem(entry: string): string | null {
  if (entry === ALL) return null;
  if (!/^[A-Za-z0-9._\/-]+$/.test(entry)) return 'only letters, digits, ".", "_", "-" and "/" are accepted';
  const segments = entry.replace(/\/$/, '').split('/');
  if (segments.some((seg) => seg === '')) return 'empty path segment (an unset slug?)';
  if (segments.some((seg) => seg === '.' || seg === '..')) return '"." and ".." segments are not accepted';
  return null;
}

/**
 * Is `p` inside one of the allowed entries? A directory entry ends with "/";
 * a file entry matches itself; ALL matches everything. Dependency code and
 * git internals are never allowed, whatever the list says.
 */
export function isAllowed(p: string, allow: string[]): boolean {
  const file = p.replace(/\\/g, '/');
  if (isUnrecoverable(file) || file === '.git') return false;
  return allow.some((a) => {
    if (!a) return false;
    if (a === ALL) return true;
    if (a.endsWith('/')) return file.startsWith(a);
    return file === a || file.startsWith(a + '/');
  });
}

/** Parses `git status --porcelain=v1 -z --untracked-files=all`. Renames give the new path. */
export function parsePorcelainZ(raw: string): StatusEntry[] {
  const out: StatusEntry[] = [];
  const parts = raw.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (rec.length < 4) continue;
    const code = rec.slice(0, 2);
    out.push({ code, path: rec.slice(3) });
    // R and C records are followed by the original path, which is not a separate entry.
    if (code[0] === 'R' || code[0] === 'C') i++;
  }
  return out;
}

/** Paths that cannot be put back: dependency code and git internals. */
export function isUnrecoverable(p: string): boolean {
  return p === 'node_modules' || p.startsWith('node_modules/') || p.startsWith('.git/');
}

/**
 * What to do, given the porcelain status after the agent, the snapshot, and
 * the files written after the snapshot that git does not report (ignored
 * files; tracked files rewritten with identical content are filtered out by
 * the caller). Pure, so it can be tested without a repository.
 */
export function planActions(
  status: StatusEntry[],
  state: Pick<ConfineState, 'allow' | 'backup'>,
  currentContent: (p: string) => string | null,
  newerUnreported: string[],
): Action[] {
  const actions: Action[] = [];
  const seen = new Set<string>();
  for (const { code, path: p } of status) {
    if (isAllowed(p, state.allow) || seen.has(p)) continue;
    seen.add(p);
    if (p in state.backup) {
      if (currentContent(p) !== state.backup[p]) actions.push({ kind: 'restore-backup', path: p });
    } else if (code === '??') {
      actions.push({ kind: 'delete', path: p, why: 'untracked' });
    } else {
      actions.push({ kind: 'checkout', path: p });
    }
  }
  // Dirty at the snapshot and clean (or gone from the status) now: the agent
  // reverted a change an earlier step made, or rewrote it identically.
  for (const p of Object.keys(state.backup)) {
    if (seen.has(p) || isAllowed(p, state.allow)) continue;
    if (currentContent(p) !== state.backup[p]) {
      seen.add(p);
      actions.push({ kind: 'restore-backup', path: p });
    }
  }
  for (const p of newerUnreported) {
    if (seen.has(p) || isAllowed(p, state.allow)) continue;
    seen.add(p);
    actions.push(isUnrecoverable(p) ? { kind: 'unrecoverable', path: p } : { kind: 'delete', path: p, why: 'ignored' });
  }
  return actions;
}

/**
 * Settings that keep a git call from running anything the repository asks
 * for. .git/config is checked (and put back) before the first call anyway.
 */
export const SAFE_GIT = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null'];

function git(cwd: string, args: string[]): string {
  const r = spawnSync('git', [...SAFE_GIT, ...args], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed (${r.status}): ${r.stderr}`);
  return r.stdout;
}

function readB64(root: string, p: string): string | null {
  const full = path.join(root, p);
  try {
    const st = fs.lstatSync(full);
    if (!st.isFile() && !st.isSymbolicLink()) return null;
    return st.isSymbolicLink() ? 'link:' + fs.readlinkSync(full) : fs.readFileSync(full).toString('base64');
  } catch {
    return null;
  }
}

/**
 * Files under `root` written after `since` (ms), skipping `.git` except its
 * hooks and the allowlisted directories. Symlinks are not followed.
 */
export function filesNewerThan(root: string, since: number, allow: string[]): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (p === '.git') {
        walk('.git/hooks');
        continue;
      }
      if (e.isDirectory()) {
        // A directory inside an allowed directory: nothing below it is checked
        // (node_modules/ always is).
        if (!isUnrecoverable(p) && allow.some((a) => a === ALL || (a.endsWith('/') && (p + '/').startsWith(a)))) continue;
        walk(p);
        continue;
      }
      if (isAllowed(p, allow)) continue;
      try {
        const st = fs.lstatSync(path.join(root, p));
        if (Math.max(st.mtimeMs, st.ctimeMs) > since) out.push(p);
      } catch {
        /* vanished */
      }
    }
  };
  walk('');
  return out;
}

// ── .git/config ─────────────────────────────────────────────────────────

export type GitConfigMap = Map<string, string[]>;

/** Parses `git config --list -z` output (`key\nvalue\0`, value may be absent). */
export function parseConfigListZ(raw: string): GitConfigMap {
  const out: GitConfigMap = new Map();
  for (const rec of raw.split('\0')) {
    if (!rec) continue;
    const nl = rec.indexOf('\n');
    const key = nl === -1 ? rec : rec.slice(0, nl);
    const value = nl === -1 ? '' : rec.slice(nl + 1);
    out.set(key, [...(out.get(key) ?? []), value]);
  }
  return out;
}

/**
 * Parses config text with `git config --file - --list`: git reads it from
 * stdin and runs nothing (no includes followed, no hooks, no fsmonitor). It
 * runs from "/" so no repository is discovered around it. Null when git
 * cannot parse it.
 */
export function parseConfigText(text: Buffer | string): GitConfigMap | null {
  const r = spawnSync('git', ['config', '--no-includes', '--file', '-', '--list', '-z'], {
    cwd: '/',
    input: text,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  });
  return r.status === 0 ? parseConfigListZ(r.stdout) : null;
}

const sameValues = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * The keys of .git/config that changed during the agent step and are not
 * claude-code-action's own setup (git user, origin URL with or without its
 * token, its credential helper outside the working tree, the removal of the
 * checkout's auth header). Empty = nothing to worry about.
 */
export function unexpectedConfigChanges(
  before: GitConfigMap,
  after: GitConfigMap,
  opts: { root: string; repository?: string },
): string[] {
  const repo = (opts.repository ?? '').trim();
  const repoRe = repo ? repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '[\\w.-]+/[\\w.-]+';
  const originRe = new RegExp(`^https://(x-access-token(:[^@\\s/]+)?@)?github\\.com/${repoRe}(\\.git)?$`, 'i');
  const rootReal = path.resolve(opts.root) + path.sep;
  const helperOk = (v: string) => {
    const m = /^!'(\/[^']+\/\.git-credential-gh-token)'$/.exec(v);
    return !!m && !path.resolve(m[1]).startsWith(rootReal);
  };
  const bad: string[] = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(key) ?? [];
    const a = after.get(key) ?? [];
    if (sameValues(a, b)) continue;
    const added = a.filter((v) => !b.includes(v));
    let ok = false;
    if (key === 'user.name' || key === 'user.email') ok = true;
    else if (key === 'remote.origin.url') ok = a.length === 1 && (b.includes(a[0]) || originRe.test(a[0]));
    else if (/^credential\.https:\/\/github\.com\/?\.helper$/.test(key)) ok = added.every(helperOk);
    else if (/^http\.https:\/\/github\.com\/\.extraheader$/.test(key)) ok = added.length === 0;
    if (!ok) bad.push(key);
  }
  return bad.sort();
}

/** Files a config includes (include.path / includeIf.*.path), resolved like git does. */
function includeTargets(gitDir: string, cfg: GitConfigMap): string[] {
  const out: string[] = [];
  for (const [key, values] of cfg) {
    if (!/^include(if\..*)?\.path$/i.test(key)) continue;
    for (const v of values) out.push(v.startsWith('~/') ? path.join(process.env.HOME ?? '', v.slice(2)) : path.resolve(gitDir, v));
  }
  return out;
}

function readB64Abs(file: string): string | null {
  try {
    return fs.readFileSync(file).toString('base64');
  } catch {
    return null;
  }
}

/** .git/config and the files it includes (one level, as checkout writes them). */
function snapshotGitConfig(root: string): ConfineState['gitConfig'] {
  const gitDir = path.join(path.resolve(root), '.git');
  const main = path.join(gitDir, 'config');
  const files: ConfineState['gitConfig'] = { [main]: readB64Abs(main) };
  const cfg = files[main] === null ? new Map() : parseConfigText(Buffer.from(files[main]!, 'base64')) ?? new Map();
  for (const p of includeTargets(gitDir, cfg)) files[p] = readB64Abs(p);
  return files;
}

/**
 * Compares .git/config (and what it includes) with the snapshot before
 * anything runs git. A change that is not the action's own puts the
 * snapshot's file back and is reported; the caller fails the job.
 */
export function checkGitConfig(root: string, state: Pick<ConfineState, 'gitConfig'>, repository?: string): string[] {
  const problems: string[] = [];
  const gitDir = path.join(path.resolve(root), '.git');
  const main = path.join(gitDir, 'config');
  const label = (p: string) => (p === main ? '.git/config' : `.git/config include ${p}`);
  for (const [file, before] of Object.entries(state.gitConfig)) {
    const now = readB64Abs(file);
    if (now === before) continue;
    const b = before === null ? new Map() : parseConfigText(Buffer.from(before, 'base64'));
    const a = now === null ? new Map() : parseConfigText(Buffer.from(now, 'base64'));
    const bad = !b || !a ? ['(unparseable)'] : unexpectedConfigChanges(b, a, { root, repository });
    if (!bad.length) continue;
    problems.push(...bad.map((k) => `${label(file)}: ${k}`));
    fs.rmSync(file, { force: true });
    if (before !== null) fs.writeFileSync(file, Buffer.from(before, 'base64'));
  }
  // A new include added during the step is a change of include.path, reported above.
  return problems;
}

export function snapshot(root: string, allow: string[], now = Date.now()): ConfineState {
  const gitConfig = snapshotGitConfig(root);
  const status = parsePorcelainZ(git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']));
  const backup: Record<string, string | null> = {};
  for (const { path: p } of status) {
    if (isAllowed(p, allow)) continue;
    backup[p] = readB64(root, p);
  }
  return { version: 2, startedAt: now, allow, backup, gitConfig };
}

export interface CheckResult {
  actions: Action[];
  unrecoverable: string[];
}

export function check(root: string, state: ConfineState, repository = process.env.GITHUB_REPOSITORY): CheckResult {
  // Before any git call: a planted fsmonitor or filter would run on it.
  const configProblems = checkGitConfig(root, state, repository);
  // Walk first: restoring files below changes their ctime.
  const newer = filesNewerThan(root, state.startedAt, state.allow);
  const status = parsePorcelainZ(git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']));
  const reported = new Set(status.map((s) => s.path));
  const tracked = new Set(git(root, ['ls-files', '-z']).split('\0').filter(Boolean));
  const unreported = newer.filter((p) => !reported.has(p) && !tracked.has(p) && !(p in state.backup));
  const actions = planActions(status, state, (p) => readB64(root, p), unreported);
  const unrecoverable: string[] = [...configProblems];
  for (const p of configProblems) actions.unshift({ kind: 'unrecoverable', path: p });
  let dropModules = false;
  for (const a of actions) {
    const full = path.join(root, a.path);
    switch (a.kind) {
      case 'restore-backup': {
        const b = state.backup[a.path];
        fs.rmSync(full, { force: true });
        if (b !== null) {
          fs.mkdirSync(path.dirname(full), { recursive: true });
          if (b.startsWith('link:')) fs.symlinkSync(b.slice(5), full);
          else fs.writeFileSync(full, Buffer.from(b, 'base64'));
        }
        break;
      }
      case 'checkout':
        git(root, ['checkout', '--', a.path]);
        break;
      case 'delete':
        fs.rmSync(full, { force: true });
        break;
      case 'unrecoverable':
        if (configProblems.includes(a.path)) break; // already put back above
        unrecoverable.push(a.path);
        if (a.path.startsWith('node_modules')) dropModules = true;
        else fs.rmSync(full, { force: true });
        break;
    }
  }
  // Without it a later `npx tsx` fetches a clean tsx and anything that
  // imports a dependency fails loudly: better than running planted code.
  if (dropModules) fs.rmSync(path.join(root, 'node_modules'), { recursive: true, force: true });
  return { actions, unrecoverable };
}

export function stateSha(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

const DESCRIBE: Record<Action['kind'], string> = {
  'restore-backup': 'put back as it was before the agent',
  checkout: 'checked out from the index',
  delete: 'deleted',
  unrecoverable: 'cannot be restored file by file (node_modules/ removed, hook deleted, .git/config put back)',
};

/**
 * This file with its types stripped: plain ESM that needs only node and the
 * standard library, so the check can run from outside the workspace. Node's
 * own stripper (22.13+) first, the typescript package as a fallback; neither
 * → throw, and the snapshot step fails before the agent runs.
 */
export async function strippedSelf(): Promise<string> {
  const self = fileURLToPath(import.meta.url);
  const source = fs.readFileSync(self, 'utf8');
  const mod = (await import('node:module')) as { stripTypeScriptTypes?: (code: string) => string };
  if (typeof mod.stripTypeScriptTypes === 'function') {
    const prev = process.emitWarning;
    process.emitWarning = () => undefined; // "stripTypeScriptTypes is an experimental feature"
    try {
      return mod.stripTypeScriptTypes(source);
    } finally {
      process.emitWarning = prev;
    }
  }
  const req = createRequire(path.join(process.cwd(), 'package.json'));
  const ts = req('typescript') as typeof import('typescript');
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
  }).outputText;
}

function parseArgs(argv: string[]) {
  const [cmd, ...rest] = argv;
  const allow: string[] = [];
  let state = '';
  let sha = '';
  let root = process.cwd();
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--allow') {
      const raw = rest[++i] ?? '';
      const entry = normaliseAllow(raw);
      const problem = allowEntryProblem(entry);
      if (problem) throw new Error(`--allow ${JSON.stringify(raw)}: ${problem}`);
      allow.push(entry);
    }
    else if (a === '--state') state = rest[++i] ?? '';
    else if (a === '--sha') sha = rest[++i] ?? '';
    else if (a === '--root') root = rest[++i] ?? root;
    else throw new Error(`unknown argument ${a}`);
  }
  return { cmd, allow: allow.filter(Boolean), state, sha, root };
}

async function main(argv: string[]): Promise<number> {
  let args: ReturnType<typeof parseArgs>;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.log(`::error title=Agent confinement::${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
  if (!args.state || (args.cmd !== 'snapshot' && args.cmd !== 'check')) {
    console.error('usage: confine-agent-writes.ts snapshot|check --state <file> [--sha <hex>] --allow <path>…');
    return 2;
  }
  if (args.cmd === 'snapshot') {
    const st = snapshot(args.root, args.allow);
    const text = JSON.stringify(st);
    fs.mkdirSync(path.dirname(path.resolve(args.state)), { recursive: true });
    fs.writeFileSync(args.state, text);
    const sha = stateSha(text);
    const checker = await strippedSelf();
    fs.writeFileSync(`${args.state}.mjs`, checker);
    const checkerSha = stateSha(checker);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `sha=${sha}\nchecker=${checkerSha}\n`);
    console.log(`Snapshot before the agent: ${Object.keys(st.backup).length} dirty path(s) outside [${args.allow.join(', ')}] kept; sha ${sha}; checker ${args.state}.mjs (${checkerSha})`);
    return 0;
  }
  let text: string;
  try {
    text = fs.readFileSync(args.state, 'utf8');
  } catch {
    console.log(`::error title=Agent confinement::no snapshot at ${args.state}; the paths the agent wrote cannot be checked`);
    return 1;
  }
  if (!args.sha || stateSha(text) !== args.sha) {
    console.log('::error title=Agent confinement::the snapshot file does not match the sha recorded before the agent ran');
    return 1;
  }
  const st = JSON.parse(text) as ConfineState;
  if (st.version !== 2 || !st.gitConfig) {
    console.log('::error title=Agent confinement::the snapshot was written by another version of this script');
    return 1;
  }
  if (JSON.stringify([...st.allow].sort()) !== JSON.stringify([...args.allow].sort())) {
    console.log(`::error title=Agent confinement::--allow differs from the snapshot's (${st.allow.join(', ')})`);
    return 1;
  }
  const { actions, unrecoverable } = check(args.root, st);
  for (const a of actions) {
    const level = a.kind === 'unrecoverable' ? 'error' : 'warning';
    console.log(`::${level} title=Agent wrote outside ${st.allow.join(', ') || 'its scope'}::${a.path}: ${DESCRIBE[a.kind]}`);
  }
  const reverted = actions.length - unrecoverable.length;
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `reverted=${reverted}\n`);
  if (process.env.GITHUB_STEP_SUMMARY && actions.length) {
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### Agent writes outside ${st.allow.join(', ') || 'its scope'}\n\n` +
        actions.map((a) => `- \`${a.path}\`: ${DESCRIBE[a.kind]}`).join('\n') + '\n\n',
    );
  }
  console.log(`Agent confinement: ${actions.length ? `${reverted} path(s) reverted` : 'nothing written outside the allowlist'}`);
  if (unrecoverable.length) {
    console.log(`::error title=Agent confinement::${unrecoverable.length} change(s) under node_modules/ or .git/ during the agent step; node_modules/ was removed, .git/config put back, and the job stops here`);
    return 1;
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.log(`::error title=Agent confinement::${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    },
  );
}
