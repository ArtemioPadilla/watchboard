# 2026-12-26 — heavy scan (hourly-scan.yml) failing

> Stub written by weekly-retro.yml (2026-W52) from the self-heal watchdog's record. Fill in the TODOs; the retro never overwrites this file.

## What happened

- Watchdog record (`wf:hourly-scan.yml`): heavy scan (hourly-scan.yml) failing: 2 failed runs in a row at "Fail when candidates went untriaged": AI triage produced no action plan for 111 candidate(s) (the quota window is spent until 2026-12-28T02:00:00.000Z: no plan was written); the scan state is not ad
- Impact on readers / data: TODO
- Root cause: TODO

## Timeline (UTC)

- First failed run analysed: 2026-12-25T18:29:35Z
- Detected by the watchdog: 2026-12-26T00:43:08.653Z
- 2026-12-26T03:19:17.969Z: repair hourly-scan.yml
- Resolved: 2026-12-28T02:49:01.576Z

## Numbers

- Duration: 2.1 d
- Time to detect: 6.2 h
- Healing: automatic action, then resolved

## Follow-up

- Test added: TODO (the test that would have caught it, e.g. in tests/ci/ for hourly-scan.yml)
- Fix PR: TODO
