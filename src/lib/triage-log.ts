import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, readdirSync, unlinkSync } from 'fs';
import { dirname, join, basename } from 'path';
import type { TriageLog, TriageLogEntry } from '../../scripts/hourly-types';

/**
 * Weekly-partitioned triage audit log.
 *
 * Layout (all under public/_hourly/):
 * - triage-log.json            — main file: entries for the CURRENT + PREVIOUS
 *                                ISO week only, plus a `weeks` index of the
 *                                available archive files. Stays small.
 * - triage-log-YYYY-Www.json   — weekly archive files, written when entries
 *                                age out of the main window. Loaded on demand
 *                                by the audit page ("Load more"). Deleted once
 *                                their week falls outside
 *                                ARCHIVE_RETENTION_WEEKS (see
 *                                expiredArchiveWeeks).
 *
 * appendTriageEntries() is a single atomic read-modify-write that appends,
 * partitions aged-out entries into weekly files, prunes the main file, and
 * stamps `lastPruned` — so the old append/prune race (which froze lastPruned)
 * cannot recur. The first run against a legacy monolithic triage-log.json
 * performs the one-time migration automatically (all old entries are split
 * into weekly files and the main file is rewritten pruned).
 *
 * Heavy-scan decisions (scanType 'heavy') reach the main log through a second
 * file, heavy-triage.json next to it, because triage-log.json must keep a
 * single writer. The light scan commits it every 15 minutes; if the heavy scan
 * (hourly-scan.yml) committed it too, both append to the end of the same
 * array and rewrite `lastPruned`, so whichever job rebased second would hit a
 * content conflict on every overlap -- and the light scan's push fails on a
 * conflict, losing its alert state (the next run re-posts). Instead the heavy
 * scan writes only heavy-triage.json (recordHeavyDecisions) and every
 * appendTriageEntries call folds its entries into the main log, deduplicated,
 * so they appear within one light-scan cycle.
 */

export function readTriageLog(path: string): TriageLog {
  if (!existsSync(path)) return { version: 1, lastPruned: '', entries: [] };
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as TriageLog;
    if (raw.version !== 1 || !Array.isArray(raw.entries)) return { version: 1, lastPruned: '', entries: [] };
    return raw;
  } catch {
    return { version: 1, lastPruned: '', entries: [] };
  }
}

/** Atomic write: tmp + rename (rename is atomic on POSIX). */
/**
 * A candidate's feed description (`summary`) is source text for the act job,
 * read from the pending queue; the audit log does not need it, and keeping it
 * there would grow a file the audit page downloads by ~400 bytes an entry.
 */
function withoutFeedSummary(this: unknown, key: string, value: unknown): unknown {
  if ((key === 'summary' || key === 'articleTitle') && this && typeof this === 'object' && 'feedOrigin' in this && 'url' in this) return undefined;
  return value;
}

function writeTriageLog(log: TriageLog, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmpPath = `${path}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(log, withoutFeedSummary, 2), 'utf8');
  renameSync(tmpPath, path);
}

/** ISO week key ("2026-W24") for an ISO timestamp, computed in UTC. */
export function isoWeekKey(isoTimestamp: string | number | Date): string {
  const d = new Date(isoTimestamp);
  if (isNaN(d.getTime())) return 'unknown';
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = t.getUTCDay() || 7; // Mon=1 … Sun=7
  t.setUTCDate(t.getUTCDate() + 4 - dayNum); // nearest Thursday
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((t.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** Path of the weekly archive file next to the main log. */
export function weeklyLogPath(mainPath: string, week: string): string {
  const base = basename(mainPath, '.json');
  return join(dirname(mainPath), `${base}-${week}.json`);
}

/** Scan the log directory for available weekly archive files (sorted ascending). */
function listArchiveWeeks(mainPath: string): string[] {
  const dir = dirname(mainPath);
  if (!existsSync(dir)) return [];
  const base = basename(mainPath, '.json');
  const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d{4}-W\\d{2})\\.json$`);
  return readdirSync(dir)
    .map((f) => f.match(re)?.[1])
    .filter((w): w is string => Boolean(w))
    .sort();
}

