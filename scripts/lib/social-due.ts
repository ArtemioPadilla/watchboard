/**
 * social-due.ts — which queue entries a given platform should post now.
 *
 * One queue (`public/_social/queue-YYYY-MM-DD.json`) feeds two posters:
 * `bluesky-post.ts` and `post-social-queue.ts` (X). Before this module both
 * decided "due" from `status` alone and both flipped it to `posted`, so
 * whichever ran first starved the other — and X was re-enabled after the
 * April 2026 suspension only under a manual-approval gate (#235) that the
 * status field cannot express once Bluesky has already posted the entry.
 *
 * The entry now carries per-platform state (`postedTo`) and remembers how it
 * was approved (`approval`), so:
 *   - each platform posts an entry at most once;
 *   - Bluesky may post anything approved or auto-approved;
 *   - X posts only what a human approved unless `allowAutoApproved` is set
 *     (X_AUTO_MODE=rules, which also applies scripts/lib/x-rules.ts).
 * Entries with `status: 'posted'` and no `postedTo` predate this module and
 * are treated as fully posted — never re-sent anywhere.
 *
 * 2026-12-15 (owner decision O5: publish by rules, never wait for a human):
 *   - `approval: 'rules'` marks an entry the deterministic judge approved for
 *     Bluesky that used to wait in `pending_review` (contested, stale_data,
 *     escalation, cross_tracker). Bluesky posts it (`allowRulesApproved`); X
 *     only with X_AUTO_MODE=rules, and then under its own stricter rules
 *     (scripts/lib/x-rules.ts), or once a human approves it in /social/
 *     (which sets `approval: 'manual'`);
 *   - `droppedOn[platform]` records why a poster refused an entry at post time
 *     (language, contradiction, daily cap); it is never due there again;
 *   - Bluesky posts are spaced: at most one per BLUESKY_MIN_GAP_MS.
 *
 * 2026-12-15: `bluesky_es` is the separate Spanish Bluesky account. It posts
 * only `lang: 'es'` entries and the English account only `lang: 'en'` ones
 * (each poster passes `languages`), so neither ever drops or posts the
 * other's entries; spacing is per account.
 */
import type { QueueEntry } from '../social-types.js';

export type SocialPlatformId = 'bluesky' | 'x' | 'bluesky_es';

export interface PlatformPost {
  /** Platform-native id (Bluesky AT URI, X tweet id). */
  id: string;
  url?: string;
  /** ISO timestamp. */
  at: string;
}

/**
 * manual — a human approved it in /social/; auto — the judge auto-approved a
 * type that always could be; rules — the judge approved a type that used to
 * need a human (Bluesky; X only with X_AUTO_MODE=rules or a `manual` approval).
 */
export type Approval = 'manual' | 'auto' | 'rules';

/** Fields added to QueueEntry by this module; all optional for older queues. */
export interface PlatformTracking {
  postedTo?: Partial<Record<SocialPlatformId, PlatformPost>>;
  approval?: Approval;
  /** Platform → why its poster refused the entry at post time. */
  droppedOn?: Partial<Record<SocialPlatformId, string>>;
}

export type TrackedEntry = QueueEntry & PlatformTracking;

export interface DueOptions {
  /** Post entries the judge auto-approved, not only ones a human approved. */
  allowAutoApproved: boolean;
  /**
   * Post entries approved by the rules (`approval: 'rules'`). Bluesky always;
   * X only with X_AUTO_MODE=rules, whose own rules then decide.
   */
  allowRulesApproved?: boolean;
  /** When set, only these `lang` codes are due (config.languages). */
  languages?: readonly string[];
  /**
   * Oldest a missed slot may be and still be posted. Unset = no limit (the
   * pre-catch-up behaviour, kept for callers that read a single file).
   */
  maxLatenessMs?: number;
}

