#!/usr/bin/env tsx
/**
 * state-branch.ts — high-churn scan state lives on one orphan branch per
 * writer, never on main (docs/adr/0005-repo-history-size.md).
 *
 * The light scan rewrote 1–2 MB JSON files in public/_hourly/ on every run
 * and committed them to main: 556 MiB of the repo's 775 MiB history by
 * 2026-12. Each writer now keeps its files on its own branch as ONE commit,
 * replaced on every run with a force-push guarded by --force-with-lease, so
 * the branch weighs what its tree weighs and main's history stops growing
 * with the scans.
 *
 *   pull <name>... [--optional]
 *       Fetches each branch (depth 1) and writes its files into
 *       public/_hourly/, after deleting the files there that the branch owns
 *       (a partition the writer pruned must not survive from an older copy).
 *       Records the SHA it read in .git/watchboard-state/<name>: that is the
 *       lease the same job's `push` refuses to overwrite anything but.
 *       A branch that does not exist yet (the first run after ADR-0005) is
 *       seeded from the last commit on main that still had the files (found
 *       with the commits API), with a ::warning::. A pull that fails exits 1:
 *       a scan that starts without its memory re-posts what it already
 *       published (#198). --optional turns failures into a ::warning:: and
 *       exit 0, for readers that only display the state (deploy, canaries).
 *
 *   push <name> [--require <file>]... [--changed <file>]... [--attempts N]
 *       Builds one parentless commit from the files of <name> in
 *       public/_hourly/ and force-pushes it to the branch with
 *       --force-with-lease=<the SHA pull recorded>. A lease that no longer
 *       matches means another writer pushed since this job read the branch:
 *       nothing is overwritten, ::error:: plus a PRIVATE ops alert, exit 1, no
 *       retry. Network or auth failures are retried with backoff and alerted
 *       on the last attempt. After the push, --require fails the step when a
 *       file is missing from the pushed tree and --changed when it is
 *       missing or identical to the previous commit's copy (verify the
 *       artefact: a run that "succeeded" without rewriting alerts.json or
 *       heavy-state.json did not record what it did).
 *
 * One writer per branch is ADR-0004's one writer per file, carried over:
 * STATE_BRANCHES below names the workflow that owns each branch, and
 * tests/ci/scan-pipeline.test.ts fails when any other workflow pushes it.
 *
 * Env: GITHUB_REPOSITORY, GH_TOKEN/GITHUB_TOKEN (seed lookup only; the API
 *      answers unauthenticated for a public repo), GITHUB_API_URL,
 *      STATE_SNAPSHOT_DIR (push copies what it pushed there, for the
 *      workflow's 14-day artifact), PUSH_STATE_HINT / PUSH_STATE_DETAIL (text
 *      of the private alert), STATE_PUSH_NO_SLEEP=1 (tests).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Where the scans, the site and every reader expect the files. */
export const STATE_DIR = 'public/_hourly';
/** The branch the seed lookup searches for the last copy of the files. */
export const MAIN_BRANCH = 'main';

export interface StateBranch {
  /** The branch, always under state/. */
  branch: string;
  /** The only workflow that pushes it. */
  workflow: string;
  /** File names (no directory) the branch holds. */
  patterns: RegExp[];
  /** A file every copy of the state has: the seed lookup searches main's history for it. */
  marker: string;
}

/** The ADR-0005 table. Patterns must not overlap: one file, one branch, one writer. */
export const STATE_BRANCHES = {
  'light-scan': {
    branch: 'state/light-scan',
    workflow: 'light-scan.yml',
    patterns: [
      /^state\.json$/,
      /^pending-candidates\.json$/,
      /^triage-log\.json$/,
      /^triage-log-\d{4}-W\d{2}\.json$/,
      /^alerts\.json$/,
      /^gdacs\.json$/,
      // The freezer's audit log (#613): written by light-scan.yml's thaw step.
      /^freezer-log\.json$/,
      // Per-source health of the light scan's sources, and what was alerted
      // for both scans (scripts/lib/source-health.ts).
      /^source-health\.json$/,
    ],
    marker: 'state.json',
  },
  'hourly-scan': {
    branch: 'state/hourly-scan',
    workflow: 'hourly-scan.yml',
    // heavy-source-health.json: per-source health of the heavy scan's feeds
    // and GDELT; the light scan reads it read-only and alerts from it.
    patterns: [/^heavy-state\.json$/, /^heavy-triage\.json$/, /^heavy-source-health\.json$/],
    marker: 'heavy-state.json',
  },
  telegram: {
    branch: 'state/telegram',
    workflow: 'telegram-notify.yml',
    // English channel and, since #614, the separate Spanish channel.
    // push-notices.json: the messages of the English one, for the Worker's browser alerts.
    patterns: [/^telegram-sent\.json$/, /^telegram-sent-es\.json$/, /^push-notices\.json$/],
    marker: 'telegram-sent.json',
  },
} as const satisfies Record<string, StateBranch>;

