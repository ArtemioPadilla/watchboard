# Runbook — opening a tracker when something big breaks

Owner decision D3 (#476, review item D-03): have templates ready so a tracker
for a war, a natural disaster, an election or a political crisis can be open
within hours of the story breaking, and keep the time to its first update as
short as the pipeline allows.

## The templates

`src/data/tracker-templates/<kind>.json`, one per kind. They live outside
`trackers/` on purpose: the registry glob, the nightly loop and about 75
scripts walk `trackers/*`, and a directory there that is not a tracker would
be read as one.

| kind | domain | sections | globe layout | cadence (`ai.updatePolicy.escalation`, days) |
|---|---|---|---|---|
| `war` | conflict | all 9 | default | 1 ×7, then 3, 7, 14, 30 |
| `disaster` | disaster | no military | disaster | 1 ×5, then 3, 7, 14, 30 |
| `election` | governance | hero, kpis, timeline, map, claims, political | default | 1 ×7, then 3, 7, 30 |
| `political-crisis` | governance | no military, no casualties | default | 1 ×5, then 3, 7, 14, 30 |

Each file holds a complete `tracker.json` (it passes `TrackerConfigSchema`;
`scripts/lib/tracker-templates.test.ts` checks every one) with sections, nav,
map categories, military tabs, event types, `ai.enabledSections`, backfill
targets and the update policy decided in advance. What only the story can
supply is a placeholder, listed in the file's `fill`: name, short name,
description, region, country, map bounds and centre, camera presets, the
political actors, the topic line of `ai.systemPrompt`, `ai.searchContext`
and `ai.coordValidation`. A tracker built from a template carries
`"template": {"kind", "version"}`, and `scripts/ci/draft-tracker.ts mark`,
`approve` and `scripts/ci/tracker-template.ts check` refuse it while any of
those still holds the template value or a `FILL:` marker.

The file's `kpis` is a skeleton: ids, labels, colours and where a sourced
value comes from. The scaffold writes only the calendar KPI (`dayCounter`,
pure arithmetic from `startDate`); every other KPI is added by the agent with
a value it read in a source, or left out. `searchContextHints` are query
shapes for `ai.searchContext` and the seed.

The cadence is the shortest the pipeline supports: escalation entries are
whole days and the nightly is daily, so 1 is the floor; between nightlies the
hourly act job writes every breaking item routed to an active tracker. The
policy backs off only after consecutive quiet nightlies (no section changed),
and Prune (`tracker-lifecycle.yml`) proposes archiving after 45 days without
an event.

To change a template, edit the JSON and bump `version`; trackers already
created keep the version they were built from.

## Path A — the owner opens it (fastest)

```bash
gh workflow run init-tracker.yml \
  -f slug=oaxaca-earthquake-2026 -f template=disaster \
  -f topic="M7.4 earthquake in Oaxaca, Mexico, 9 Dec 2026" \
  -f start_date=2026-12-09 -f region="Oaxaca, Mexico" -f country=MX
```

`template` is `none` (the default: the agent designs `tracker.json` from
scratch, as before), `war`, `disaster`, `election` or `political-crisis`.
With a template the "Scaffold from shock template" step writes `tracker.json`
(status `active`) and the empty data files, and the agent gets a brief that
lists only the fields to fill and the KPI skeleton; it skips studying other
trackers. The tracker is active at once, so after the commit the init job
seeds it and the seed dispatches `deploy.yml`.

## Path B — the hourly scan proposes it

The heavy scan's triage marks a story `new_tracker` (confidence ≥ 0.8). The
act job's "Scaffold new tracker from template" step
(`draft-tracker.ts scaffold`) picks the kind from the triage entry — an
explicit `template` field if the model gave one, else hazard words → disaster,
election words → election, coup/impeachment/protest words → political-crisis,
domain `conflict` or war words → war, any other `governance` → political
crisis — and writes the draft from it. A story no template fits (science, a
one-off incident) is built from scratch exactly as before. The draft is
committed with `status: "draft"` and an approval issue is opened.

**Approve with one line:**

```bash
gh workflow run approve-tracker.yml -f slug=<slug>
```

`approve-tracker.yml` runs `draft-tracker.ts approve` (draft → active,
schema-checked, refused while a placeholder is left), removes `lastRun` from
the tracker's `update-log.json`, pushes, dispatches `deploy.yml`, dispatches
`update-data.yml -f tracker_slug=<slug>` for the first full update (KPI pass,
research minimum) and closes the approval issue. `-f first_update=false`
skips the update dispatch. Reject by deleting `trackers/<slug>/` on `main`.

Why `lastRun` is removed: the act job that created the draft stamps it, and
the nightly skips a tracker whose `lastRun` is younger than its interval less
12 hours. Without the reset an approval in the afternoon waited for the
second nightly.

## Timeline with the real cadences

Measured with `gh run list` for 1–9 Dec 2026, unless marked otherwise.

| step | what decides it | real cadence / duration |
|---|---|---|
| Story → light scan sees it | `light-scan.yml` schedule `7,22,37,52 * * * *`; the Worker dispatcher is not live (`GITHUB_DISPATCH_TOKEN` not created) | GitHub ran it **12 times in 4 days**, 6–15 h apart, not every 15 min |
| Light scan → heavy scan | light-scan dispatch (≥ 90 min since the last heavy poll for a ≥ 0.85 candidate, else 300 min; ≤ 6 per 24 h) or the `23 */6 * * *` fallback | 16 heavy runs in 8 days, 6–24 h apart |
| Heavy scan → draft committed + issue | new_tracker act job (80 turns, 15 min timeout) | ~5 min |
| Draft → approved | the owner | — |
| Approval → on the site | `approve-tracker.yml` (npm ci + push, not yet measured) then `deploy.yml` | deploy 5–12 min |
| Approval → first full update | `update-data.yml` dispatched for the slug: one matrix job + finalize (build gate) + metrics, then deploy through `workflow_run` | nightly runs took 13–35 min; then deploy 5–12 min |
| Then, every breaking item | light scan indexes the active tracker on its next run; heavy scan act job writes the item | same as the first two rows |
| Then, daily | nightly cron 14:00 UTC | GitHub started it between 12:20 and 04:32 next day |

So, today, path B's latency is dominated by GitHub's schedule throttling of
the light and heavy scans (hours), not by building the tracker. Path A takes
the time of one init run (15–45 min in the runs on record, seed included,
measured before templates existed) plus a deploy, which is why the owner
starting it by hand is the "under 6 hours" route until the Worker dispatcher
(`GITHUB_DISPATCH_TOKEN`) makes the light scan run every 15 minutes.

Caveats:

- `update-data.yml` has one concurrency group without cancellation: if a
  nightly is running, the approval's dispatch waits for it, and a second
  pending dispatch replaces the first. Check with
  `gh run list --workflow update-data.yml --limit 3`.
- The hourly act job also stamps `lastRun`. A nightly within 12 h of an
  hourly update skips the tracker; the hourly item was written, but the KPI
  pass waits a day.
