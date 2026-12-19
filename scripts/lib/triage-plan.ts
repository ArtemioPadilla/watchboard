/**
 * Turns the hourly triage agent's action plan into the act job's matrix.
 *
 * The plan is written by a model that reads untrusted feed content, so every
 * tracker slug in it is untrusted too. A slug ends up in filesystem paths,
 * in `git add`, and (before S-01) inside shell scripts via `${{ }}`
 * interpolation — `a";id;"` would have run `id` on the runner. A slug that
 * does not match TRACKER_SLUG_RE is dropped here, before it reaches the matrix.
 */

/** Lowercase kebab-case, 1-60 characters, starting with a letter or digit. */
export const TRACKER_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;

export function isValidTrackerSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && TRACKER_SLUG_RE.test(slug);
}

export interface MatrixEntry {
  type: 'update' | 'new_tracker';
  tracker: string;
  data: string;
}

export interface DroppedEntry {
  type: 'update' | 'new_tracker';
  slug: string;
  reason: 'invalid-slug' | 'unknown-tracker' | 'inactive-tracker' | 'frozen-tracker' | 'tracker-exists' | 'duplicate';
}

export interface ParsedPlan {
  entries: MatrixEntry[];
  dropped: DroppedEntry[];
}

interface RawPlan {
  updates?: unknown;
  newTrackers?: unknown;
}

const asArray = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [];

/** Printable form of an untrusted slug for logs: JSON-quoted and capped. */
const show = (v: unknown): string => JSON.stringify(v ?? null).slice(0, 80);

/**
 * @param trackerExists whether `trackers/<slug>/tracker.json` exists. Only
 *   called with slugs that already passed TRACKER_SLUG_RE, so it never sees
 *   `..` or `/`.
 * @param trackerStatus the `status` in that tracker.json (undefined when it
 *   cannot be read). Updates go only to `active` trackers: the triage model
 *   can name any slug it sees in hourly-context.json, and an archived or
 *   draft tracker must take no further data updates (E7-01). Omitted, every
 *   existing tracker counts as active.
 * @param trackerFrozen whether that tracker.json carries a `frozen` marker
 *   (scripts/lib/freezer.ts). A frozen tracker is still `active` for the site
 *   but takes no automatic update until the light scan thaws it. Omitted,
 *   nothing counts as frozen.
 */
export function parseTriagePlan(
  plan: RawPlan,
  trackerExists: (slug: string) => boolean,
  trackerStatus?: (slug: string) => string | undefined,
  trackerFrozen?: (slug: string) => boolean,
): ParsedPlan {
  const entries: MatrixEntry[] = [];
  const dropped: DroppedEntry[] = [];

  for (const u of asArray(plan.updates)) {
    const slug = u.tracker;
    if (!isValidTrackerSlug(slug)) {
      dropped.push({ type: 'update', slug: show(slug), reason: 'invalid-slug' });
    } else if (!trackerExists(slug)) {
      // The triage agent can typo slugs ('sahel' for 'sahel-insurgency'),
      // which used to break the act job at `cp tracker.json`.
      dropped.push({ type: 'update', slug, reason: 'unknown-tracker' });
    } else if (trackerStatus && trackerStatus(slug) !== 'active') {
      dropped.push({ type: 'update', slug: `${slug} (${trackerStatus(slug) ?? 'unreadable'})`, reason: 'inactive-tracker' });
    } else if (trackerFrozen && trackerFrozen(slug)) {
      dropped.push({ type: 'update', slug: `${slug} (frozen)`, reason: 'frozen-tracker' });
    } else {
      entries.push({ type: 'update', tracker: slug, data: JSON.stringify(u) });
    }
  }

  const created = new Set<string>();
  for (const nt of asArray(plan.newTrackers)) {
    const slug = nt.suggestedSlug;
    if (!isValidTrackerSlug(slug)) {
      dropped.push({ type: 'new_tracker', slug: show(slug), reason: 'invalid-slug' });
    } else if (trackerExists(slug)) {
      // Creating it would overwrite a live tracker's config and data.
      dropped.push({ type: 'new_tracker', slug, reason: 'tracker-exists' });
    } else if (created.has(slug)) {
      // Two matrix jobs writing the same new directory race each other.
      dropped.push({ type: 'new_tracker', slug, reason: 'duplicate' });
    } else {
      created.add(slug);
      entries.push({ type: 'new_tracker', tracker: slug, data: JSON.stringify(nt) });
    }
  }

  return { entries, dropped };
}

/**
 * The act matrix the heavy scan runs: updates only.
 *
 * A kept `new_tracker` decision no longer creates a tracker here (no 80-turn
 * agent, no draft, no seed dispatched before anyone approved it). It stays in
 * the plan, so record-heavy-triage.ts still logs it as `new_tracker` in
 * public/_hourly/heavy-triage.json, and the story queue (scripts/story-queue.ts,
 * docs/proposals/trackers-scout-raiz.md) takes it from there: fold, draft
 * within the weekly budget, or expire.
 */
export function actMatrix(entries: MatrixEntry[]): { matrix: MatrixEntry[]; queued: MatrixEntry[] } {
  return {
    matrix: mergeUpdatesByTracker(entries.filter((e) => e.type !== 'new_tracker')),
    queued: entries.filter((e) => e.type === 'new_tracker'),
  };
}

/**
 * One act job per tracker. The triage model sometimes lists a tracker twice
 * in `updates` (run 50523467345: two yemen-conflict jobs, two digests, two
 * possible Telegram posts, and a push race settled by rebase; round-2
 * pipelines audit, N4). The entries of one tracker become one, in the order
 * the tracker first appears: the first entry's fields, and the `events` of
 * all of them, an item repeated with the same summary and sources kept once.
 */
export function mergeUpdatesByTracker(entries: MatrixEntry[]): MatrixEntry[] {
  const out: MatrixEntry[] = [];
  const byTracker = new Map<string, { entry: MatrixEntry; data: Record<string, unknown>; seen: Set<string> }>();
  const keyOf = (ev: unknown) => {
    const e = (ev ?? {}) as { summary?: unknown; sources?: unknown };
    return JSON.stringify([e.summary ?? null, Array.isArray(e.sources) ? e.sources : null]);
  };
  for (const e of entries) {
    if (e.type !== 'update') {
      out.push(e);
      continue;
    }
    let data: Record<string, unknown>;
    try {
      const parsed = JSON.parse(e.data);
      data = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      data = {};
    }
    const events = Array.isArray(data.events) ? data.events : [];
    const prev = byTracker.get(e.tracker);
    if (!prev) {
      const seen = new Set(events.map(keyOf));
      const first = { entry: { ...e }, data: { ...data, events: events.filter((ev, i) => events.findIndex((x) => keyOf(x) === keyOf(ev)) === i) }, seen };
      byTracker.set(e.tracker, first);
      out.push(first.entry);
      continue;
    }
    const merged = prev.data.events as unknown[];
    for (const ev of events) {
      const k = keyOf(ev);
      if (prev.seen.has(k)) continue;
      prev.seen.add(k);
      merged.push(ev);
    }
  }
  for (const { entry, data } of byTracker.values()) entry.data = JSON.stringify(data);
  return out;
}