export type StateName = keyof typeof STATE_BRANCHES;

export const isStateName = (n: string): n is StateName => Object.prototype.hasOwnProperty.call(STATE_BRANCHES, n);

/** The branch that owns a file name in public/_hourly/, if any. */
export function ownerOf(file: string): StateName | undefined {
  return (Object.keys(STATE_BRANCHES) as StateName[]).find((n) =>
    (STATE_BRANCHES[n].patterns as readonly RegExp[]).some((p) => p.test(file)),
  );
}

export interface Deps {
  /** Repository working directory. */
  cwd: string;
  env: Record<string, string | undefined>;
  log: (line: string) => void;
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  /** Sends one line to the private ops chat (scripts/ci/ops-alert.sh). */
  alert: (text: string) => void;
}

// ── git helpers ───────────────────────────────────────────────────────────

function git(deps: Deps, args: string[], extraEnv: Record<string, string> = {}): string {
  return execFileSync('git', args, {
    cwd: deps.cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, ...deps.env, ...extraEnv } as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function gitStatus(deps: Deps, args: string[]): { status: number; stdout: string; stderr: string } {
  const r = spawnSync('git', args, {
    cwd: deps.cwd,
    encoding: 'utf8',
    env: { ...process.env, ...deps.env } as NodeJS.ProcessEnv,
  });
  return { status: r.status ?? -1, stdout: (r.stdout ?? '').trim(), stderr: (r.stderr ?? '').trim() };
}

function blob(deps: Deps, rev: string): Buffer {
  return execFileSync('git', ['cat-file', 'blob', rev], { cwd: deps.cwd, maxBuffer: 256 * 1024 * 1024 });
}

/**
 * The SHA of a remote branch, null when the branch does not exist. Throws on
 * any other failure: "could not ask" must never read as "no state yet".
 */
export function remoteSha(deps: Deps, branch: string): string | null {
  const r = gitStatus(deps, ['ls-remote', '--exit-code', 'origin', `refs/heads/${branch}`]);
  if (r.status === 0) return r.stdout.split(/\s+/)[0] || null;
  if (r.status === 2) return null;
  throw new Error(`git ls-remote origin ${branch} failed (exit ${r.status}): ${r.stderr}`);
}

const isShallow = (deps: Deps) => git(deps, ['rev-parse', '--is-shallow-repository']) === 'true';

function fetchCommit(deps: Deps, what: string): string {
  const depth = isShallow(deps) ? ['--depth=1'] : [];
  git(deps, ['fetch', '-q', '--no-tags', ...depth, 'origin', what]);
  return git(deps, ['rev-parse', 'FETCH_HEAD']);
}

function leasePath(deps: Deps, name: StateName): string {
  const gitDir = resolve(deps.cwd, git(deps, ['rev-parse', '--git-dir']));
  return join(gitDir, 'watchboard-state', name);
}

/** The SHA the last pull read ('' = the branch did not exist), or undefined if nothing was pulled. */
export function readLease(deps: Deps, name: StateName): string | undefined {
  const p = leasePath(deps, name);
  return existsSync(p) ? readFileSync(p, 'utf8').trim() : undefined;
}

function writeLease(deps: Deps, name: StateName, sha: string): void {
  const p = leasePath(deps, name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, sha + '\n');
}

/** Files of <name> currently in public/_hourly/ (names only, sorted). */
export function localFiles(deps: Deps, name: StateName): string[] {
  const dir = join(deps.cwd, STATE_DIR);
  if (!existsSync(dir)) return [];
  const own = STATE_BRANCHES[name].patterns as readonly RegExp[];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && own.some((p) => p.test(d.name)))
    .map((d) => d.name)
    .sort();
}

/** Replaces the files <name> owns in public/_hourly/ with `files` read from `rev` (prefix = their directory in that tree). */
function extract(deps: Deps, name: StateName, rev: string, prefix: string): string[] {
  const dir = join(deps.cwd, STATE_DIR);
  mkdirSync(dir, { recursive: true });
  for (const f of localFiles(deps, name)) unlinkSync(join(dir, f));
  const own = STATE_BRANCHES[name].patterns as readonly RegExp[];
  const listed = git(deps, ['ls-tree', '--name-only', rev, ...(prefix ? [prefix + '/'] : [])])
    .split('\n')
    .filter(Boolean)
    .map((p) => p.slice(prefix ? prefix.length + 1 : 0));
  const written: string[] = [];
  for (const f of listed) {
    if (!own.some((p) => p.test(f))) {
      if (!prefix) deps.log(`::warning::state-branch: ${STATE_BRANCHES[name].branch} holds ${f}, which ${name} does not own — not copied`);
      continue;
    }
    writeFileSync(join(dir, f), blob(deps, `${rev}:${prefix ? prefix + '/' : ''}${f}`));
    written.push(f);
  }
  return written;
}

// ── seed (first run after ADR-0005) ──────────────────────────────────────

function repoSlug(deps: Deps): string {
  if (deps.env.GITHUB_REPOSITORY) return deps.env.GITHUB_REPOSITORY;
  const url = git(deps, ['remote', 'get-url', 'origin']);
  const m = url.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/);
  if (!m) throw new Error(`cannot tell the GitHub repository from origin ${url}; set GITHUB_REPOSITORY`);
  return m[1];
}

