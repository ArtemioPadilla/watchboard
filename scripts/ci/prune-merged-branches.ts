/**
 * List — and, only with --apply, delete — remote branches that are fully
 * merged into main (security audit 2026-12-19, step 12a: 206 remote
 * branches, most of them finished PRs).
 *
 * "Fully merged" is strict: GitHub's compare API must say main contains the
 * branch head (`status` "behind" or "identical", `ahead_by` 0). A
 * squash-merged branch shows as "diverged" (its commits are not in main, only
 * their squash), so it is reported as "diverged" and never deleted here;
 * deleting those is a human decision per branch.
 *
 * Never touched, whatever the compare says: the default branch, `state/*`
 * (ADR-0005 bot state branches), `gh-pages`, and any branch with an open PR.
 *
 * Usage:
 *   npx tsx scripts/ci/prune-merged-branches.ts --dry-run   # default: report only
 *   npx tsx scripts/ci/prune-merged-branches.ts --apply     # delete the "merged" list
 * Env: GITHUB_REPOSITORY (default ArtemioPadilla/watchboard). Needs `gh`
 * authenticated with contents:write on the repo for --apply.
 *
 * Not run by any workflow. Repo setting worth turning on instead of re-running
 * this: Settings → General → "Automatically delete head branches".
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Compare {
  status: string;
  ahead_by: number;
  behind_by: number;
}

export type Verdict =
  | { branch: string; action: 'delete'; behind: number }
  | { branch: string; action: 'keep'; reason: string };

const PROTECTED_PREFIXES = ['state/'];
const PROTECTED_NAMES = new Set(['gh-pages']);

/** Pure decision for one branch. `compare` null = the API call failed. */
export function classify(
  branch: string,
  opts: { defaultBranch: string; openPrHeads: Set<string>; compare: Compare | null },
): Verdict {
  if (branch === opts.defaultBranch) return { branch, action: 'keep', reason: 'default branch' };
  if (PROTECTED_NAMES.has(branch) || PROTECTED_PREFIXES.some((p) => branch.startsWith(p))) {
    return { branch, action: 'keep', reason: 'protected (bot state / pages)' };
  }
  if (opts.openPrHeads.has(branch)) return { branch, action: 'keep', reason: 'open PR' };
  const c = opts.compare;
  if (!c) return { branch, action: 'keep', reason: 'compare failed' };
  if ((c.status === 'behind' || c.status === 'identical') && c.ahead_by === 0) {
    return { branch, action: 'delete', behind: c.behind_by };
  }
  return { branch, action: 'keep', reason: `${c.status} (${c.ahead_by} ahead)` };
}

function gh(args: string[]): string {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

function main(): void {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  if (apply && args.includes('--dry-run')) {
    console.error('Pass either --dry-run or --apply, not both.');
    process.exit(2);
  }
  const repo = process.env.GITHUB_REPOSITORY || 'ArtemioPadilla/watchboard';
  const defaultBranch = gh(['api', `repos/${repo}`, '--jq', '.default_branch']).trim();
  const branches = gh(['api', `repos/${repo}/branches`, '--paginate', '--jq', '.[].name'])
    .split('\n').map((s) => s.trim()).filter(Boolean);
  const openPrHeads = new Set(
    // REST, not `gh pr list` (GraphQL): works with a plain REST token too.
    gh(['api', `repos/${repo}/pulls?state=open&per_page=100`, '--paginate', '--jq', '.[].head.ref'])
      .split('\n').map((s) => s.trim()).filter(Boolean),
  );

  const verdicts: Verdict[] = [];
  for (const branch of branches) {
    let compare: Compare | null = null;
    if (branch !== defaultBranch && !openPrHeads.has(branch)) {
      try {
        compare = JSON.parse(gh([
          'api', `repos/${repo}/compare/${encodeURIComponent(defaultBranch)}...${encodeURIComponent(branch)}`,
          '--jq', '{status, ahead_by, behind_by}',
        ])) as Compare;
      } catch {
        compare = null;
      }
    }
    verdicts.push(classify(branch, { defaultBranch, openPrHeads, compare }));
  }

  const del = verdicts.filter((v): v is Extract<Verdict, { action: 'delete' }> => v.action === 'delete');
  const keep = verdicts.filter((v): v is Extract<Verdict, { action: 'keep' }> => v.action === 'keep');
  console.log(`${branches.length} remote branches; ${del.length} fully merged into ${defaultBranch}.`);
  console.log('\n| fully merged branch | commits behind main |\n|---|---:|');
  for (const v of del) console.log(`| \`${v.branch}\` | ${v.behind} |`);
  const reasons = new Map<string, number>();
  for (const v of keep) {
    const r = v.reason.replace(/ \(\d+ ahead\)$/, '');
    reasons.set(r, (reasons.get(r) ?? 0) + 1);
  }
  console.log('\nKept:', [...reasons].map(([r, n]) => `${n} ${r}`).join(', '));

  if (!apply) {
    console.log('\nDry run: nothing deleted. Re-run with --apply to delete the branches above.');
    return;
  }
  let failed = 0;
  for (const v of del) {
    try {
      gh(['api', '-X', 'DELETE', `repos/${repo}/git/refs/heads/${v.branch}`]);
      console.log(`deleted ${v.branch}`);
    } catch (err) {
      failed++;
      console.error(`::warning::could not delete ${v.branch}: ${err instanceof Error ? err.message.split('\n')[0] : err}`);
    }
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
