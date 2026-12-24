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
 * Squash merges are how this repo merges, so the pull requests decide first
 * (owner request 2026-12-20, 238 branches): a branch whose pull request was
 * MERGED, and whose head is still the commit that PR merged, is done and is
 * deleted. GitHub keeps `refs/pull/<n>/head`, so the PR page can restore it.
 * A branch that moved after its PR merged, or whose PRs were all closed
 * without merging, is kept — unless it is named in --also-closed (a closed PR
 * that another PR replaced) and its head is still that PR's head. A branch
 * with no PR at all falls back to the strict compare rule above.
 *
 * Never touched, whatever the rules say: the default branch, `state/*`
 * (ADR-0005 bot state branches), `gh-pages`, any branch with an open PR, and
 * the names in --keep.
 *
 * Usage:
 *   npx tsx scripts/ci/prune-merged-branches.ts --dry-run   # default: report only
 *   npx tsx scripts/ci/prune-merged-branches.ts --apply     # delete the list
 *     [--keep a,b]          never delete these
 *     [--also-closed a,b]   closed-unmerged PR branches that were replaced
 *     [--retired a@sha,b@sha]  branches a person read and gave up, each only
 *                           while its head is still the commit they read
 * Env: GITHUB_REPOSITORY (default ArtemioPadilla/watchboard). Needs `gh`
 * authenticated with contents:write on the repo for --apply.
 *
 * Run by .github/workflows/prune-branches.yml (manual, dry run by default;
 * weekly with the PR rule only). The repo setting Settings → General →
 * "Automatically delete head branches" does the same for future merges.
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
  | { branch: string; action: 'delete'; behind: number; why?: string }
  | { branch: string; action: 'keep'; reason: string };

/** One pull request whose head is the branch (same repository only). */
export interface PrInfo {
  number: number;
  state: 'open' | 'closed';
  merged: boolean;
  headSha: string;
}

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

/**
 * Pure decision for one branch from its pull requests. Returns null when the
 * branch has no PR: the caller then applies `classify` (the compare rule).
 */
export function classifyByPr(
  branch: string,
  sha: string,
  opts: { defaultBranch: string; prs: PrInfo[]; keep?: Set<string>; alsoClosed?: Set<string>; retired?: Set<string> },
): Verdict | null {
  if (branch === opts.defaultBranch) return { branch, action: 'keep', reason: 'default branch' };
  if (PROTECTED_NAMES.has(branch) || PROTECTED_PREFIXES.some((p) => branch.startsWith(p))) {
    return { branch, action: 'keep', reason: 'protected (bot state / pages)' };
  }
  if (opts.keep?.has(branch)) return { branch, action: 'keep', reason: 'kept by name' };
  if (opts.prs.some((p) => p.state === 'open')) return { branch, action: 'keep', reason: 'open PR' };
  if (opts.retired?.has(`${branch}@${sha}`)) return { branch, action: 'delete', behind: 0, why: 'retired by name at this commit' };
  if (!opts.prs.length) return null;
  const merged = opts.prs.filter((p) => p.merged);
  if (merged.length) {
    const same = merged.find((p) => p.headSha === sha);
    if (same) return { branch, action: 'delete', behind: 0, why: `PR #${same.number} merged` };
    return { branch, action: 'keep', reason: 'moved after its PR merged' };
  }
  const closed = opts.prs.find((p) => p.headSha === sha);
  if (opts.alsoClosed?.has(branch) && closed) {
    return { branch, action: 'delete', behind: 0, why: `PR #${closed.number} closed, replaced` };
  }
  return { branch, action: 'keep', reason: 'PR closed without merging' };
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
  const list = (flag: string) => {
    const i = args.indexOf(flag);
    return new Set(i >= 0 ? (args[i + 1] ?? '').split(',').map((s) => s.trim()).filter(Boolean) : []);
  };
  const keepNames = list('--keep');
  const alsoClosed = list('--also-closed');
  const retired = list('--retired');
  const repo = process.env.GITHUB_REPOSITORY || 'ArtemioPadilla/watchboard';
  const defaultBranch = gh(['api', `repos/${repo}`, '--jq', '.default_branch']).trim();
  const heads = new Map<string, string>();
  for (const line of gh(['api', `repos/${repo}/branches?per_page=100`, '--paginate', '--jq', '.[]|[.name, .commit.sha]|@tsv']).split('\n')) {
    const [name, sha] = line.split('\t');
    if (name && sha) heads.set(name.trim(), sha.trim());
  }
  const branches = [...heads.keys()];
  // REST, not `gh pr list` (GraphQL): works with a plain REST token too.
  const prsByHead = new Map<string, PrInfo[]>();
  const prLines = gh([
    'api', `repos/${repo}/pulls?state=all&per_page=100`, '--paginate',
    '--jq', '.[]|select(.head.repo.full_name != null)|[.number, .state, (.merged_at != null), .head.ref, .head.sha, .head.repo.full_name]|@tsv',
  ]).split('\n');
  for (const line of prLines) {
    const [number, state, merged, ref, headSha, fullName] = line.split('\t');
    if (!ref || (fullName ?? '').toLowerCase() !== repo.toLowerCase()) continue; // a fork's branch of the same name is not ours
    const pr: PrInfo = { number: Number(number), state: state === 'open' ? 'open' : 'closed', merged: merged === 'true', headSha: headSha ?? '' };
    prsByHead.set(ref, [...(prsByHead.get(ref) ?? []), pr]);
  }
  const openPrHeads = new Set([...prsByHead].filter(([, prs]) => prs.some((p) => p.state === 'open')).map(([ref]) => ref));

  const verdicts: Verdict[] = [];
  for (const branch of branches) {
    const byPr = classifyByPr(branch, heads.get(branch)!, { defaultBranch, prs: prsByHead.get(branch) ?? [], keep: keepNames, alsoClosed, retired });
    if (byPr) {
      verdicts.push(byPr);
      continue;
    }
    let compare: Compare | null = null;
    try {
      compare = JSON.parse(gh([
        'api', `repos/${repo}/compare/${encodeURIComponent(defaultBranch)}...${encodeURIComponent(branch)}`,
        '--jq', '{status, ahead_by, behind_by}',
      ])) as Compare;
    } catch {
      compare = null;
    }
    verdicts.push(classify(branch, { defaultBranch, openPrHeads, compare }));
  }

  const del = verdicts.filter((v): v is Extract<Verdict, { action: 'delete' }> => v.action === 'delete');
  const keep = verdicts.filter((v): v is Extract<Verdict, { action: 'keep' }> => v.action === 'keep');
  console.log(`${branches.length} remote branches; ${del.length} to delete (merged pull request, or fully merged into ${defaultBranch}).`);
  console.log('\n| branch to delete | why |\n|---|---|');
  for (const v of del) console.log(`| \`${v.branch}\` | ${v.why ?? `main contains it (${v.behind} behind)`} |`);
  const reasons = new Map<string, number>();
  for (const v of keep) {
    const r = v.reason.replace(/ \(\d+ ahead\)$/, '');
    reasons.set(r, (reasons.get(r) ?? 0) + 1);
  }
  console.log('\nKept:', [...reasons].map(([r, n]) => `${n} ${r}`).join(', '));
  console.log('\n| kept branch | reason |\n|---|---|');
  for (const v of keep) console.log(`| \`${v.branch}\` | ${v.reason} |`);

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
