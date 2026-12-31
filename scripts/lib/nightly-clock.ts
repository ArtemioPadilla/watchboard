/**
 * nightly-clock.ts — when did the nightly last update a tracker?
 *
 * update-log `lastRun` moves with every heavy-scan act job, so it cannot say
 * when the nightly (update-data.yml) last ran on a tracker: iran-conflict
 * had a breaking update every few hours and no nightly from 2026-11-24 to
 * 2026-12-19 (round-2 data audit, finding 1). The nightly's "Stamp
 * update-log" now also writes `lastNightlyRun`. For a log written before
 * that field existed, the newest nightly metrics run that resolved the
 * tracker (public/_metrics/runs/<timestamp>.json, `pipeline: "nightly"`,
 * `trackersResolved`, 90 days kept) stands in, never later than `lastRun`;
 * with neither, `lastRun` as before. No migration commit is needed (a 137-file
 * backfill would conflict with every heavy-scan update-log write), and the
 * stand-in stops mattering after a tracker's first nightly.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nothingDone } from '../metrics/metrics-index';

const RUN_FILE = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.json$/;

/** slug → ISO time of the newest nightly metrics run that resolved it. */
export function nightlyRunsBySlug(runsDir: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(runsDir)) return out;
  for (const f of readdirSync(runsDir).sort()) {
    const m = f.match(RUN_FILE);
    if (!m) continue;
    let run: { pipeline?: unknown; trackersResolved?: unknown };
    try {
      run = JSON.parse(readFileSync(join(runsDir, f), 'utf8'));
    } catch {
      continue;
    }
    if (run?.pipeline !== 'nightly' || !Array.isArray(run.trackersResolved) || nothingDone(run)) continue;
    const at = `${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`;
    for (const slug of run.trackersResolved) if (typeof slug === 'string') out.set(slug, at);
  }
  return out;
}

export interface UpdateLogClock {
  lastRun?: unknown;
  lastNightlyRun?: unknown;
}

const iso = (v: unknown): string | undefined => (typeof v === 'string' && v && !Number.isNaN(Date.parse(v)) ? v : undefined);

/**
 * The time the nightly's cadence counts from: `lastNightlyRun`; else the
 * newest nightly metrics run for the tracker, capped at `lastRun`; else
 * `lastRun`. Undefined when the tracker never ran.
 */
export function lastNightlyRun(log: UpdateLogClock | null | undefined, fromMetrics?: string): string | undefined {
  const own = iso(log?.lastNightlyRun);
  if (own) return own;
  const last = iso(log?.lastRun);
  const metric = iso(fromMetrics);
  if (metric && last) return Date.parse(metric) < Date.parse(last) ? metric : last;
  return metric ?? last;
}

/** Every tracker's nightly clock: slug → ISO time (trackers that never ran are left out). */
export function nightlyClock(root: string): Record<string, string> {
  const metrics = nightlyRunsBySlug(join(root, 'public', '_metrics', 'runs'));
  const out: Record<string, string> = {};
  const dir = join(root, 'trackers');
  for (const slug of existsSync(dir) ? readdirSync(dir).sort() : []) {
    if (!existsSync(join(dir, slug, 'tracker.json'))) continue;
    let log: UpdateLogClock | null = null;
    try {
      log = JSON.parse(readFileSync(join(dir, slug, 'data', 'update-log.json'), 'utf8'));
    } catch { /* never ran */ }
    const at = lastNightlyRun(log, metrics.get(slug));
    if (at) out[slug] = at;
  }
  return out;
}
