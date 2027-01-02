# 2026-12-21 — heavy scan (hourly-scan.yml) failing

> Stub written by weekly-retro.yml (2026-W52) from the self-heal watchdog's record. Fill in the TODOs; the retro never overwrites this file.

## What happened

- Watchdog record (`wf:hourly-scan.yml`): heavy scan (hourly-scan.yml) failing: 2 failed runs in a row at "AI triage": Claude result reported subtype success with is_error:true (run did not complete successfully)
- Impact on readers / data: TODO
- Root cause: TODO

## Timeline (UTC)

- First failed run analysed: 2026-12-20T10:26:15Z
- Detected by the watchdog: 2026-12-21T00:19:29.052Z
- 2026-12-21T00:50:21.352Z: repair hourly-scan.yml
- Resolved: 2026-12-21T03:49:32.247Z

## Numbers

- Duration: 3.5 h
- Time to detect: 13.9 h
- Healing: automatic action, then resolved

## Follow-up

- Test added: TODO (the test that would have caught it, e.g. in tests/ci/ for hourly-scan.yml)
- Fix PR: TODO
