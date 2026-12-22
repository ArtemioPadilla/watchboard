/**
 * event-merge.ts — a second source joins the event it confirms, instead of
 * becoming a second event (2026-12-20, round-3 audit, agents #4; plan phase 3).
 *
 * The act agent is told to add a new source to the matching event of the
 * last three days, and when it does the merge works (france, 16f548cf3). When
 * it does not, the same incident is filed twice, the first copy keeps its
 * "unverified" mark, and the second one starts from zero. This is the
 * deterministic half: after the agent, every event the run added that is the
 * same incident as an event already on `main` (a near-identical title by
 * the linter's rule on the same or the next day, or a shared article with a
 * similar title within two days) is folded into the existing one: its sources are added
 * (deduped by URL), its media kept if the old event had none, and the old
 * event's "unverified" mark cleared when the rule now allows it.
 *
 * The rules are the linter's (scripts/lib/event-lint.ts: isNearDuplicateTitle,
 * titleSimilarity, normalizeUrl, isStandingPage), so what the linter would
 * call a duplicate is exactly what gets merged. Pure.
 */
import { agentReason, clearableMark, corroboratedMark, verificationStatus } from '../../src/lib/event-verification';
import { daysBetween, isNearDuplicateTitle, isStandingPage, normalizeUrl, titleSimilarity } from './event-lint';
import { cleanEventText } from './internal-text';

export type Ev = Record<string, unknown>;

export interface DatedEvent {
  /** YYYY-MM-DD partition of the event. */
  date: string;
  event: Ev;
}

/** Days apart within which two reports can be the same incident (the act agent reads three day files). */
export const MERGE_WINDOW_DAYS = 2;

function sources(ev: Ev): Array<Record<string, unknown>> {
  return Array.isArray(ev.sources) ? (ev.sources.filter((s) => s && typeof s === 'object') as Array<Record<string, unknown>>) : [];
}

function urls(ev: Ev): string[] {
  return sources(ev)
    .map((s) => normalizeUrl(s.url))
    .filter((u): u is string => !!u);
}

/** Is `fresh` the same incident as `old`? */
export function sameIncident(fresh: DatedEvent, old: DatedEvent): boolean {
  const gap = Math.abs(daysBetween(old.date, fresh.date));
  if (gap > MERGE_WINDOW_DAYS) return false;
  const a = typeof fresh.event.title === 'string' ? fresh.event.title : '';
  const b = typeof old.event.title === 'string' ? old.event.title : '';
  if (!a || !b) return false;
  // Title alone only for the same or the next day: "Israeli strike hits
  // Beirut's southern suburb" can be two strikes two days apart.
  if (gap <= 1 && isNearDuplicateTitle(a, b)) return true;
  const shared = urls(fresh.event).filter((u) => !isStandingPage(u) && urls(old.event).includes(u));
  if (shared.length === 0) return false;
  const sim = titleSimilarity(a, b);
  return !sim.conflictingQuantities && sim.shared >= 3 && sim.overlap >= 0.5;
}

/**
 * Fold `fresh` into `old` in place: sources by URL, media when `old` has
 * none, a clearable "unverified" mark removed. Returns the source URLs added.
 */
export function mergeInto(old: Ev, fresh: Ev, now: string): string[] {
  const before = { ...old };
  const have = new Set(urls(old));
  const added: string[] = [];
  const merged = [...sources(old)];
  for (const s of sources(fresh)) {
    const u = normalizeUrl(s.url);
    if (!u || have.has(u)) continue;
    have.add(u);
    merged.push(s);
    added.push(String(s.url));
  }
  if (added.length) old.sources = merged;
  const oldMedia = Array.isArray(old.media) ? old.media : [];
  if (oldMedia.length === 0 && Array.isArray(fresh.media) && fresh.media.length) old.media = fresh.media;
  if (added.length) {
    old.lastUpdated = now;
    if (old.status === 'unverified' && clearableMark(old)) {
      delete old.status;
      if (old.eventConfidence === 'unverified') old.eventConfidence = 'official_claim';
    } else if (fresh.status !== 'unverified' && !agentReason(fresh).readFailure && !agentReason(fresh).claimDoubt && corroboratedMark(old, before)) {
      // The note spoke of the sources the event had before this one.
      delete old.status;
      delete old.confidenceReason;
      if (old.eventConfidence === 'unverified') delete old.eventConfidence;
    }
  }
  return added;
}

export interface SettleAction {
  kind: 'merged' | 'marked' | 'cleaned';
  id: string;
  into?: string;
  date: string;
  detail: string;
}

export interface SettleResult {
  /** Partition date → events after the run, only for files that changed. */
  files: Map<string, Ev[]>;
  /** New event id → the id of the existing event it was merged into. */
  merged: Record<string, string>;
  actions: SettleAction[];
}

/**
 * Settle what one breaking run added to a tracker:
 *   1. merge each new event into an existing one it duplicates;
 *   2. move pipeline notes out of the text of the new events that stay
 *      (scripts/lib/internal-text.ts);
 *   3. hold them to the one "unverified" rule as breaking events.
 *
 * `partitions` holds the working-tree events of every partition in the
 * window; `isNew(date, id)` says whether the run added that event.
 */
export function settleNewEvents(
  partitions: Map<string, Ev[]>,
  isNew: (date: string, id: string) => boolean,
  now: string,
): SettleResult {
  const files = new Map<string, Ev[]>();
  const merged: Record<string, string> = {};
  const actions: SettleAction[] = [];
  const existing: DatedEvent[] = [];
  const fresh: DatedEvent[] = [];
  for (const [date, events] of [...partitions].sort(([a], [b]) => a.localeCompare(b))) {
    for (const event of events) (isNew(date, String(event.id)) ? fresh : existing).push({ date, event });
  }
  const touched = new Set<string>();
  const drop = new Set<Ev>();
  for (const f of fresh) {
    const match = existing.find((o) => sameIncident(f, o));
    if (!match) continue;
    const added = mergeInto(match.event, f.event, now);
    drop.add(f.event);
    merged[String(f.event.id)] = String(match.event.id);
    touched.add(f.date).add(match.date);
    actions.push({
      kind: 'merged',
      id: String(f.event.id),
      into: String(match.event.id),
      date: f.date,
      detail: added.length ? `added ${added.length} source(s): ${added.join(', ')}` : 'no new source (same URLs)',
    });
  }
  for (const f of fresh) {
    if (drop.has(f.event)) continue;
    const clean = cleanEventText(f.event);
    if (clean.changed) {
      touched.add(f.date);
      actions.push({ kind: 'cleaned', id: String(f.event.id), date: f.date, detail: clean.removed.join(' | ').slice(0, 200) });
    }
    const decision = verificationStatus(f.event, { breaking: true, scope: 'events' });
    if (decision.status && f.event.status !== 'unverified') {
      f.event.status = 'unverified';
      if (f.event.eventConfidence === 'verified' || f.event.eventConfidence === undefined) f.event.eventConfidence = 'unverified';
      touched.add(f.date);
      actions.push({ kind: 'marked', id: String(f.event.id), date: f.date, detail: decision.reason });
    }
  }
  for (const date of touched) files.set(date, (partitions.get(date) ?? []).filter((e) => !drop.has(e)));
  return { files, merged, actions };
}
