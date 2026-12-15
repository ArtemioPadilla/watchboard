/**
 * select-cut.ts — which composition publishes, and why that is a variable.
 *
 * `WatchboardDaily-Hook` has rendered alongside the daily brief since #228 so
 * both could be compared before anything changed what goes out unattended
 * every night. Measured on the same data (#243): both carry 15.0s of news; the
 * daily spends 8.0s on a logo intro and an outro, the hook 3.0s on an on-screen
 * CTA, and the hook has a real headline on screen at ~1s against ~4s.
 *
 * Which of those is the better product is a judgement about audience, not about
 * the video, so it lives in a repository variable rather than in the renderer:
 * `VIDEO_CUT=hook` switches, anything else keeps today's behaviour. Same shape
 * as X_POSTING_ENABLED — the owner decides, the code does not.
 *
 * Since decision V1 (2026-12-09) the daily workflow does not pass the variable
 * straight through: `resolveCut` below turns it into a concrete cut (pinned,
 * or alternating by ISO week) and selectCut receives that.
 */

export type VideoCut = 'daily' | 'hook';

export interface CutSelection {
  cut: VideoCut;
  compositionId: 'WatchboardDaily' | 'WatchboardDaily-Hook';
}

/**
 * `mode` is the renderer's own mode string; only the breaking brief has a hook
 * variant. The progress brief is the same component with a day theme, so a
 * stray VIDEO_CUT must not silently change it.
 */
export function selectCut(mode: string | undefined, env: Record<string, string | undefined>): CutSelection {
  const asked = env.VIDEO_CUT?.trim().toLowerCase();
  const useHook = mode !== 'positive' && asked === 'hook';
  return useHook
    ? { cut: 'hook', compositionId: 'WatchboardDaily-Hook' }
    : { cut: 'daily', compositionId: 'WatchboardDaily' };
}

/**
 * Owner decision V1 (2026-12-09, #243): alternate the two cuts a week each,
 * so they can be compared on the same channels before one is kept.
 *
 * The week is the ISO 8601 week of the run's UTC date (weeks start on
 * Monday, week 1 holds the year's first Thursday), so a week is always seven
 * consecutive days, including across New Year:
 *
 *   odd ISO week  → `daily` (WatchboardDaily, the 23 s brief)
 *   even ISO week → `hook`  (WatchboardDaily-Hook, the 18 s hook cut)
 *
 * A year with 53 weeks puts two odd weeks back to back (53, then 1); the
 * comparison loses one week of alternation every five or six years, which is
 * simpler to explain than any counter.
 */
export function isoWeek(date: Date): { year: number; week: number } {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7; // Monday = 1 … Sunday = 7
  d.setUTCDate(d.getUTCDate() + 4 - day); // the Thursday of this week decides the year
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return { year: d.getUTCFullYear(), week };
}

export function alternatingCut(date: Date): VideoCut {
  return isoWeek(date).week % 2 === 0 ? 'hook' : 'daily';
}

export interface ResolvedCut {
  cut: VideoCut;
  /** Why: the variable pinned it, or the week's parity. For the log and the step summary. */
  reason: string;
}

/**
 * The cut the breaking brief publishes on `date`. `VIDEO_CUT` still pins one
 * (`hook`, or `daily` / `brief`) so the owner can stop the alternation with a
 * variable; unset — or `alternate`, or anything else — alternates by ISO week.
 * The workflow resolves this once and hands the concrete cut to render.ts
 * (selectCut) and to the narration script (leadInForCut), so the picture and
 * the voice can never disagree about which cut was rendered.
 */
export function resolveCut(videoCutVar: string | undefined, date: Date): ResolvedCut {
  const asked = videoCutVar?.trim().toLowerCase() ?? '';
  if (asked === 'hook') return { cut: 'hook', reason: 'pinned by VIDEO_CUT=hook' };
  if (asked === 'daily' || asked === 'brief') return { cut: 'daily', reason: `pinned by VIDEO_CUT=${asked}` };
  const { year, week } = isoWeek(date);
  const cut = alternatingCut(date);
  return { cut, reason: `alternating by ISO week: ${year}-W${String(week).padStart(2, '0')} is ${week % 2 === 0 ? 'even' : 'odd'}` };
}
