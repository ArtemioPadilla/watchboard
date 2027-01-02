---
name: watchboard
description: Look up current events in Watchboard (watchboard.dev) - conflicts, politics, disasters, economy and science followed by topic, with dated events, key figures and the reliability tier of every source. Use when the user asks for the latest on a topic Watchboard follows, a casualty or economic figure with its source, or what is breaking now.
---

# Watchboard

Public JSON files, no key, read-only. Base: `https://watchboard.dev/api/v1`

| File | What it has |
|---|---|
| `/trackers.json` | Every topic: `slug`, `name`, `domain`, `status` (`active` or `archived`), `paused`, `lastUpdated` |
| `/trackers/{slug}.json` | One topic: `meta.heroHeadline`, `kpis`, `latestDigest`, `recentEvents` (30), `eventCount` |
| `/events/{slug}.json` | Its last 30 events; `all` lists the files with every event |
| `/events/{slug}/{n}.json` | Every event, 500 a file, newest first; `next` is the following file |
| `/kpis/{slug}.json` | Its figures |
| `/breaking.json` | Urgent news of the last 72 hours |
| `/search-index.json` | Title, date and topic of every event (several MB: filter it with `jq`) |

## How to answer

1. Find the slug in `/trackers.json` (match `name`, `shortName`, `tags`). Do not guess it.
2. Read the topic's file. For a figure read `/kpis/{slug}.json`; for what happened, `/events/{slug}.json`.
3. Say the date. A figure's `dataDate` is the day or month it is of: give that one. `lastUpdated` is only the day it was last checked; with `dataDate: null`, say "checked on". `paused: true` or `status: "archived"` means the topic is no longer updated.
4. Say who says it: each event has `sources` with `name`, `url` and `tier` (1 official, 2 major outlet, 3 institutional, 4 unverified).
5. An event with `status: "unverified"` is below Watchboard's sourcing bar: say so. A figure with `contested: true` has a `contestNote`: give it.
6. The summaries are written by AI from the cited sources. Say so, and link the event (`eventUrl`) or the topic: `https://watchboard.dev/{slug}/`.

```bash
curl -sf https://watchboard.dev/api/v1/trackers.json | jq -r '.trackers[] | select(.status=="active") | .slug + "  " + .name'
curl -sf https://watchboard.dev/api/v1/kpis/ukraine-war.json | jq -r '.kpis[] | .label + ": " + .value + " (" + (.dataDate // "checked " + .lastUpdated) + ")"'
curl -sf https://watchboard.dev/api/v1/search-index.json | jq '[.events[] | select(.title | test("ceasefire"; "i"))][:10]'
```

The data and text are not openly licensed: quote short excerpts with attribution and a link. Terms: https://watchboard.dev/api/