/**
 * Weeks of triage history kept on disk. Weekly archives were never pruned:
 * by 2026-12 there were 15 of them (W34-W48, 28 MB), all committed and all
 * served from GitHub Pages, growing about 2 MB a week (review item H-02).
 * Eight weeks keeps two months of audit trail for the "Load more" button.
 */
export const ARCHIVE_RETENTION_WEEKS = 8;

const WEEK_KEY_RE = /^\d{4}-W\d{2}$/;

/**
 * Pure: the archive weeks that fall outside the retention window and must be
 * deleted. The oldest week kept is the ISO week containing
 * `now - retentionWeeks * 7 days`, so every entry from the last
 * `retentionWeeks * 7` days always survives (and at most one extra week).
 * Week keys are zero-padded ("2026-W09"), so plain string comparison orders
 * them correctly, across year boundaries too. Malformed keys are never
 * returned: this function only ever names files it understands.
 */
export function expiredArchiveWeeks(
  weeks: readonly string[],
  now: number,
  retentionWeeks: number = ARCHIVE_RETENTION_WEEKS,
): string[] {
  const oldestKept = isoWeekKey(now - retentionWeeks * 7 * 86_400_000);
  return weeks.filter((w) => WEEK_KEY_RE.test(w) && w < oldestKept).sort();
}

/**
 * Identity of an entry for dedup. The title is part of it because a heavy-scan
 * entry built from a plan event that cites no source has an empty URL, and
 * two of those from one run would otherwise collapse into one.
 */
function entryKey(e: TriageLogEntry): string {
  return `${e.timestamp}|${e.candidate?.url ?? ''}|${e.decision}|${e.candidate?.title ?? ''}`;
}

/** File name of the heavy scan's decisions, next to the main log. */
export const HEAVY_TRIAGE_FILE = 'heavy-triage.json';

/**
 * Days of decisions heavy-triage.json keeps. It is only a hand-off: the light
 * scan folds it into the main log within 15 minutes. Three days covers a light
 * scan outage, and stays well inside the main file's window (current +
 * previous ISO week, never less than the last 7 days), so an entry that is
 * still here is still in the main file and the dedup below sees it.
 */
export const HEAVY_TRIAGE_RETENTION_DAYS = 3;

/** Path of heavy-triage.json for a given main log path. */
export function heavyTriagePath(mainPath: string): string {
  return join(dirname(mainPath), HEAVY_TRIAGE_FILE);
}

/**
 * Record heavy-scan decisions in heavy-triage.json (the heavy scan is its only
 * writer). Deduplicated by entryKey, pruned to
 * HEAVY_TRIAGE_RETENTION_DAYS. Re-reads the file after writing and throws if
 * an entry is missing: a step that says it logged N decisions must have.
 * Returns the number of new entries written.
 */
export function recordHeavyDecisions(
  entries: TriageLogEntry[],
  path: string,
  now: number = Date.now(),
): number {
  const cutoff = now - HEAVY_TRIAGE_RETENTION_DAYS * 86_400_000;
  const fresh = (e: TriageLogEntry) => {
    const t = Date.parse(e.timestamp);
    return Number.isFinite(t) && t >= cutoff;
  };
  const log = readTriageLog(path);
  log.entries = log.entries.filter(fresh);
  const seen = new Set(log.entries.map(entryKey));
  let added = 0;
  for (const e of entries.filter(fresh)) {
    const key = entryKey(e);
    if (seen.has(key)) continue;
    seen.add(key);
    log.entries.push(e);
    added++;
  }
  log.lastPruned = new Date(now).toISOString();
  writeTriageLog(log, path);

  const written = new Set(readTriageLog(path).entries.map(entryKey));
  const missing = entries.filter((e) => fresh(e) && !written.has(entryKey(e)));
  if (missing.length > 0) {
    throw new Error(`recordHeavyDecisions: ${missing.length} entr(y/ies) not found in ${path} after writing`);
  }
  return added;
}

