/**
 * run-meta.ts — decide what a data-update run is allowed to say about itself.
 *
 * `meta.lastUpdated` feeds the "Updated Xh ago" badge and the freshness alarm;
 * a digest entry feeds the RSS feeds and the social queue. Both used to be
 * written on every run: the nightly stamped `lastUpdated = now` after any
 * Claude step, even one that changed nothing or died on quota, and the prompt
 * asked for a digest unconditionally. In the 30 days before 2026-12-07, 38% of
 * digests only touched `meta`, and 332 of 580 nightly runs reported adding
 * nothing (docs/reviews/2026-12/audits/prompts-ia.md R1/R3, datos.md).
 *
 * The rule here: a run counts only if it changed a data file other than the
 * bookkeeping ones (meta, digests, update-log). Otherwise `lastUpdated` keeps
 * its previous value and any digest the run added is dropped.
 *
 * Pure functions; the git and filesystem side is in scripts/settle-run-meta.ts.
 */

/** Files a run writes about itself; changing only these is not news. */
export const BOOKKEEPING_FILES = new Set([
  'meta.json',
  'digests.json',
  'update-log.json',
  'review-manifest.json',
]);

export interface ChangedFile {
  /** Path relative to the tracker directory, e.g. `data/events/2026-12-07.json`. */
  path: string;
  /** Content at HEAD; `null` when the file is new. */
  before: string | null;
  /** Content in the working tree; `null` when the file was deleted. */
  after: string | null;
}

function isBookkeeping(relPath: string): boolean {
  const parts = relPath.split('/');
  // Only the tracker's own data/ dir holds bookkeeping files.
  return parts.length === 2 && parts[0] === 'data' && BOOKKEEPING_FILES.has(parts[1]);
}

/**
 * Same data, different bytes? A model that rewrites a file with new
 * indentation, or re-serialises it unchanged, has not changed the data.
 */
function sameJson(a: string, b: string): boolean {
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch {
    return a === b;
  }
}

/** Paths of the files that carry a real data change, sorted. */
export function realChanges(files: ChangedFile[]): string[] {
  return files
    .filter((f) => !isBookkeeping(f.path))
    .filter((f) => {
      if (f.before === null || f.after === null) return f.before !== f.after;
      return !sameJson(f.before, f.after);
    })
    .map((f) => f.path)
    .sort();
}

export interface MetaLike {
  lastUpdated?: string;
  [key: string]: unknown;
}

export interface SettleInput<M extends MetaLike, D> {
  /** meta.json after the run (null if missing). */
  meta: M | null;
  /** meta.json at HEAD (null if new). */
  headMeta: M | null;
  /** digests.json after the run (null if missing). */
  digests: D[] | null;
  /** digests.json at HEAD (null if new). */
  headDigests: D[] | null;
  realChanges: string[];
  now: string;
}

export interface SettleResult<M, D> {
  meta: M | null;
  /** `null` = the file should not exist (it did not at HEAD). */
  digests: D[] | null;
  changed: boolean;
  /** What happened, for the job log. */
  notes: string[];
}

/**
 * The run's verdict on meta and digests.
 *
 * - real changes: `meta.lastUpdated = now`, digests as the run left them.
 * - none: `meta.lastUpdated` back to its HEAD value (the rest of meta — e.g.
 *   `breaking` going false — is kept), digests back to HEAD exactly.
 */
export function settleRunMeta<M extends MetaLike, D>(input: SettleInput<M, D>): SettleResult<M, D> {
  const changed = input.realChanges.length > 0;
  const notes: string[] = [];

  let meta = input.meta;
  if (meta) {
    if (changed) {
      meta = { ...meta, lastUpdated: input.now };
      notes.push(`meta.lastUpdated=${input.now} (${input.realChanges.length} data file(s) changed)`);
    } else {
      const previous = input.headMeta?.lastUpdated;
      if (previous !== undefined) {
        if (meta.lastUpdated !== previous) notes.push(`meta.lastUpdated restored to ${previous}: no data changed`);
        meta = { ...meta, lastUpdated: previous };
      } else {
        notes.push('meta.lastUpdated left as is: no data changed and no previous value');
      }
    }
  }

  let digests = input.digests;
  if (!changed) {
    const added = (input.digests?.length ?? 0) - (input.headDigests?.length ?? 0);
    if (JSON.stringify(input.digests) !== JSON.stringify(input.headDigests)) {
      notes.push(`digests.json restored to HEAD: no data changed (${Math.max(added, 0)} entr${added === 1 ? 'y' : 'ies'} dropped)`);
    }
    digests = input.headDigests;
  }

  return { meta, digests, changed, notes };
}
