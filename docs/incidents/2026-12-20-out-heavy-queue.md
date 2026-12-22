# 2026-12-20 — heavy-queue

> Stub written by weekly-retro.yml (2026-W51) from the self-heal watchdog's record. Filled in by hand on 2026-12-22 (plan T1); the retro never overwrites this file.

## What happened

- Watchdog record (`out:heavy-queue`): heavy-queue: 8 candidates scored ≥ 0.85 not triaged by the heavy scan (oldest queued 42.1 h ago)
- Impact on readers / data: five urgent candidates of 19 Dec (queued 18:46–20:31; serbia ×2, ukraine ×2, saudi-arabia) never reached the AI triage. Their alerts had been judged on their own by the light scan; what was lost is the tracker update. The other urgent candidates were triaged late.
- Root cause: three separate faults, one after another.
  1. From 19 Dec 21:46 every heavy scan skipped its triage and ended green: the step's `if:` compared a skipped step's null output with a bare `!= '0'`, which GitHub evaluates as `0 != 0` (#680).
  2. An entry left the queue when the heavy scan had *polled* it, not when it had *decided* it, so what those runs skipped was forgotten instead of retried (#707).
  3. On the nights of 20 and 21 Dec (20 Dec 23:16, 21 Dec 00:16 and 00:47) the week's Max quota was spent: the session was refused in under a second. Two earlier failures (19 Dec 01:16 and 15:31) had written a complete plan and were failed only for using 11 turns against a cap of 10.

## Timeline (UTC)

- First run with the fault: 2026-12-19T21:46Z (green, triage skipped); the two runs failed over the turn cap are 2026-12-19T01:16Z and T15:31Z
- Detected by the watchdog: 2026-12-20T00:51:42.334Z
- Resolved: triage running again 2026-12-19T22:10Z (#680), queue rule 2026-12-20T07:39Z (#707). The watchdog's record stays open until the five candidates leave its 72 h window (2026-12-22, evening): since #707 all 101 urgent candidates have a decision or are still waiting

## Numbers

- Duration: 23.1 h (until the end of the week; still open)
- Time to detect: 3 h 05 min from the first green run that skipped the triage
- Healing: open

## Follow-up

- Test added: `tests/ci/decider-workflows.test.ts` pins the triage's condition (#680); `scripts/ci/triage-outcome.test.ts` (plan T1) covers the plan that a failed session did leave and the spent quota
- Fix PR: #680 (condition), #707 (queue), #754 (quota reserved for the nightly), plan T1 (the triage is judged by the plan it left, gets one second try unless the quota is spent, and every candidate that expires is logged with its reason)
