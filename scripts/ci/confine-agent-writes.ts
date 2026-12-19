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
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface StatusEntry {
  /** two-letter porcelain code, e.g. ' M', '??', 'D ', 'R ' */
  code: string;
  path: string;
}

export interface ConfineState {
  version: 1;
  startedAt: number;
  allow: string[];
  /** Paths outside the allowlist that were dirty at the snapshot: base64 content, or null when absent. */
  backup: Record<string, string | null>;
}

export type Action =
  | { kind: 'restore-backup'; path: string }
  | { kind: 'checkout'; path: string }
  | { kind: 'delete'; path: string; why: 'untracked' | 'ignored' }
  | { kind: 'unrecoverable'; path: string };

/** Normalises an allowlist entry: repo-relative, forward slashes, no leading "./". */
export function normaliseAllow(entry: string): string {
  return entry.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

/** Is `p` inside one of the allowed entries? A directory entry ends with "/"; a file entry matches itself. */
export function isAllowed(p: string, allow: string[]): boolean {
  const file = p.replace(/\\/g, '/');
  return allow.some((a) => {
    if (!a) return false;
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

function git(cwd: string, args: string[]): string {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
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
        // A directory inside an allowed directory: nothing below it is checked.
        if (allow.some((a) => a.endsWith('/') && (p + '/').startsWith(a))) continue;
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

export function snapshot(root: string, allow: string[], now = Date.now()): ConfineState {
  const status = parsePorcelainZ(git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']));
  const backup: Record<string, string | null> = {};
  for (const { path: p } of status) {
    if (isAllowed(p, allow)) continue;
    backup[p] = readB64(root, p);
  }
  return { version: 1, startedAt: now, allow, backup };
}

export interface CheckResult {
  actions: Action[];
  unrecoverable: string[];
}

export function check(root: string, state: ConfineState): CheckResult {
  // Walk first: restoring files below changes their ctime.
  const newer = filesNewerThan(root, state.startedAt, state.allow);
  const status = parsePorcelainZ(git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']));
  const reported = new Set(status.map((s) => s.path));
  const tracked = new Set(git(root, ['ls-files', '-z']).split('\0').filter(Boolean));
  const unreported = newer.filter((p) => !reported.has(p) && !tracked.has(p) && !(p in state.backup));
  const actions = planActions(status, state, (p) => readB64(root, p), unreported);
  const unrecoverable: string[] = [];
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
  unrecoverable: 'cannot be restored file by file (node_modules/ removed, hook deleted)',
};

function parseArgs(argv: string[]) {
  const [cmd, ...rest] = argv;
  const allow: string[] = [];
  let state = '';
  let sha = '';
  let root = process.cwd();
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--allow') allow.push(normaliseAllow(rest[++i] ?? ''));
    else if (a === '--state') state = rest[++i] ?? '';
    else if (a === '--sha') sha = rest[++i] ?? '';
    else if (a === '--root') root = rest[++i] ?? root;
    else throw new Error(`unknown argument ${a}`);
  }
  return { cmd, allow: allow.filter(Boolean), state, sha, root };
}

function main(argv: string[]): number {
  let args: ReturnType<typeof parseArgs>;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(String(e));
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
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `sha=${sha}\n`);
    console.log(`Snapshot before the agent: ${Object.keys(st.backup).length} dirty path(s) outside [${args.allow.join(', ')}] kept; sha ${sha}`);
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
    console.log(`::error title=Agent confinement::${unrecoverable.length} file(s) under node_modules/ or .git/ changed during the agent step; node_modules/ was removed and the job stops here`);
    return 1;
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(main(process.argv.slice(2)));
}