/**
 * The newest commit on main whose tree still has public/_hourly/<marker>:
 * main's tip while the file is still there (before ADR-0005's PR is merged),
 * else the first parent of the commit that deleted it (ADR-0005's own PR,
 * which removes every file of every branch in one commit). Not the commit
 * that last touched the marker while it exists: a branch's other files can
 * change without it (a run that only posts to the Spanish channel rewrites
 * telegram-sent-es.json, not telegram-sent.json), and seeding from there
 * would bring back an older sent log and re-post.
 * null when main never had the file (a fresh fork: start empty).
 */
export async function findSeed(deps: Deps, name: StateName): Promise<string | null> {
  const marker = `${STATE_DIR}/${STATE_BRANCHES[name].marker}`;
  const api = deps.env.GITHUB_API_URL || 'https://api.github.com';
  const token = deps.env.GH_TOKEN || deps.env.GITHUB_TOKEN;
  const url = `${api}/repos/${repoSlug(deps)}/commits?sha=${MAIN_BRANCH}&path=${encodeURIComponent(marker)}&per_page=1`;
  const res = await deps.fetch(url, {
    headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`GET ${url} → HTTP ${res.status}`);
  const commits = (await res.json()) as Array<{ sha: string; parents?: Array<{ sha: string }> }>;
  const last = commits[0];
  if (!last) return null;
  const sha = fetchCommit(deps, last.sha);
  const has = (rev: string) => gitStatus(deps, ['cat-file', '-e', `${rev}:${marker}`]).status === 0;
  if (has(sha)) {
    const tip = fetchCommit(deps, `refs/heads/${MAIN_BRANCH}`);
    return has(tip) ? tip : sha;
  }
  const parent = last.parents?.[0]?.sha;
  if (!parent) return null;
  return fetchCommit(deps, parent);
}

// ── pull ─────────────────────────────────────────────────────────────────

export async function pull(deps: Deps, name: StateName): Promise<void> {
  const { branch } = STATE_BRANCHES[name];
  const remote = remoteSha(deps, branch);
  if (remote) {
    const sha = fetchCommit(deps, `refs/heads/${branch}`);
    const files = extract(deps, name, sha, '');
    writeLease(deps, name, sha);
    deps.log(`state-branch: pulled ${branch}@${sha.slice(0, 12)} into ${STATE_DIR}/ (${files.join(', ') || 'no files'})`);
    return;
  }
  // First run: the branch is created by this job's push. Lease '' = "must not exist".
  const seed = await findSeed(deps, name);
  if (seed) {
    const files = extract(deps, name, seed, STATE_DIR);
    deps.log(`::warning::state-branch: ${branch} does not exist yet; seeded ${STATE_DIR}/ from ${MAIN_BRANCH}@${seed.slice(0, 12)} (${files.join(', ')}) — ADR-0005 migration`);
  } else {
    for (const f of localFiles(deps, name)) unlinkSync(join(deps.cwd, STATE_DIR, f));
    deps.log(`::warning::state-branch: ${branch} does not exist and ${MAIN_BRANCH} never had ${STATE_BRANCHES[name].marker}; starting with no ${name} state`);
  }
  writeLease(deps, name, '');
}

// ── push ─────────────────────────────────────────────────────────────────

export interface PushOptions {
  attempts?: number;
  require?: string[];
  changed?: string[];
}

function alertText(deps: Deps, name: StateName, reason: string): string {
  const hint = deps.env.PUSH_STATE_HINT || `What this run published is NOT recorded on ${STATE_BRANCHES[name].branch} — do not re-run; push the state by hand.`;
  return [`⚠️ State push failed: ${STATE_BRANCHES[name].branch}`, `Reason: ${reason}`, hint, deps.env.PUSH_STATE_DETAIL ?? '']
    .filter(Boolean)
    .join('\n');
}

/** Returns the process exit code. */
export async function push(deps: Deps, name: StateName, opts: PushOptions = {}): Promise<number> {
  const { branch } = STATE_BRANCHES[name];
  const lease = readLease(deps, name);
  if (lease === undefined) {
    deps.log(`::error::state-branch: no lease for ${name} — run \`state-branch.ts pull ${name}\` first; pushing blind could overwrite another writer`);
    return 1;
  }
  const files = localFiles(deps, name);
  const dir = join(deps.cwd, STATE_DIR);

  // One parentless commit, built in a private index so the job's own index
  // and working tree are never touched.
  const tmp = mkdtempSync(join(tmpdir(), 'state-index-'));
  const indexEnv = { GIT_INDEX_FILE: join(tmp, 'index') };
  let tree: string;
  try {
    for (const f of files) {
      const id = git(deps, ['hash-object', '-w', '--', join(dir, f)]);
      git(deps, ['update-index', '--add', '--cacheinfo', `100644,${id},${f}`], indexEnv);
    }
    tree = git(deps, ['write-tree'], indexEnv);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const blobAt = (rev: string, f: string): string | null => {
    const r = gitStatus(deps, ['rev-parse', '--verify', '-q', `${rev}:${f}`]);
    return r.status === 0 ? r.stdout : null;
  };
  const verify = (pushed: string): number => {
    let code = 0;
    for (const f of opts.require ?? []) {
      if (!blobAt(pushed, f)) {
        deps.log(`::error::state-branch: ${f} is not in ${branch} after this run`);
        code = 1;
      }
    }
    for (const f of opts.changed ?? []) {
      const now = blobAt(pushed, f);
      if (!now || (lease && now === blobAt(lease, f))) {
        deps.log(`::error::state-branch: ${f} was not rewritten by this run (${now ? 'same as' : 'missing from'} ${branch})`);
        code = 1;
      }
    }
    return code;
  };

  if (lease && git(deps, ['rev-parse', `${lease}^{tree}`]) === tree) {
    deps.log(`state-branch: ${branch} unchanged (${files.length} files)`);
    snapshot(deps, name, files);
    return verify(lease);
  }

  const who = { GIT_AUTHOR_NAME: 'watchboard-bot', GIT_AUTHOR_EMAIL: 'bot@watchboard.dev', GIT_COMMITTER_NAME: 'watchboard-bot', GIT_COMMITTER_EMAIL: 'bot@watchboard.dev' };
  const stamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const commit = git(deps, ['commit-tree', tree, '-m', `chore(state): ${name} ${stamp}`], who);

  const attempts = Math.max(1, opts.attempts ?? 5);
  let reason = 'no attempt made';
  for (let i = 1; i <= attempts; i++) {
    const r = gitStatus(deps, ['push', '-q', '--no-verify', `--force-with-lease=refs/heads/${branch}:${lease}`, 'origin', `${commit}:refs/heads/${branch}`]);
    if (r.status === 0) {
      writeLease(deps, name, commit);
      deps.log(`state-branch: pushed ${branch}@${commit.slice(0, 12)} on attempt ${i} (${files.join(', ') || 'no files'})`);
      snapshot(deps, name, files);
      return verify(commit);
    }
    // Who moved it? A lease mismatch recurs on every retry and must never be
    // forced through: someone else's state would be lost.
    let current: string | null | undefined;
    try {
      current = remoteSha(deps, branch);
    } catch {
      current = undefined;
    }
    if (current !== undefined && (current ?? '') !== lease) {
      reason = `${branch} moved since this job read it (read ${lease || 'nothing'}, now ${current ?? 'deleted'}) — another writer pushed; not overwriting`;
      deps.log(`::error::state-branch: ${reason}`);
      deps.alert(alertText(deps, name, reason));
      return 1;
    }
    reason = `git push rejected (network or auth): ${r.stderr.split('\n').pop() ?? ''}`;
    deps.log(`state-branch: attempt ${i} failed: ${reason}`);
    if (i < attempts && deps.env.STATE_PUSH_NO_SLEEP !== '1') await deps.sleep((2 ** i + Math.random() * 2) * 1000);
  }
  deps.log(`::error::state-branch: failed to push ${branch} after ${attempts} attempt${attempts === 1 ? '' : 's'}: ${reason}`);
  deps.alert(alertText(deps, name, `${reason} (after ${attempts} attempts)`));
  return 1;
}

/** Copies what was pushed to STATE_SNAPSHOT_DIR/<name>/ for the 14-day artifact (ADR-0005 "Se pierde"). */
function snapshot(deps: Deps, name: StateName, files: string[]): void {
  const root = deps.env.STATE_SNAPSHOT_DIR;
  if (!root) return;
  const out = join(root, name);
  mkdirSync(out, { recursive: true });
  for (const f of files) copyFileSync(join(deps.cwd, STATE_DIR, f), join(out, f));
}

// ── CLI ──────────────────────────────────────────────────────────────────

const HERE = dirname(fileURLToPath(import.meta.url));

export function defaultDeps(cwd = process.cwd()): Deps {
  return {
    cwd,
    env: process.env,
    log: (l) => console.log(l),
    fetch: globalThis.fetch,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    alert: (text) => {
      spawnSync('bash', [join(HERE, 'ops-alert.sh'), text], { stdio: 'inherit', env: process.env });
    },
  };
}

export async function main(argv: string[], deps: Deps): Promise<number> {
  const [mode, ...rest] = argv;
  const usage = 'usage: state-branch.ts pull <name>... [--optional] | push <name> [--require f]... [--changed f]... [--attempts N]';
  const names = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && /^--(require|changed|attempts)$/.test(rest[i - 1])));
  const bad = names.filter((n) => !isStateName(n));
  if (!names.length || bad.length) {
    deps.log(`::error::state-branch: ${bad.length ? `unknown state ${bad.join(', ')} (known: ${Object.keys(STATE_BRANCHES).join(', ')})` : usage}`);
    return 2;
  }
  const values = (flag: string) => rest.flatMap((a, i) => (rest[i - 1] === flag ? [a] : []));

  if (mode === 'pull') {
    const optional = rest.includes('--optional');
    let code = 0;
    for (const n of names as StateName[]) {
      try {
        await pull(deps, n);
      } catch (err) {
        const msg = `could not pull ${STATE_BRANCHES[n].branch}: ${err instanceof Error ? err.message : String(err)}`;
        if (optional) {
          deps.log(`::warning::state-branch: ${msg} — continuing with whatever ${STATE_DIR}/ holds`);
        } else {
          deps.log(`::error::state-branch: ${msg}`);
          code = 1;
        }
      }
    }
    return code;
  }
  if (mode === 'push') {
    if (names.length !== 1) {
      deps.log('::error::state-branch: push takes exactly one state name (one writer per branch)');
      return 2;
    }
    const attempts = Number(values('--attempts')[0] ?? 5);
    return push(deps, names[0] as StateName, { attempts, require: values('--require'), changed: values('--changed') });
  }
  deps.log(`::error::state-branch: ${usage}`);
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), defaultDeps()).then(
    (code) => process.exit(code),
    (err) => {
      console.log(`::error::state-branch: ${err instanceof Error ? err.stack : String(err)}`);
      process.exit(1);
    },
  );
}