/**
 * How late a missed entry may still go out: 26 h.
 *
 * GitHub ran 60 of the 120 posting slots in November and dropped the rest
 * without a trace. The posters used to read only queue-<today>.json and only
 * on the run that happened to fire, so an entry scheduled for 22:00 whose
 * 22:00 run never started was gone at midnight — four auto-approved entries
 * were lost that way (audit 2026-12, C-08). Every run now also reads
 * yesterday's file and posts whatever is overdue, oldest first. 26 h covers
 * every slot of yesterday until the same slot today plus a late runner; news
 * older than that is not worth posting late.
 */
export const CATCH_UP_MS = 26 * 60 * 60 * 1000;

/** UTC YYYY-MM-DD for `now` minus `days`. */
export function utcDay(now: Date, days = 0): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The queue files a poster run reads, oldest first: yesterday's and today's.
 * Wider than CATCH_UP_MS would need, so nothing due is ever in an unread file.
 */
export function queueDatesToRead(now: Date): string[] {
  return [utcDay(now, 1), utcDay(now, 0)];
}

/** How the entry was approved, whatever its current status. */
export function approvalOf(entry: TrackedEntry): Approval | null {
  if (entry.approval) return entry.approval;
  if (entry.status === 'approved') return 'manual';
  if (entry.status === 'auto_approved') return 'auto';
  return null;
}

export function isDueOn(entry: TrackedEntry, platform: SocialPlatformId, now: Date, opts: DueOptions): boolean {
  // Legacy: posted before per-platform tracking existed → posted everywhere.
  if (entry.status === 'posted' && !entry.postedTo) return false;
  if (entry.postedTo?.[platform]) return false;
  if (entry.droppedOn?.[platform]) return false;

  const approval = approvalOf(entry);
  if (!approval) return false; // pending_review, held, rejected, expired, dropped
  if (approval === 'auto' && !opts.allowAutoApproved) return false;
  if (approval === 'rules' && !opts.allowRulesApproved) return false;

  // Only approved/auto_approved/posted(by another platform) reach here.
  if (entry.status !== 'approved' && entry.status !== 'auto_approved' && entry.status !== 'posted') return false;

  if (opts.languages && !opts.languages.includes(entry.lang)) return false;

  const publishAt = new Date(entry.publishAt);
  if (Number.isNaN(publishAt.getTime())) return false;
  if (publishAt > now) return false;
  if (opts.maxLatenessMs !== undefined && now.getTime() - publishAt.getTime() > opts.maxLatenessMs) return false;
  return true;
}

/**
 * Approved for this platform and never posted there, but older than the
 * catch-up window: it will not go out any more. Posters log these as warnings
 * so a lost slot is visible instead of silent.
 */
export function isMissedOn(entry: TrackedEntry, platform: SocialPlatformId, now: Date, opts: DueOptions): boolean {
  if (opts.maxLatenessMs === undefined) return false;
  const wide = { ...opts, maxLatenessMs: undefined };
  return isDueOn(entry, platform, now, wide) && !isDueOn(entry, platform, now, opts);
}

/**
 * Record a successful post. Sets `postedTo[platform]`, remembers the approval
 * kind (so a later platform can still apply its own gate), and flips `status`
 * to `posted` for the dashboard. `tweetId` is kept for older readers: the
 * first platform to post fills it, later ones leave it alone.
 */
export function markPostedOn(entry: TrackedEntry, platform: SocialPlatformId, post: PlatformPost): void {
  const approval = approvalOf(entry);
  if (approval && !entry.approval) entry.approval = approval;
  entry.postedTo = { ...(entry.postedTo ?? {}), [platform]: post };
  entry.status = 'posted';
  entry.postedAt = post.at;
  if (!entry.tweetId) entry.tweetId = post.id;
}

/**
 * A poster refused the entry at post time. Recorded per platform; when no
 * platform has posted it, the entry is closed as `dropped` with the reason,
 * so it never sits in the queue looking due (or pending) again.
 */
export function markDroppedOn(entry: TrackedEntry, platform: SocialPlatformId, reason: string): void {
  entry.droppedOn = { ...(entry.droppedOn ?? {}), [platform]: reason };
  const postedSomewhere = Boolean(entry.postedTo && Object.keys(entry.postedTo).length > 0) || entry.status === 'posted';
  if (!postedSomewhere) {
    entry.status = 'dropped';
    entry.dropReason = reason;
  }
}

