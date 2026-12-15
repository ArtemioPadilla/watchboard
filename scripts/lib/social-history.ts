/**
 * social-history.ts — what the queue proposed for X, summarised from the
 * queue files themselves (owner decision D2, 2026-12-09).
 *
 * X posting is off, but the nightly still writes and judges a queue every
 * day, so `public/_social/queue-YYYY-MM-DD.json` is the record of what would
 * have gone to X: each entry keeps its type, tracker, language, the rules
 * judge's verdict and comment, and its status. Nothing prunes those files.
 * This module counts them so the question "how good were the proposals, and
 * what would have passed?" has an answer before anyone turns X back on.
 *
 * Pure; the CLI is scripts/social-proposal-history.ts.
 */
import type { QueueEntry } from '../social-types.js';
import type { TrackedEntry } from './social-due.js';

export interface QueueFileData {
  /** YYYY-MM-DD from the file name. */
  date: string;
  entries: readonly QueueEntry[];
}

export interface HistoryBucket {
  /** YYYY-MM, or 'all'. */
  period: string;
  files: number;
  entries: number;
  byStatus: Record<string, number>;
  /** The deterministic judge's verdict (PUBLISH / REVIEW / KILL); `none` for entries without one. */
  byVerdict: Record<string, number>;
  byType: Record<string, number>;
  byLang: Record<string, number>;
  /**
   * Entries X actually posted: `postedTo.x`, or for entries older than
   * per-platform tracking a `tweetId` that is not a Bluesky AT URI (the
   * Bluesky poster wrote its post URI into `tweetId` too).
   */
  postedToX: number;
  /** Entries Bluesky posted (`postedTo.bluesky`, or a legacy `at://` tweetId). */
  postedToBluesky: number;
  /** Entries a human approved (status `approved`, or `approval: 'manual'`). */
  humanApproved: number;
  /**
   * Entries the X poster would have sent had auto-approval been allowed:
   * judged PUBLISH and auto- or human-approved, never rejected or expired.
   */
  xEligibleIfAuto: number;
}

/** Queue files only: `queue-YYYY-MM-DD.json`, not the video-post or budget files beside them. */
export const QUEUE_FILE_RE = /^queue-(\d{4}-\d{2}-\d{2})\.json$/;

function bump(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function emptyBucket(period: string): HistoryBucket {
  return {
    period, files: 0, entries: 0, byStatus: {}, byVerdict: {}, byType: {}, byLang: {},
    postedToX: 0, postedToBluesky: 0, humanApproved: 0, xEligibleIfAuto: 0,
  };
}

function add(b: HistoryBucket, e: TrackedEntry): void {
  b.entries += 1;
  bump(b.byStatus, e.status ?? 'unknown');
  bump(b.byVerdict, e.judge?.verdict ?? 'none');
  bump(b.byType, e.type ?? 'unknown');
  bump(b.byLang, e.lang ?? 'unknown');
  const legacyId = !e.postedTo && typeof e.tweetId === 'string' ? e.tweetId : '';
  if (e.postedTo?.x || (legacyId && !legacyId.startsWith('at://'))) b.postedToX += 1;
  if (e.postedTo?.bluesky || legacyId.startsWith('at://')) b.postedToBluesky += 1;
  const manual = e.approval === 'manual' || e.status === 'approved';
  if (manual) b.humanApproved += 1;
  const approved = manual || e.approval === 'auto' || e.status === 'auto_approved' || (e.status === 'posted' && !!e.postedTo);
  if (approved && e.judge?.verdict === 'PUBLISH' && e.status !== 'rejected' && e.status !== 'expired') b.xEligibleIfAuto += 1;
}

/**
 * One bucket per calendar month (oldest first) plus a final `all` bucket.
 * `from` / `to` (inclusive YYYY-MM-DD) narrow the files read.
 */
export function summarizeProposalHistory(
  files: readonly QueueFileData[], opts: { from?: string; to?: string } = {},
): HistoryBucket[] {
  const months = new Map<string, HistoryBucket>();
  const all = emptyBucket('all');
  const picked = files
    .filter((f) => (!opts.from || f.date >= opts.from) && (!opts.to || f.date <= opts.to))
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const f of picked) {
    const month = f.date.slice(0, 7);
    const b = months.get(month) ?? emptyBucket(month);
    months.set(month, b);
    b.files += 1;
    all.files += 1;
    for (const e of f.entries as readonly TrackedEntry[]) {
      add(b, e);
      add(all, e);
    }
  }
  return [...months.values(), all];
}

const fmt = (m: Record<string, number>): string =>
  Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || '—';

/** Markdown table, one row per bucket. */
export function renderHistoryTable(buckets: readonly HistoryBucket[]): string {
  const rows = [
    '| period | files | entries | status | judge verdict | type | lang | human-approved | X-eligible if auto | posted to X | posted to Bluesky |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...buckets.map((b) => `| ${b.period} | ${b.files} | ${b.entries} | ${fmt(b.byStatus)} | ${fmt(b.byVerdict)} | ${fmt(b.byType)} | ${fmt(b.byLang)} | ${b.humanApproved} | ${b.xEligibleIfAuto} | ${b.postedToX} | ${b.postedToBluesky} |`),
  ];
  return rows.join('\n');
}
