/**
 * The `source: 'breaking'` digest entry an hourly tracker update writes to
 * `trackers/<slug>/data/digests.json` — one per tracker per UTC day, replaced
 * by the next update of the same day. Shared by the act job of
 * hourly-scan.yml (through scripts/ci/write-breaking-digest.ts) and
 * scripts/local-hourly.ts, so both write the same shape.
 *
 * `eventIds` names the events the update wrote, so the public Telegram post
 * (scripts/lib/telegram-updates.ts) can link the event page instead of the
 * tracker home. Only ids that exist in the tracker's event files are kept:
 * the agent's own list is a claim, the files are the fact.
 *
 * The summary is cut at a word boundary, never mid-word: it used to be
 * `substring(0, 200)`. The title keeps the same text as the summary, so a
 * reader never sees a headline that stops at "…to" (20–26 Dec 2026: 266 of
 * 549 digest titles ended in an ellipsis).
 *
 * `summaryEs` (2026-12-15) is the act agent's one-sentence Spanish summary,
 * written in the same call and kept only after
 * scripts/lib/spanish-channels.ts checkSpanishSummary accepted it; the
 * Spanish Telegram channel posts it. Absent when the Spanish channel is not
 * configured (the agent is not asked) or the check refused it.
 */

export const SUMMARY_MAX = 280;
/** Kept for callers that still import the old name: the title is the summary. */
export const TITLE_MAX = SUMMARY_MAX;

export interface BreakingDigest {
  date: string;
  title: string;
  summary: string;
  summaryEs?: string;
  sectionsUpdated: string[];
  source: 'breaking';
  eventIds?: string[];
  provenance: { method: 'llm'; model: string; generatedAt: string; pipeline: string };
}

/**
 * `text` in at most `max` characters, cut after a whole sentence when one
 * fits in the second half of the budget, else after a whole word with "…".
 */
export function clipAtWord(text: string, max: number): string {
  const s = text.replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  const sentenceEnd = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
  if (sentenceEnd >= max / 2) return head.slice(0, sentenceEnd + 1);
  const room = s.slice(0, max - 1);
  const space = room.lastIndexOf(' ');
  const cut = space >= max / 2 ? room.slice(0, space) : room;
  return cut.replace(/[\s,;:–—-]+$/, '') + '…';
}

export function buildBreakingDigest(opts: {
  summary: string;
  pipeline: 'hourly-scan' | 'local-hourly';
  now: Date;
  eventIds?: string[];
  /** Already checked (checkSpanishSummary); stored as given. */
  summaryEs?: string;
}): BreakingDigest {
  const summary = (opts.summary || '').replace(/\s+/g, ' ').trim();
  const generatedAt = opts.now.toISOString();
  const ids = [...new Set((opts.eventIds ?? []).filter((id) => typeof id === 'string' && id.trim()))];
  return {
    date: generatedAt.slice(0, 10),
    title: 'Breaking: ' + clipAtWord(summary, SUMMARY_MAX),
    summary: clipAtWord(summary, SUMMARY_MAX),
    ...(opts.summaryEs ? { summaryEs: opts.summaryEs } : {}),
    sectionsUpdated: ['events', 'meta'],
    source: 'breaking',
    ...(ids.length ? { eventIds: ids } : {}),
    provenance: { method: 'llm', model: 'claude', generatedAt, pipeline: opts.pipeline },
  };
}

/**
 * Replaces the same day's breaking digest, or puts the entry first. The events
 * of the ones it replaces stay named in `dayEventIds`: the feed of urgent news
 * lost five of the six Port Sudan stories of 24 Dec 2026.
 */
export function upsertBreakingDigest<T extends { source?: string; date?: string; eventIds?: string[]; dayEventIds?: string[] }>(digests: T[], entry: T): T[] {
  const out = [...digests];
  const i = out.findIndex((d) => d?.source === 'breaking' && d?.date === entry.date);
  const before = i >= 0 ? out[i] : undefined;
  if (before) {
    const day = [...new Set([...(entry.eventIds ?? []), ...(before.eventIds ?? []), ...(before.dayEventIds ?? [])])];
    out[i] = day.length > (entry.eventIds?.length ?? 0) ? { ...entry, dayEventIds: day } : entry;
  }
  else out.unshift(entry);
  return out;
}

/**
 * The ids to record: the agent's ids that exist in the event files, events
 * new to this run first; with no usable agent list, the run's new events
 * whose sources cite one of `sourceUrls`, then the other new events.
 */
export function pickEventIds(opts: {
  claimed: unknown;
  existing: ReadonlySet<string>;
  added: ReadonlyArray<{ id: string; urls: string[] }>;
  sourceUrls?: string[];
}): string[] {
  const addedIds = new Set(opts.added.map((e) => e.id));
  const claimed = Array.isArray(opts.claimed)
    ? [...new Set(opts.claimed.filter((x): x is string => typeof x === 'string' && opts.existing.has(x)))]
    : [];
  if (claimed.length) return [...claimed.filter((id) => addedIds.has(id)), ...claimed.filter((id) => !addedIds.has(id))];
  const norm = (u: string) => u.trim().replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
  const wanted = new Set((opts.sourceUrls ?? []).filter((u) => typeof u === 'string' && u).map(norm));
  const citing = opts.added.filter((e) => e.urls.some((u) => wanted.has(norm(u)))).map((e) => e.id);
  return [...new Set([...citing, ...opts.added.map((e) => e.id)])];
}
