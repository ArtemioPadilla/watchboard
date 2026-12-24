#!/usr/bin/env tsx
/**
 * daily-log.ts — one entry per published breaking brief in
 * video/state/daily-log.json, which /videos/ reads.
 *
 * This was an inline `node -e` in daily-video.yml. It moved here so the
 * entry's shape is tested, now that it carries which cut was published
 * (owner decision V1, 2026-12-09: WatchboardDaily and WatchboardDaily-Hook a
 * week each, #243). `cut` + `compositionId` let the two be compared later
 * against the Bluesky/Telegram numbers for the same dates. Entries written
 * before this field existed were all the daily brief.
 *
 * CLI (run from the repository root by daily-video.yml):
 *   npx tsx video/src/daily-log.ts --date YYYY-MM-DD --cut daily|hook \
 *     --video <mp4> --narrated <mp4> [--run-id <id>] [--breaking <json>] [--log <json>]
 */
import { existsSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { selectCut, type VideoCut } from './select-cut.js';

export interface DailyLogItem {
  slug: string;
  name: string;
  icon?: string;
  headline?: string;
  kpiLabel?: string;
  kpiValue?: unknown;
  kpiPrefix?: string;
  kpiSuffix?: string;
  sourceTier?: unknown;
  sourceLabel?: string;
  thumbnailUrl: string | null;
}

export interface DailyLogEntry {
  date: string;
  renderedAt: string;
  mode: 'breaking';
  /** Which cut was rendered and published (since 2026-12-09; absent = `daily`). */
  cut: VideoCut;
  compositionId: string;
  /** brief | deepdive for the formats in src/formats (cli.ts log); absent for this legacy cut. */
  format?: string;
  items: DailyLogItem[];
  file: string | null;
  fileSizeMb: number | null;
  narratedFile: string | null;
  narratedSizeMb: number | null;
  runId?: string;
}

interface BreakingTracker {
  slug: string;
  name: string;
  icon?: string;
  headline?: string;
  kpiLabel?: string;
  kpiValue?: unknown;
  kpiPrefix?: string;
  kpiSuffix?: string;
  sourceTier?: unknown;
  sourceLabel?: string;
  thumbnailUrls?: unknown;
}

export interface EntryInput {
  date: string;
  cut: string | undefined;
  breaking: { trackers?: BreakingTracker[] };
  file: string;
  fileSize: number | null;
  narratedFile: string;
  narratedSize: number | null;
  runId?: string;
  now: Date;
}

const mb = (bytes: number | null) => (bytes ? +(bytes / 1024 / 1024).toFixed(2) : null);

/** The entry for one day. An unknown `cut` is recorded as what selectCut would render: `daily`. */
export function buildDailyLogEntry(input: EntryInput): DailyLogEntry {
  const { cut, compositionId } = selectCut('breaking', { VIDEO_CUT: input.cut });
  return {
    date: input.date,
    renderedAt: input.now.toISOString(),
    mode: 'breaking',
    cut,
    compositionId,
    items: (input.breaking.trackers ?? []).map((t) => ({
      slug: t.slug,
      name: t.name,
      icon: t.icon,
      headline: t.headline,
      kpiLabel: t.kpiLabel,
      kpiValue: t.kpiValue,
      kpiPrefix: t.kpiPrefix,
      kpiSuffix: t.kpiSuffix,
      sourceTier: t.sourceTier,
      sourceLabel: t.sourceLabel,
      thumbnailUrl: Array.isArray(t.thumbnailUrls) ? (t.thumbnailUrls[0] as string) ?? null : null,
    })),
    file: input.fileSize ? input.file : null,
    fileSizeMb: mb(input.fileSize),
    narratedFile: input.narratedSize ? input.narratedFile : null,
    narratedSizeMb: mb(input.narratedSize),
    runId: input.runId,
  };
}

/**
 * Appends unless that date and format are already logged (a re-run); newest
 * first. A legacy entry has no format, so a brief and a deep dive of the same
 * day both stay. Returns null when nothing changed.
 */
export function appendDailyLogEntry(log: unknown, entry: DailyLogEntry): DailyLogEntry[] | null {
  const list = Array.isArray(log) ? (log as DailyLogEntry[]) : [];
  const format = (e: { format?: string }) => e.format ?? 'legacy';
  if (list.some((e) => e.date === entry.date && format(e) === format(entry))) return null;
  return [...list, entry].sort((a, b) => b.date.localeCompare(a.date));
}

function main(): void {
  const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
  const date = arg('--date') ?? new Date().toISOString().slice(0, 10);
  const logPath = arg('--log') ?? 'video/state/daily-log.json';
  const video = arg('--video') ?? `video/output/watchboard-${date}.mp4`;
  const narrated = arg('--narrated') ?? `video/output/watchboard-${date}-narrated-en.mp4`;
  const size = (p: string) => (existsSync(p) ? statSync(p).size : null);

  let log: unknown = [];
  try { log = JSON.parse(readFileSync(logPath, 'utf8')); } catch { /* first entry */ }
  const entry = buildDailyLogEntry({
    date,
    cut: arg('--cut'),
    breaking: JSON.parse(readFileSync(arg('--breaking') ?? 'video/src/data/breaking.json', 'utf8')),
    file: video,
    fileSize: size(video),
    narratedFile: narrated,
    narratedSize: size(narrated),
    runId: arg('--run-id'),
    now: new Date(),
  });
  const next = appendDailyLogEntry(log, entry);
  if (!next) {
    console.log(`Daily log already has entry for ${date} — skipping append`);
    return;
  }
  mkdirSync(dirname(logPath), { recursive: true });
  writeFileSync(logPath, JSON.stringify(next, null, 2) + '\n');
  console.log(`Appended ${date} (${entry.items.length} items, cut ${entry.cut}) to ${logPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
