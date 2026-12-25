/**
 * Build-time JSON loaders for the static pages that read repository files
 * directly (/videos/ reads video/state/*.json, /vote/ reads
 * public/_tracker-votes/tally.json).
 *
 * Paths are resolved against the project root (process.cwd() during
 * `astro build`, the same convention as sources.astro and the og/ endpoints),
 * never against `import.meta.url`. In the static build a page's frontmatter
 * runs from a compiled chunk under dist/, so a path computed relative to the
 * module pointed into dist/ and every read failed. The pages swallowed the
 * error and shipped "No archive entries yet" while daily-log.json held 165
 * entries (review 2026-12, V-02).
 *
 * A missing file is a legitimate empty state. A file that exists but does not
 * parse throws, so the build fails instead of publishing an empty page.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const VIDEO_DAILY_LOG_PATH = 'video/state/daily-log.json';
export const VIDEO_TRACKER_HISTORY_PATH = 'video/state/tracker-history.json';
export const VOTE_TALLY_PATH = 'public/_tracker-votes/tally.json';

/** Read a JSON file relative to the project root; undefined when absent. */
export function readRepoJson<T = unknown>(relPath: string, root: string = process.cwd()): T | undefined {
  const abs = resolve(root, relPath);
  if (!existsSync(abs)) return undefined;
  const text = readFileSync(abs, 'utf8');
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    throw new Error(`${relPath} exists but is not valid JSON: ${(err as Error).message}`);
  }
}

// ── /videos/ ────────────────────────────────────────────────────────────────

export type VideoItem = {
  slug: string;
  name: string;
  icon?: string;
  headline?: string;
  kpiLabel?: string;
  kpiValue?: number | string;
  kpiPrefix?: string;
  kpiSuffix?: string;
  sourceTier?: number;
  sourceLabel?: string;
  thumbnailUrl?: string | null;
};

export type VideoLogEntry = {
  date: string;
  renderedAt?: string;
  mode?: string;
  /** `brief` | `deepdive` since 2026-12-16; `progress`, the good-news edition, since it joined them. */
  format?: string;
  note?: string;
  items: VideoItem[];
  file?: string | null;
  fileSizeMb?: number | null;
  narratedFile?: string | null;
  narratedSizeMb?: number | null;
  runId?: string;
};

type TrackerHistory = { version?: number; entries?: Record<string, string[]> };

function isLogEntry(e: unknown): e is VideoLogEntry {
  return !!e && typeof e === 'object'
    && typeof (e as VideoLogEntry).date === 'string'
    && Array.isArray((e as VideoLogEntry).items);
}

/**
 * Archive entries for /videos/, newest first: every daily-log.json entry plus
 * slug-only entries from tracker-history.json for dates the log does not cover.
 */
export function loadVideoArchive(root: string = process.cwd()): VideoLogEntry[] {
  const rawLog = readRepoJson<unknown>(VIDEO_DAILY_LOG_PATH, root);
  if (rawLog !== undefined && !Array.isArray(rawLog)) {
    throw new Error(`${VIDEO_DAILY_LOG_PATH} must be a JSON array`);
  }
  const log = (rawLog ?? []).filter(isLogEntry);

  const history = readRepoJson<TrackerHistory>(VIDEO_TRACKER_HISTORY_PATH, root) ?? {};
  const historyByDate = new Map<string, string[]>();
  for (const [slug, dates] of Object.entries(history.entries ?? {})) {
    if (!Array.isArray(dates)) continue;
    for (const d of dates) {
      if (!historyByDate.has(d)) historyByDate.set(d, []);
      historyByDate.get(d)!.push(slug);
    }
  }

  const loggedDates = new Set(log.map((e) => e.date));
  const legacy: VideoLogEntry[] = Array.from(historyByDate.entries())
    .filter(([d]) => !loggedDates.has(d))
    .map(([d, slugs]) => ({
      date: d,
      items: slugs.map((s) => ({ slug: s, name: s.replace(/-/g, ' ') })),
      note: 'Slug-only legacy entry — predates daily-log.json',
    }));

  return [...log, ...legacy].sort((a, b) => b.date.localeCompare(a.date));
}

// ── /vote/ ──────────────────────────────────────────────────────────────────

export type VoteTally = {
  lastUpdated: string;
  totalVotes: number;
  /** `issues`: the candidate's vote issues, oldest first (absent in tallies before VT-01). */
  candidates: Array<{ slug: string; votes: number; voters: string[]; issues?: number[] }>;
};

export function loadVoteTally(root: string = process.cwd()): VoteTally {
  const raw = readRepoJson<Partial<VoteTally>>(VOTE_TALLY_PATH, root);
  return {
    lastUpdated: typeof raw?.lastUpdated === 'string' ? raw.lastUpdated : '',
    totalVotes: typeof raw?.totalVotes === 'number' ? raw.totalVotes : 0,
    candidates: Array.isArray(raw?.candidates) ? raw.candidates : [],
  };
}
