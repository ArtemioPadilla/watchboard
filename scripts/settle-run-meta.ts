/**
 * settle-run-meta.ts — after a data-update run, stamp `meta.lastUpdated` only
 * if the run changed real data, and drop the run's digest if it did not.
 *
 * Runs in the nightly's update job ("Stamp update-log" in update-data.yml),
 * right after the Claude step, against the checkout's HEAD. The rule and its
 * reasons are in scripts/lib/run-meta.ts.
 *
 * Usage:
 *   npx tsx scripts/settle-run-meta.ts --slug iran-conflict [--now 2026-12-08T14:00:00Z] [--dry-run]
 *
 * Prints `real_changes=<n>` last so a workflow can read it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { realChanges, settleRunMeta, type ChangedFile, type MetaLike } from './lib/run-meta';

const args = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : undefined;
};
const slug = arg('--slug');
const now = arg('--now') ?? new Date().toISOString();
const dryRun = args.includes('--dry-run');

if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
  console.error('settle-run-meta: --slug <tracker> is required');
  process.exit(1);
}

const trackerDir = `trackers/${slug}`;
if (!fs.existsSync(trackerDir)) {
  console.log(`settle-run-meta: ${trackerDir} does not exist, nothing to do`);
  console.log('real_changes=0');
  process.exit(0);
}

function git(...a: string[]): string {
  return execFileSync('git', a, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

/** File content at HEAD, or null if it is not tracked there. */
function atHead(repoPath: string): string | null {
  try {
    return execFileSync('git', ['show', `HEAD:${repoPath}`], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

function inTree(repoPath: string): string | null {
  return fs.existsSync(repoPath) ? fs.readFileSync(repoPath, 'utf8') : null;
}

function parse<T>(raw: string | null): T | null {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

// `git diff HEAD` covers modified, deleted and staged files; `ls-files
// --others` the new ones (new event partitions are the usual real change).
// Both print paths relative to the repo root; run this from there.
const tracked = git('diff', '--name-only', 'HEAD', '--', trackerDir).split('\n').filter(Boolean);
const untracked = git('ls-files', '--others', '--exclude-standard', '--', trackerDir).split('\n').filter(Boolean);

const files: ChangedFile[] = [...new Set([...tracked, ...untracked])].map((p) => ({
  path: path.posix.relative(trackerDir, p),
  before: atHead(p),
  after: inTree(p),
}));

const real = realChanges(files);
const metaPath = `${trackerDir}/data/meta.json`;
const digestsPath = `${trackerDir}/data/digests.json`;
const headMetaRaw = atHead(metaPath);
const headDigestsRaw = atHead(digestsPath);

const result = settleRunMeta({
  meta: parse<MetaLike>(inTree(metaPath)),
  headMeta: parse<MetaLike>(headMetaRaw),
  digests: parse<unknown[]>(inTree(digestsPath)),
  headDigests: parse<unknown[]>(headDigestsRaw),
  realChanges: real,
  now,
});

console.log(`settle-run-meta: ${slug}: ${files.length} changed file(s), ${real.length} with real data`);
for (const p of real.slice(0, 20)) console.log(`  real: ${p}`);
for (const n of result.notes) console.log(`  ${n}`);

if (!dryRun) {
  if (result.meta) {
    const headMeta = parse<MetaLike>(headMetaRaw);
    // Unchanged from HEAD → write HEAD's bytes, so git sees no diff at all.
    const out = headMetaRaw !== null && JSON.stringify(result.meta) === JSON.stringify(headMeta)
      ? headMetaRaw
      : JSON.stringify(result.meta, null, 2) + '\n';
    fs.writeFileSync(metaPath, out);
  }
  if (!result.changed) {
    if (headDigestsRaw !== null) fs.writeFileSync(digestsPath, headDigestsRaw);
    else if (fs.existsSync(digestsPath)) fs.unlinkSync(digestsPath);
  }
}

console.log(`real_changes=${real.length}`);
