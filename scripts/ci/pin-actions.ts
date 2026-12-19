/**
 * Pin third-party GitHub Actions to commit SHAs (security audit 2026-12-19,
 * step 12a; zizmor `unpinned-uses`).
 *
 * Rewrites every `uses: owner/repo[/path]@<tag>` in .github/workflows/*.yml
 * and .github/actions/**\/action.yml to `uses: owner/repo[/path]@<sha> # <tag>`,
 * the form Dependabot (.github/dependabot.yml) keeps up to date. Local
 * actions (`./…`), `docker://` images and refs that already are a full SHA
 * are left alone.
 *
 * A tag is resolved with `git ls-remote` (annotated tags peeled to their
 * commit; `gh api repos/<owner>/<repo>/commits/<tag>` as fallback), so the
 * pin is the commit the tag points at today. Each owner/repo@tag is
 * resolved once.
 *
 * Not run by any workflow: rewriting every workflow collides with open PRs,
 * so it is run by hand once the PR queue is empty. Applied 2026-12-19;
 * tests/ci/actions-pinned.test.ts now fails on any new unpinned reference,
 * so run it again whenever a workflow adds an action.
 *
 * Usage:
 *   npx tsx scripts/ci/pin-actions.ts --dry-run   # report only (default)
 *   npx tsx scripts/ci/pin-actions.ts --apply     # rewrite the files
 * Needs network access to github.com (no token for public actions).
 *
 * After --apply, tests that match `actions/checkout@v\d+` literally
 * (tests/ci/telegram-notify.test.ts, workflow-publish-guards.test.ts,
 * scan-pipeline.test.ts) must accept the pinned form.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** `uses: <ref>` on one line, with an optional trailing comment. */
