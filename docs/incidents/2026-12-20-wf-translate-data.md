# 2026-12-20 — translations (translate-data.yml) failing

> Stub written by weekly-retro.yml (2026-W51) from the self-heal watchdog's record. Filled in by hand on 2026-12-22 (plan T1); the retro never overwrites this file.

## What happened

- Watchdog record (`wf:translate-data.yml`): translations (translate-data.yml) failing: 2 failed runs in a row at "Translate strings (session 1)": Claude result reported subtype success with is_error:true (run did not complete successfully)
- Impact on readers / data: no new translations on the night of 20 Dec, and two trackers whose files the second run had completed from the translation memory were not published until 21 Dec 21:54.
- Root cause: two faults on the same slot.
  1. The week's Max quota was spent (window reset 21 Dec 02:00 UTC), so both runs' sessions were refused at once.
  2. Two runs worked the same slot. The Worker had dispatched it at 21:45, but GitHub held that run for 35 minutes (its first job was created at 22:19:58). When the guard of GitHub's own schedule run looked at 22:10 it found no dispatched run with its marker and let the second one through; whether the listing lacked the run or only its title cannot be told from the logs. The dispatched run then found the other one's commit on `main`, conflicted in `translation-hashes.json`, and its push loop retried three times on top of an unfinished rebase.

## Timeline (UTC)

- First failed run analysed: 2026-12-20T22:11:12Z
- Detected by the watchdog: 2026-12-20T22:11:38.650Z
- Resolved: 2026-12-21T21:54Z, the next run

## Numbers

- Duration: 108 min (until the end of the week; still open)
- Time to detect: 0 min
- Healing: open

## Follow-up

- Test added: `tests/ci/resolve-rebase-conflicts.test.ts`, "merges two translation runs of the same tracker"
- Fix PR: plan T1. The translations push with `push-state.sh --resolve`, which merges both runs' records by locale and file; a session refused for quota no longer counts as a failure worth a re-run
