/**
 * last-visit.ts — what a topic has that this reader has not seen (plan 2.2).
 *
 * Kept in the reader's browser only. It keeps the ids of the events that were
 * on the page, not the hour of the visit: an event of yesterday can enter
 * today, and one of today can already have been read.
 *
 * Pure: the storage and the clock come in. topic-client.ts draws it.
 */

export const SEEN_KEY = 'watchboard-seen-v1';
/** A reload or a detour to an event page is the same visit; so is a coffee. */
export const VISIT_GAP_MS = 30 * 60_000;
/** Topics remembered, the last visited first: about 1 KB each. */
export const MAX_TOPICS = 80;
/** Ids remembered per topic: the page lists 20 at a time and they rotate. */
export const MAX_IDS = 60;

interface TopicMemory {
  /** What had been seen when this visit began. */
  before: string[];
  /** Everything seen, this visit included. */
  seen: string[];
  /** When the visit before this one was last active (ms). Absent on a first visit. */
  since?: number;
  /** When this visit was last active (ms). */
  at: number;
}
export type SeenStore = Record<string, TopicMemory>;

const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** The store as saved; anything unreadable is an empty one (a first visit). */
export function parseSeen(raw: string | null): SeenStore {
  try {
    const data: unknown = JSON.parse(raw ?? '');
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    return Object.fromEntries(Object.entries(data as SeenStore).filter(([, m]) => !!m && isIds(m.before) && isIds(m.seen) && Number.isFinite(m.at)));
  } catch {
    return {};
  }
}

export interface Visit {
  /** Events on the page that were not there last time, in the page's order. */
  fresh: string[];
  /** The last time the reader was here (ms). */
  since: number;
}

/**
 * The reader is on a topic's page showing `ids`. Returns what is new to them
 * (nothing on a first visit) and the store to save.
 */
export function visitTopic(store: SeenStore, slug: string, ids: readonly string[], now: number): { visit: Visit | null; store: SeenStore } {
  const had = store[slug];
  const same = !!had && now - had.at < VISIT_GAP_MS;
  const before = !had ? [...ids] : same ? had.before : had.seen;
  const since = !had ? undefined : same ? had.since : had.at;
  const seen = [...new Set([...ids, ...(had?.seen ?? [])])].slice(0, MAX_IDS);
  const next: SeenStore = { ...store, [slug]: { before: before.slice(0, MAX_IDS), seen, at: now, ...(since ? { since } : {}) } };
  const kept = Object.entries(next).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_TOPICS);
  const known = new Set(before);
  const fresh = since ? ids.filter((id) => !known.has(id)) : [];
  return { visit: since && fresh.length ? { fresh, since } : null, store: Object.fromEntries(kept) };
}
