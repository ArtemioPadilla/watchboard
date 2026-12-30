/**
 * quiet-topics.ts — a topic few people read takes breaking news once a day.
 *
 * One session per topic and scan is what the heavy scan spends, and 41 % of
 * them (294 of 721, 21–30 Dec 2026) went to topics with fewer than
 * QUIET_READS visits read in 30 days. In savings mode, once such a topic has
 * had a session, what comes in the next QUIET_HOURS is held and goes in one
 * session when they are over. Replayed over those ten days it saves 12 % of
 * the sessions, for a median wait of 13 h (48 h: 18 % and 29 h).
 *
 * What matters does not wait: an update the light scan scored at the alert
 * threshold goes at once, and takes what was held with it. Nothing is
 * dropped. The alert, the channel and the nightly do not pass through here.
 *
 * Kept in heavy-state.json (`quiet`), which only the heavy scan writes. Pure.
 */
import { mergeUpdatesByTracker, type MatrixEntry } from './triage-plan.js';

export const QUIET_READS = 5;
export const QUIET_HOURS = 24;

export interface QuietState {
  /** slug → when it last had a session. */
  last: Record<string, string>;
  /** slug → the updates that wait, as the matrix would have carried them. */
  held: Record<string, string[]>;
}

export interface QuietInput {
  matrix: MatrixEntry[];
  state: Partial<QuietState> | undefined;
  readers: ReadonlyMap<string, number>;
  /** Whether the topic is the drawer for news without one: its news has nowhere else to go. */
  exempt?: (slug: string) => boolean;
  /** Whether an update cites something the light scan scored as an alert. */
  urgent: (data: string) => boolean;
  /** Whether the topic still takes updates (active, not frozen). */
  open: (slug: string) => boolean;
  now: Date;
}

export function holdQuiet({ matrix, state, readers, urgent, open, now, exempt }: QuietInput): { run: MatrixEntry[]; heldNow: string[]; released: string[]; state: QuietState } {
  const last = { ...state?.last };
  const held = Object.fromEntries(Object.entries(state?.held ?? {}).map(([slug, items]) => [slug, [...items]]));
  // No figures at all is a failed reading, not a site without readers.
  const quiet = (slug: string): boolean => readers.size > 0 && !exempt?.(slug) && (readers.get(slug) ?? 0) < QUIET_READS;
  const due = (slug: string): boolean => !(now.getTime() - Date.parse(last[slug] ?? '') < QUIET_HOURS * 3_600_000);
  const run: MatrixEntry[] = [];
  const heldNow: string[] = [];
  const released: string[] = [];
  const release = (slug: string): MatrixEntry[] => {
    const items = held[slug] ?? [];
    delete held[slug];
    if (items.length) released.push(slug);
    return items.map((data) => ({ type: 'update', tracker: slug, data }));
  };
  for (const e of matrix) {
    if (e.type === 'update' && quiet(e.tracker) && !due(e.tracker) && !urgent(e.data)) {
      (held[e.tracker] ??= []).push(e.data);
      heldNow.push(e.tracker);
    } else {
      // The oldest first, so the topic's file is written in the order things came.
      run.push(...(e.type === 'update' ? release(e.tracker) : []), e);
    }
  }
  for (const slug of Object.keys(held)) {
    if (!open(slug)) delete held[slug];
    else if (due(slug) || !quiet(slug)) run.push(...release(slug));
  }
  for (const e of run) if (e.type === 'update') last[e.tracker] = now.toISOString();
  for (const [slug, at] of Object.entries(last)) if (!held[slug] && !(now.getTime() - Date.parse(at) < QUIET_HOURS * 3_600_000)) delete last[slug];
  return { run: mergeUpdatesByTracker(run), heldNow, released, state: { last, held } };
}
