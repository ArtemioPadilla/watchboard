/**
 * How many days in a row a daily brief has been skipped, and whether to say
 * so in the private ops chat.
 *
 * A skipped day is a green run (render.ts exits 78, the workflow turns it
 * into `skip=true`). That is right for one quiet day and wrong for a week:
 * the progress brief skipped every day from 2026-12-08 with
 * `[skip] 0 usable progress item(s)` and nothing anywhere turned red.
 *
 * The evidence is the post record each published brief leaves on main
 * (`public/_social/video-post-<date>.json`, `video-post-progress-<date>.json`):
 * no record for a day = nothing went out that day.
 *
 * CLI (daily-video.yml, only on a skipped day):
 *   npx tsx src/skip-streak.ts --kind breaking|progress --date YYYY-MM-DD [--social-dir ../public/_social]
 * prints the one-line alert when one is due, and nothing otherwise.
 */
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type BriefKind = 'breaking' | 'progress';

/**
 * Alert on this skipped day in a row, then once a week while it lasts. The
 * progress brief tells only new, verified good news, and its thirteen topics
 * brought two such stories on about one day in three (Nov-Dec 2026).
 */
export const ALERT_AFTER_DAYS: Record<BriefKind, number> = { breaking: 3, progress: 10 };
export const REMIND_EVERY_DAYS = 7;
/** How far back to look for the last published brief. */
const LOOKBACK_DAYS = 60;

const RECORD: Record<BriefKind, RegExp> = {
  breaking: /^video-post-(\d{4}-\d{2}-\d{2})\.json$/,
  progress: /^video-post-progress-(\d{4}-\d{2}-\d{2})\.json$/,
};

/** The dates a brief of `kind` was published, from the post records' file names. */
export function publishedDates(files: string[], kind: BriefKind): Set<string> {
  const out = new Set<string>();
  for (const f of files) {
    const m = f.match(RECORD[kind]);
    if (m) out.add(m[1]);
  }
  return out;
}

function shiftDay(day: string, back: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

/**
 * Consecutive skipped days ending `today` (today is skipped: this runs only
 * on a skip). `lastPublished` is the newest earlier day with a record, or
 * null when there is none in the lookback window.
 */
export function skipStreak(published: Set<string>, today: string): { days: number; lastPublished: string | null } {
  for (let back = 1; back <= LOOKBACK_DAYS; back++) {
    const day = shiftDay(today, back);
    if (published.has(day)) return { days: back, lastPublished: day };
  }
  return { days: LOOKBACK_DAYS, lastPublished: null };
}

/** The alert line for today, or null: on day 3 (progress: 10) of a streak, then every 7 days. */
export function skipAlert(kind: BriefKind, published: Set<string>, today: string): string | null {
  const { days, lastPublished } = skipStreak(published, today);
  if (days < ALERT_AFTER_DAYS[kind] || (days - ALERT_AFTER_DAYS[kind]) % REMIND_EVERY_DAYS !== 0) return null;
  const name = kind === 'progress' ? 'progress brief' : 'daily brief';
  const since = lastPublished ? `last published ${lastPublished}` : `nothing published in ${LOOKBACK_DAYS} days`;
  return `⚠️ The ${name} video has been skipped ${days} days in a row (${since}): too few new items passed selection. See the [skip] line of the render step.`;
}

function main(argv: string[]): number {
  const flag = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const kind: BriefKind = flag('--kind') === 'progress' ? 'progress' : 'breaking';
  const today = flag('--date') ?? new Date().toISOString().slice(0, 10);
  const dir = resolve(flag('--social-dir') ?? resolve(import.meta.dirname ?? '.', '../../public/_social'));
  const files = existsSync(dir) ? readdirSync(dir) : [];
  const line = skipAlert(kind, publishedDates(files, kind), today);
  if (line) console.log(line);
  return 0;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exit(main(process.argv.slice(2)));
