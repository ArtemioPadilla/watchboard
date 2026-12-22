# 2026-12-20 — Telegram updates (telegram-notify.yml) failing

> Stub written by weekly-retro.yml (2026-W51) from the self-heal watchdog's record. Filled in by hand on 2026-12-22 (plan T1); the retro never overwrites this file.

## What happened

- Watchdog record (`wf:telegram-notify.yml`): Telegram updates (telegram-notify.yml) failing: 1 failed run in a row at "Fail job if a post failed": [telegram-es] done: 3/3 posted
- Impact on readers / data: at most one update missing on the English channel (spacex-history, a Starship postponement); the other two of that run and the three Spanish ones went out.
- Root cause: the connection to Telegram dropped during one send (`TypeError: fetch failed`), so the script could not know whether the message had arrived. By design such a send is recorded as posted, never repeated (a duplicate on the public channel is worse than a gap), and the job turns red so that somebody knows.

## Timeline (UTC)

- First failed run analysed: 2026-12-20T21:42:32Z
- Detected by the watchdog: 2026-12-20T21:49:23.940Z
- Resolved: 2026-12-20T22:11:38.650Z

## Numbers

- Duration: 22 min
- Time to detect: 7 min
- Healing: resolved with no automatic action

## Follow-up

- Test added: none needed; the unknown outcome is already covered by the Telegram send tests
- Fix PR: none. The network failed and the pipeline did what it is meant to do; look here again only if unknown outcomes become frequent
