import fs from 'fs';
import path from 'path';
import { hintsFor } from './lib/story-queue.js';
import { loadQueue } from './story-queue.js';
import { lastNightlyRun, nightlyRunsBySlug } from './lib/nightly-clock.js';

const trackersDir = 'trackers';
const slugs = (process.env.ELIGIBLE_SLUGS || '').split(/\s+/).filter(Boolean);

if (slugs.length === 0) {
  console.log('No eligible slugs provided, skipping manifest generation');
  process.exit(0);
}

const today = new Date();
const todayStr = today.toISOString().slice(0, 10);
// Stories the missing-story queue folded into a tracker (scripts/lib/story-queue.ts):
// each reaches the tracker's next FOLD_HINT_RUNS nightly runs as a storyHints entry.
const storyQueue = loadQueue();
const nightlyRuns = nightlyRunsBySlug(path.join('public', '_metrics', 'runs'));

for (const slug of slugs) {
  const dataDir = path.join(trackersDir, slug, 'data');
  if (!fs.existsSync(dataDir)) {
    console.log(`Skipping ${slug}: no data directory`);
    continue;
  }

  // Determine review window
  const logPath = path.join(dataDir, 'update-log.json');
  let daysSinceLastRun = 7; // default

  if (fs.existsSync(logPath)) {
    try {
      const log = JSON.parse(fs.readFileSync(logPath, 'utf8'));
      // The last nightly, not the last heavy-scan update: the window is what
      // the nightly has not reviewed yet (lastRun moves with every breaking
      // update; scripts/lib/nightly-clock.ts).
      const anchor = lastNightlyRun(log, nightlyRuns.get(slug));
      if (anchor) {
        const lastRun = new Date(anchor);
        daysSinceLastRun = Math.floor((today.getTime() - lastRun.getTime()) / 86400000);
      }
    } catch {
      // If log is unreadable, use default
    }
  }

  // Window: min(max(daysSinceLastRun, 7), MAX_WINDOW_DAYS)
  //
  // The cap is what stops a stale tracker from ever catching up: once the
  // nightly runs, lastRun resets to today and the window shrinks back to 7, so
  // anything older than the cap is skipped permanently rather than gradually
  // recovered. After the 2026-07/08 outage some trackers were 60+ days behind
  // and would have kept a hole forever. Override it for a one-off catch-up run
  // and leave the default alone for normal nights, since a wide window inflates
  // the manifest and the agent has a fixed turn budget.
  // Parsed defensively: on scheduled runs GitHub passes workflow inputs through
  // as an empty string, and `'' ?? 30` is '' — so a naive Number() would yield
  // 0 and silently disable gap detection on every normal night.
  const rawMax = process.env.REVIEW_WINDOW_MAX_DAYS;
  const parsedMax = rawMax ? Number(rawMax) : NaN;
  const explicit = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : null;

  // An explicit value IS the window, not a ceiling on it.
  //
  // It used to be only a cap, which meant it could not do the one job it
  // exists for. The window is driven by daysSinceLastRun, and any run resets
  // lastRun to today — so a catch-up dispatched right after a normal night got
  // max(0, 7) = 7 days no matter how large a value was passed. Raising a
  // ceiling above a floor nothing reaches changes nothing.
  //
  // Found chasing a real gap: the Berlin Pride attack of 25 July 2026 was
  // missing from `germany`, and two targeted runs with review_window_days=60
  // both scanned 7 days and never looked at it.
  const MAX_WINDOW_DAYS = explicit ?? 30;
  const windowSize = explicit ?? Math.min(Math.max(daysSinceLastRun, 7), MAX_WINDOW_DAYS);

  const windowStart = new Date(today);
  windowStart.setDate(windowStart.getDate() - windowSize);
  const windowStartStr = windowStart.toISOString().slice(0, 10);

  // Scan events directory
  const eventsDir = path.join(dataDir, 'events');
  const existingEvents = new Map<string, number>();

  if (fs.existsSync(eventsDir)) {
    for (const file of fs.readdirSync(eventsDir)) {
      if (!file.endsWith('.json')) continue;
      const date = file.replace('.json', '');
      try {
        const events = JSON.parse(fs.readFileSync(path.join(eventsDir, file), 'utf8'));
        existingEvents.set(date, Array.isArray(events) ? events.length : 0);
      } catch {
        existingEvents.set(date, 0);
      }
    }
  }

  // Build day-by-day inventory for the window
  const days: Array<{ date: string; eventCount: number }> = [];
  const gapDays: string[] = [];
  let totalEvents = 0;

  for (let d = new Date(windowStart); d <= today; d.setDate(d.getDate() + 1)) {
    const dateStr = d.toISOString().slice(0, 10);
    const count = existingEvents.get(dateStr) || 0;
    days.push({ date: dateStr, eventCount: count });
    totalEvents += count;
    if (count === 0) {
      gapDays.push(dateStr);
    }
  }

  // Cap the gap list to what the agent's turn budget can actually cover.
  //
  // The prompt asks for at least two search strategies per gap day, and the
  // update agent runs with --max-turns 30. A 46-day catch-up window produced
  // 38 gap days: 76+ searches in 30 turns is arithmetically impossible, so the
  // agent covers a prefix and the rest are silently skipped — the manifest
  // looks thorough while most of it is unreachable.
  //
  // Newest first: recent gaps matter more to readers, and an old gap survives
  // to the next catch-up run whereas a recent one becomes old.
  const GAP_BUDGET = 12;
  const prioritised = [...gapDays].sort().reverse();
  const gapDaysCapped = prioritised.slice(0, GAP_BUDGET);
  const gapDaysDropped = prioritised.slice(GAP_BUDGET);

  const manifest = {
    tracker: slug,
    windowStart: windowStartStr,
    windowEnd: todayStr,
    days,
    totalEvents,
    gapDays: gapDaysCapped,
    gapDaysDropped,
    storyHints: hintsFor(storyQueue, slug),
  };

  const manifestPath = path.join(dataDir, 'review-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  // Say what was dropped. A silent cap reads as "covered everything" when it
  // did not, which is the failure this whole manifest exists to prevent.
  const dropped = gapDaysDropped.length
    ? ` (${gapDaysDropped.length} older gaps deferred: ${gapDaysDropped[gapDaysDropped.length - 1]}..${gapDaysDropped[0]})`
    : '';
  const hints = manifest.storyHints.length ? `, ${manifest.storyHints.length} story hint(s)` : '';
  console.log(`Generated manifest for ${slug}: ${days.length} days, ${gapDaysCapped.length} gaps${dropped}, ${totalEvents} total events${hints}`);
}