const USES_RE = /^(\s*-?\s*uses:\s*)(['"]?)([^\s'"#]+)\2([ \t]*(#.*)?)$/;
const SHA_RE = /^[0-9a-f]{40}$/;

export interface UsesRef {
  /** owner/repo (the repository the ref resolves in). */
  repo: string;
  /** owner/repo/path as written, without the ref. */
  action: string;
  ref: string;
}

/** Parses `owner/repo[/path]@ref`; null for local, docker and malformed refs. */
export function parseUses(value: string): UsesRef | null {
  if (value.startsWith('./') || value.startsWith('docker://')) return null;
  const at = value.lastIndexOf('@');
  if (at <= 0) return null;
  const action = value.slice(0, at);
  const ref = value.slice(at + 1);
  const parts = action.split('/');
  if (parts.length < 2 || parts.some((p) => !p) || !ref) return null;
  return { repo: `${parts[0]}/${parts[1]}`, action, ref };
}

export interface Change {
  file: string;
  line: number;
  action: string;
  from: string;
  to: string;
}

export type Resolver = (repo: string, ref: string) => string;

/**
 * Rewrites one file's text. Returns the new text and the changes; a ref the
 * resolver cannot resolve is reported in `unresolved` and left as it is.
 */
export function pinText(
  text: string,
  file: string,
  resolve: Resolver,
): { text: string; changes: Change[]; unresolved: Array<{ file: string; line: number; uses: string; error: string }> } {
  const changes: Change[] = [];
  const unresolved: Array<{ file: string; line: number; uses: string; error: string }> = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = USES_RE.exec(lines[i]);
    if (!m) continue;
    const [, prefix, quote, value] = m;
    const ref = parseUses(value);
    if (!ref || SHA_RE.test(ref.ref)) continue;
    let sha: string;
    try {
      sha = resolve(ref.repo, ref.ref);
    } catch (err) {
      unresolved.push({ file, line: i + 1, uses: value, error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    if (!SHA_RE.test(sha)) {
      unresolved.push({ file, line: i + 1, uses: value, error: `not a commit SHA: ${sha}` });
      continue;
    }
    lines[i] = `${prefix}${quote}${ref.action}@${sha}${quote} # ${ref.ref}`;
    changes.push({ file, line: i + 1, action: ref.action, from: ref.ref, to: sha });
  }
  return { text: lines.join('\n'), changes, unresolved };
}

/**
 * Picks the commit for `ref` from `git ls-remote` output: the peeled line
 * (`^{}`) of an annotated tag first, then the tag, then a branch.
 */
export function shaFromLsRemote(output: string, ref: string): string | null {
  const refs = new Map<string, string>();
  for (const line of output.split('\n')) {
    const [sha, name] = line.trim().split(/\s+/);
    if (sha && name) refs.set(name, sha);
  }
  return refs.get(`refs/tags/${ref}^{}`) ?? refs.get(`refs/tags/${ref}`) ?? refs.get(`refs/heads/${ref}`) ?? null;
}

/**
 * Resolves with `git ls-remote` (no token needed), falling back to
 * `gh api repos/<repo>/commits/<ref>`. Each repo@ref is resolved once,
 * failures included.
 */
export function defaultResolver(): Resolver {
  const cache = new Map<string, string | Error>();
  return (repo, ref) => {
    const key = `${repo}@${ref}`;
    if (!cache.has(key)) {
      let result: string | Error;
      try {
        const out = execFileSync(
          'git',
          ['ls-remote', `https://github.com/${repo}`, `refs/tags/${ref}`, `refs/tags/${ref}^{}`, `refs/heads/${ref}`],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 },
        );
        const sha = shaFromLsRemote(out, ref);
        if (!sha) throw new Error(`no tag or branch ${ref} in ${repo}`);
        result = sha;
      } catch (gitErr) {
        try {
          result = execFileSync('gh', ['api', `repos/${repo}/commits/${encodeURIComponent(ref)}`, '--jq', '.sha'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 60_000,
          }).trim();
        } catch {
          result = gitErr instanceof Error ? gitErr : new Error(String(gitErr));
        }
      }
      cache.set(key, result);
    }
    const hit = cache.get(key)!;
    if (hit instanceof Error) throw new Error(hit.message.split('\n')[0]);
    return hit;
  };
}

export function workflowFiles(root: string): string[] {
  const out: string[] = [];
  const wfDir = path.join(root, '.github/workflows');
  for (const f of readdirSync(wfDir).sort()) {
    if (/\.ya?ml$/.test(f)) out.push(path.join(wfDir, f));
  }
  const actionsDir = path.join(root, '.github/actions');
  const walk = (dir: string) => {
    for (const f of readdirSync(dir).sort()) {
      const p = path.join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/^action\.ya?ml$/.test(f)) out.push(p);
    }
  };
  try {
    walk(actionsDir);
  } catch {
    // no composite actions
  }
  return out;
}

function main(): void {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  if (apply && args.includes('--dry-run')) {
    console.error('Pass either --dry-run or --apply, not both.');
    process.exit(2);
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const resolve = defaultResolver();
  const all: Change[] = [];
  const failed: Array<{ file: string; line: number; uses: string; error: string }> = [];
  for (const file of workflowFiles(root)) {
    const rel = path.relative(root, file);
    const before = readFileSync(file, 'utf8');
    const { text, changes, unresolved } = pinText(before, rel, resolve);
    all.push(...changes);
    failed.push(...unresolved);
    if (apply && text !== before) writeFileSync(file, text);
  }

  const byRef = new Map<string, { sha: string; count: number }>();
  for (const c of all) {
    const key = `${c.action}@${c.from}`;
    const e = byRef.get(key) ?? { sha: c.to, count: 0 };
    e.count++;
    byRef.set(key, e);
  }
  console.log(`| action@tag | commit | uses |`);
  console.log(`|---|---|---:|`);
  for (const [key, e] of [...byRef].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))) {
    console.log(`| \`${key}\` | \`${e.sha}\` | ${e.count} |`);
  }
  console.log(`\n${all.length} reference(s) in ${new Set(all.map((c) => c.file)).size} file(s) ${apply ? 'pinned' : 'would be pinned (dry run)'}.`);
  for (const f of failed) console.log(`::warning file=${f.file},line=${f.line}::could not resolve ${f.uses}: ${f.error}`);
  if (failed.length) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