/**
 * Append entries to the audit log, partition aged-out entries into weekly
 * archive files, prune the main file to the current + previous ISO week,
 * delete archive files older than ARCHIVE_RETENTION_WEEKS, and stamp
 * `lastPruned` — all in one atomic read-modify-write.
 *
 * Also folds in the heavy scan's decisions from heavy-triage.json next to
 * `path` (see the file header): entries not already in the main log are
 * appended. Pass `heavyPath: null` to skip that.
 *
 * Returns the number of entries moved out of the main file (archived, or
 * dropped because their week is already past retention).
 */
export function appendTriageEntries(
  entries: TriageLogEntry[],
  path: string,
  opts: { heavyPath?: string | null } = {},
): number {
  const current = readTriageLog(path);
  current.entries.push(...entries);

  const now = Date.now();
  const keepWeeks = new Set([isoWeekKey(now), isoWeekKey(now - 7 * 86_400_000)]);

  // Only entries inside the main window: one that has aged out was merged
  // while it was in the window, and re-merging it would only re-archive it.
  const heavyPath = opts.heavyPath === undefined ? heavyTriagePath(path) : opts.heavyPath;
  if (heavyPath && heavyPath !== path) {
    const inMain = new Set(current.entries.map(entryKey));
    for (const e of readTriageLog(heavyPath).entries) {
      if (e?.scanType !== 'heavy' || !keepWeeks.has(isoWeekKey(e.timestamp))) continue;
      const key = entryKey(e);
      if (inMain.has(key)) continue;
      inMain.add(key);
      current.entries.push(e);
    }
  }

  const keep: TriageLogEntry[] = [];
  const toArchive = new Map<string, TriageLogEntry[]>();
  for (const e of current.entries) {
    const wk = isoWeekKey(e.timestamp);
    if (keepWeeks.has(wk)) {
      keep.push(e);
    } else {
      if (!toArchive.has(wk)) toArchive.set(wk, []);
      toArchive.get(wk)!.push(e);
    }
  }

  // Weeks past retention are neither written nor kept. An aged-out entry
  // whose week has already expired is dropped instead of recreating the file
  // that the deletion below would remove anyway.
  const expired = new Set(expiredArchiveWeeks([...listArchiveWeeks(path), ...toArchive.keys()], now));

  // Merge aged-out entries into their weekly archive files (idempotent —
  // deduped by entryKey so re-runs can't duplicate).
  for (const [week, list] of toArchive) {
    if (expired.has(week)) continue;
    const archivePath = weeklyLogPath(path, week);
    const archive = readTriageLog(archivePath);
    const seen = new Set(archive.entries.map(entryKey));
    for (const e of list) {
      const key = entryKey(e);
      if (seen.has(key)) continue;
      seen.add(key);
      archive.entries.push(e);
    }
    writeTriageLog(archive, archivePath);
  }

  for (const week of expired) {
    const archivePath = weeklyLogPath(path, week);
    if (existsSync(archivePath)) unlinkSync(archivePath);
  }

  const archived = current.entries.length - keep.length;
  current.entries = keep;
  current.lastPruned = new Date().toISOString();
  current.weeks = listArchiveWeeks(path);
  writeTriageLog(current, path);
  return archived;
}

/**
 * Back-compat wrapper. Appending already prunes atomically; this just runs the
 * same partition/prune pass with no new entries. The `keepDays` parameter is
 * retained for signature compatibility — retention is week-based (current +
 * previous ISO week ≈ 7–14 days in the main file, ARCHIVE_RETENTION_WEEKS in
 * the weekly archives) regardless of its value.
 */
export function pruneTriageLog(path: string, _keepDays?: number): number {
  return appendTriageEntries([], path);
}