export function selectDue(queue: readonly TrackedEntry[], platform: SocialPlatformId, now: Date, opts: DueOptions): TrackedEntry[] {
  return queue.filter((e) => isDueOn(e, platform, now, opts));
}

/** One queue file as a poster run holds it. */
export interface QueueFile<E extends TrackedEntry = TrackedEntry> {
  date: string;
  entries: E[];
}

/** A due entry and the file it lives in (so the poster saves the right one). */
export interface DueItem<E extends TrackedEntry = TrackedEntry> {
  file: QueueFile<E>;
  entry: E;
}

/**
 * Everything due on `platform` across the files a run read, oldest publishAt
 * first, so a slot missed yesterday goes out before today's. An id that
 * appears in two files (reslot moved it, an old copy stayed) is taken once,
 * from the later file.
 */
export function selectDueAcross<E extends TrackedEntry>(
  files: readonly QueueFile<E>[], platform: SocialPlatformId, now: Date, opts: DueOptions,
): DueItem<E>[] {
  const byId = new Map<string, DueItem<E>>();
  const anon: DueItem<E>[] = [];
  for (const file of files) {
    for (const entry of file.entries) {
      if (!isDueOn(entry, platform, now, opts)) continue;
      if (entry.id) byId.set(entry.id, { file, entry });
      else anon.push({ file, entry });
    }
  }
  // An id posted in a later file must not be re-sent from an earlier copy.
  for (const file of files) {
    for (const entry of file.entries) {
      if (entry.id && entry.postedTo?.[platform]) byId.delete(entry.id);
    }
  }
  return [...byId.values(), ...anon].sort(
    (a, b) => new Date(a.entry.publishAt).getTime() - new Date(b.entry.publishAt).getTime(),
  );
}

/** Entries across `files` that aged out of the catch-up window un-posted. */
export function selectMissedAcross<E extends TrackedEntry>(
  files: readonly QueueFile<E>[], platform: SocialPlatformId, now: Date, opts: DueOptions,
): DueItem<E>[] {
  return files.flatMap((file) =>
    file.entries.filter((e) => isMissedOn(e, platform, now, opts)).map((entry) => ({ file, entry })),
  );
}

// ── Spacing ──

/**
 * At most one Bluesky queue post per 45 minutes. The four posting slots used
 * to send everything due at once — up to 8 posts in the same minute (audit
 * 2026-12-14, finding 7) — which reads as a bot dumping its backlog. A run
 * lasts seconds, so in practice one post per run; the rest wait for the next
 * slot, and an entry that waits past CATCH_UP_MS is reported as missed.
 */
export const BLUESKY_MIN_GAP_MS = 45 * 60 * 1000;

export interface PostedRecord {
  platform?: string;
  publishedAt?: string;
}

/**
 * When `platform` last posted a queue entry, from the queue files' `postedTo`
 * and history.json (which also covers files this run did not read). Null when
 * nothing is recorded.
 */
export function lastPostedAt(
  files: readonly QueueFile[], history: readonly PostedRecord[], platform: SocialPlatformId,
): number | null {
  let last: number | null = null;
  const see = (iso: string | undefined) => {
    const t = iso ? Date.parse(iso) : NaN;
    if (!Number.isNaN(t) && (last === null || t > last)) last = t;
  };
  for (const f of files) for (const e of f.entries) see(e.postedTo?.[platform]?.at);
  for (const h of history) if (h.platform === platform) see(h.publishedAt);
  return last;
}

/** Whether a post may go out at `now`, given the last one; 0 = yes, else ms to wait. */
export function spacingWaitMs(last: number | null, now: Date, gapMs = BLUESKY_MIN_GAP_MS): number {
  if (last === null) return 0;
  const elapsed = now.getTime() - last;
  return elapsed >= gapMs ? 0 : gapMs - elapsed;
}
