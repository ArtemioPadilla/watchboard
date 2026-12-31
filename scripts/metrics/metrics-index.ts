#!/usr/bin/env tsx
/**
 * metrics-index.ts — rebuild public/_metrics/index.json from the run files.
 *
 * Every hourly act job used to read, append to and rewrite index.json itself.
 * Ten matrix jobs pushing the same file at once made it the source of ~70% of
 * their push conflicts (review 2026-12, H-05: 251 conflicts in 30 days, up to
 * five retries a job). Now a job writes only its own run file under
 * public/_metrics/runs/, and this script — run once per workflow, after the
 * jobs that write runs — folds every run file that the index does not list
 * yet into it. One writer per run, one aggregation per workflow.
 *
 * Rules:
 *   - an entry already in the index is kept as it is (key: `file`);
 *   - a run file the index lacks becomes an entry derived from its contents:
 *     trackerCount = trackersResolved.length, errorCount =
 *     validation.errors.length, pipeline defaults to 'nightly' as in
 *     MetricsIndexEntrySchema — the same numbers the inline writers recorded;
 *   - entries older than RETENTION_DAYS are dropped, and so are their run
 *     files (otherwise public/_metrics/runs/ grows forever);
 *   - a run file that does not parse is reported and left alone, never
 *     indexed and never deleted.
 *
 * Usage: npx tsx scripts/metrics/metrics-index.ts [--dir public/_metrics] [--now <iso>] [--dry-run]
 */
import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RETENTION_DAYS = 90;

export interface IndexEntry {
  file: string;
  timestamp: string;
  status: string;
  trackerCount: number;
  errorCount: number;
  pipeline?: string;
}

/** The fields of a run file the index needs; anything else is ignored. */
interface RunLike {
  timestamp?: unknown;
  status?: unknown;
  pipeline?: unknown;
  trackersResolved?: unknown;
  validation?: { errors?: unknown };
  research?: { trackers?: unknown; medianSearches?: unknown; eventsAdded?: unknown; kpisUpdated?: unknown };
}

/**
 * A run that asked for topics and did nothing at all: no search, no event, no
 * figure. On 26 and 27 Dec 2026 the weekly quota was spent, 43 sessions died
 * at once, the files they had not touched validated, and both nights went down
 * as a success.
 */
export function nothingDone(run: unknown): boolean {
  const r = (run as RunLike | null)?.research;
  return !!r && Number(r.trackers) > 0 && r.medianSearches === 0 && r.eventsAdded === 0 && r.kpisUpdated === 0;
}

/** The index entry for one run file, or null when the file lacks what an entry needs. */
export function entryFromRun(file: string, run: unknown): IndexEntry | null {
  if (!run || typeof run !== 'object') return null;
  const r = run as RunLike;
  if (typeof r.timestamp !== 'string' || Number.isNaN(Date.parse(r.timestamp))) return null;
  if (typeof r.status !== 'string') return null;
  return {
    file,
    timestamp: r.timestamp,
    status: nothingDone(run) ? 'failure' : r.status,
    trackerCount: Array.isArray(r.trackersResolved) ? r.trackersResolved.length : 0,
    errorCount: Array.isArray(r.validation?.errors) ? r.validation!.errors.length : 0,
    pipeline: typeof r.pipeline === 'string' ? r.pipeline : 'nightly',
  };
}

export interface RebuildResult {
  index: IndexEntry[];
  /** Run files whose entry was added this time. */
  added: string[];
  /** Run files to delete: their entry is past retention. */
  expiredFiles: string[];
  /** Run files that could not be read as a run. */
  unreadable: string[];
}

/**
 * Merge the run files into the index. `runs` maps a file name under runs/ to
 * its parsed contents (or `undefined` when it did not parse). Pure.
 */
export function rebuildIndex(
  existing: IndexEntry[],
  runs: Map<string, unknown>,
  now: Date,
  retentionDays: number = RETENTION_DAYS,
): RebuildResult {
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000).toISOString();
  const byFile = new Map<string, IndexEntry>();
  for (const e of existing) if (e && typeof e.file === 'string') byFile.set(e.file, e);

  const added: string[] = [];
  const unreadable: string[] = [];
  const runTimestamp = new Map<string, string>();
  for (const [file, run] of [...runs].sort(([a], [b]) => a.localeCompare(b))) {
    const entry = entryFromRun(file, run);
    if (!entry) {
      unreadable.push(file);
      continue;
    }
    runTimestamp.set(file, entry.timestamp);
    if (!byFile.has(file)) {
      byFile.set(file, entry);
      added.push(file);
    }
  }

  const index = [...byFile.values()]
    .filter((e) => e.timestamp >= cutoff)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.file.localeCompare(b.file));
  const kept = new Set(index.map((e) => e.file));
  const expiredFiles = [...runTimestamp.keys()].filter((f) => !kept.has(f)).sort();
  return { index, added: added.filter((f) => kept.has(f)), expiredFiles, unreadable };
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function main(): void {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const dir = resolve(arg('--dir') ?? join(root, 'public', '_metrics'));
  const now = arg('--now') ? new Date(arg('--now')!) : new Date();
  const dryRun = process.argv.includes('--dry-run');
  const indexPath = join(dir, 'index.json');
  const runsDir = join(dir, 'runs');

  let existing: IndexEntry[] = [];
  if (existsSync(indexPath)) {
    // A corrupt index is an error, not an empty one: rebuilding from runs/
    // alone would silently drop every entry whose run file is gone.
    const parsed = JSON.parse(readFileSync(indexPath, 'utf8'));
    if (!Array.isArray(parsed)) throw new Error(`${indexPath} is not a JSON array`);
    existing = parsed;
  }

  const runs = new Map<string, unknown>();
  if (existsSync(runsDir)) {
    for (const f of readdirSync(runsDir)) {
      if (!f.endsWith('.json')) continue;
      try {
        runs.set(f, JSON.parse(readFileSync(join(runsDir, f), 'utf8')));
      } catch {
        runs.set(f, undefined);
      }
    }
  }

  const result = rebuildIndex(existing, runs, now);
  console.log(
    `metrics-index: ${result.index.length} entries (${existing.length} before), ` +
      `${result.added.length} run file(s) added, ${result.expiredFiles.length} expired run file(s) removed`,
  );
  for (const f of result.added) console.log(`  + ${f}`);
  for (const f of result.unreadable) {
    console.log(`::warning::metrics-index: public/_metrics/runs/${f} is not a readable run file; left alone`);
  }
  if (dryRun) return;
  writeFileSync(indexPath, JSON.stringify(result.index, null, 2) + '\n');
  for (const f of result.expiredFiles) unlinkSync(join(runsDir, f));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
