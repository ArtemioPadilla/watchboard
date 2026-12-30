# CLAUDE.md

**Watchboard** (watchboard.dev) is a news site organised by topic: what happened and from which sources. Each "tracker" (a "topic" to readers) is a page with its own data, map, 3D globe and AI update prompts. Astro 7 (`output: 'static'`), TypeScript, React 19 islands. The data are JSON files per tracker, updated by Claude Code in GitHub Actions on a Max subscription: no per-token cost, but one weekly quota for everything.

This file is read whole at the start of every session, so it holds only what every task needs. **Read the guide of the part you are going to touch before you touch it**; write what you learn there, not here (`tests/claude-md.test.ts` holds this file under 200 lines).

| You are going to touch | Read first |
|---|---|
| `.github/workflows/`, `scripts/ci/`, deployment, the type gate, Docker, secrets | `docs/guide/workflows.md` |
| `trackers/`, `src/lib/schemas.ts`, media, places, provenance | `docs/guide/data.md` |
| `src/pages/`, `src/components/`, `src/lib/`, `src/styles/` | `docs/guide/site.md`, and `DESIGN.md` for anything a reader sees |
| `data-{es,fr,pt}/`, `i18n/`, `scripts/translate/`, wording in another language | `docs/guide/translations.md` |
| The nightly, the light or heavy scan, alerts, the Telegram channel | `docs/guide/pipelines.md` |
| `public/_metrics/`, `/metrics/`, Bluesky and X, `/social/`, `/vote/` | `docs/guide/metrics-and-social.md` |
| `worker/`, `mcp/` | `docs/guide/worker-and-mcp.md` |
| `scripts/`, `ontology/` | `docs/guide/scripts.md` |
| `video/` | `docs/guide/video.md` |
| Every command, the numbers of the project, merging, methodology at length | `docs/guide/overview.md` |
| A shared state, a data contract, an external source | `docs/adr/` (write one before changing it) |
| A green run you are about to trust | `docs/silent-failure-patterns.md` |

The guides are long: search them (`grep -n "light scan" docs/guide/*.md`) and read the paragraphs you need.

## Commands

```bash
npm run dev            # dev server
npm run build          # static site to dist/. It does NOT type-check
npm run check-types    # tsc and the .astro files, against types-baseline.json (empty: fix the error, do not baseline it)
npm run check-design   # DESIGN.md's rules against design-baseline.json
npm test               # vitest (src/, tests/, scripts/), then the Astro render tests
npm run test:e2e       # Playwright (e2e/); npm run test:live is the network tests
npm run validate-data  # what deploy.yml refuses: Zod, repeated ids, places, figures with two values
npm run lint-events    # the events added since HEAD
npm run generate-api   # public/api/v1; restart the dev server after it
make help              # the video targets (Remotion Studio: make video-prep, make video)
```

`npm run check` (`astro check`) runs out of memory here. `video/` and `mcp/` are packages of their own, checked by `subpackage-types.yml` and `mcp-smoke.yml`.

## Rules that hold everywhere

**Data and honesty**
- Every fact, figure, quotation and curve has a source that says it. Tiers come from `src/lib/source-tiers.ts`, never from a model: 1 official, 2 major outlet, 3 institutional or any unlisted domain, 4 social, wikis and aggregators.
- Never write a figure, a count or "first/worst/record" that the source does not print. A page that could not be read proves nothing.
- A published mistake that is corrected goes in `src/data/corrections.json`, in English and Spanish.
- Event `year` is a string ("Dec 5, 2026"); econ `direction` is `"up" | "down"`; future dates are rejected.
- Edit data files with the smallest change: many are compact, and rewriting one hides what changed (`scripts/lib/json-splice.ts`).

**Workflows**
- One writer per file. The scan state lives on `state/*` branches, not on `main` (ADR-0005).
- A push made with `GITHUB_TOKEN` starts no workflow: dispatch `deploy.yml` explicitly.
- Compare a step output that may be missing as `format('{0}', steps.x.outputs.y) != '0'`, never bare.
- Dispatch inputs and step outputs reach `run:` through `env:`. Actions are pinned to a commit SHA.
- Every agent step has an `--allowedTools` list with path rules and no `Bash`, runs between the confinement snapshot and check, and is classified in `tests/ci/`.
- Sessions in workflows do not load this file (`CLAUDE_CODE_DISABLE_CLAUDE_MDS`), except the two that work on the code: what they must know goes in their prompt.
- Whatever can be decided by a rule is decided without a model. The weekly quota is shared by the whole site.
- Infra alerts go to `TELEGRAM_ALERT_CHAT_ID` (private), **never** `TELEGRAM_CHANNEL_ID` (public, with subscribers).
- A missing secret is an empty string, not an error: the step goes green having done nothing (`docs/runbooks/secrets-and-variables.md`).

**Site**
- Logic goes in `src/lib/*.ts`, where vitest reaches it; the `.astro` file only calls it. Files ending in `-node.ts` are build only.
- Nothing `BaseLayout` passes to an island is small: it is multiplied by some 24,000 pages.
- A localized page marks English left in it with `lang="en"`, and never builds an event link by hand (`src/lib/event-link.ts`).
- Translated addresses are in `src/lib/localized-paths.ts` and nowhere else.
- Text at least 12 px, 16 px what is made to be read; nothing wider than a 280 px phone; nothing that moves for ever.
- A live feed goes through `useLiveSource`; a hook that swallows a failure is a bug. A new external host goes in `connect-src` in `BaseLayout.astro` and `public/_headers`.
- Never call `window.posthog` directly (`src/lib/analytics.ts`).

**Tests**
- Never skip, disable or loosen a test to get green. Tests over the live corpus must survive what the bots add tonight.
- A new script is run by something, or listed with its reason in `tests/ci/scripts-in-use.test.ts`.
- Tests that use the network use `liveIt` / `liveDescribe` (`tests/helpers/live.ts`).

## Merging

`main` has no branch protection and no required checks, because more than half of the workflows push straight to it. Auto-merge would therefore merge at once, checks or no checks: merge only after every check of the pull request's head commit is green.

## Architecture

```
trackers/{slug}/
  tracker.json           →  src/pages/[tracker]/index.astro  →  Astro components
  data/*.json                (getStaticPaths + loadTrackerData)   (static .astro + React islands)
  data/events/YYYY-MM-DD.json
  data-{es,fr,pt}/           translations, served while their hash matches the English
src/lib/tracker-config.ts  →  src/lib/tracker-registry.ts   (config schema; discovery at build time)
src/lib/schemas.ts         →  the one source of truth for data, used by the site and by the pipelines
ontology/                     entities, happenings (one fact, several trackers), topics, relations
worker/                       push.watchboard.dev: browser alerts, live alerts, scheduler
```

How the data arrive: `light-scan.yml` (every 15 min, no AI) finds and alerts; `hourly-scan.yml` (dispatched by it) triages with AI and writes one tracker per job; `update-data.yml` (14:00 UTC) researches the trackers that are due; `deploy.yml` publishes. `self-heal.yml` watches them all. `SAVINGS_MODE` (on by default) lowers their limits.

## Adding a new tracker

Dispatch `init-tracker.yml` with slug, topic, start date and region (~25 min, seeds itself). By hand:

1. Create `trackers/{slug}/tracker.json` (copy an existing one).
2. Define sections (valid IDs: `hero`, `kpis`, `timeline`, `map`, `military`, `casualties`, `economic`, `claims`, `political`).
3. Create `trackers/{slug}/data/` with seed JSON files (at least `meta.json`, empty arrays for what is unused).
4. Run `npm run build`: the tracker is discovered and its pages generated.
5. Dispatch `seed-tracker.yml` to fill in its history.

## Adding a new dashboard section

1. Zod schema in `src/lib/schemas.ts`.
2. Component in `src/components/static/` (or `islands/` if it is interactive).
3. Section ID in the `SectionId` enum of `src/lib/tracker-config.ts`.
4. Conditional render in `src/components/static/TrackerDashboard.astro`.
5. The ID in the tracker's `sections` array.

## Failure modes

The dominant defect of this repository is **a step that reports success while its work goes nowhere**: metrics committed with no data, 225 tests no workflow ran, an `if:` that was false because an output was null. Verify the artefact, not the exit code: re-read the file, count the entries, load the page, render the frame. `docs/silent-failure-patterns.md` has the cases, and traps such as `[tracker]` directories being invisible to plain git pathspecs.

## Development methodology

Agent Triforce (`ArtemioPadilla/agent-triforce`): `/feature-spec` → `/implement-feature` → `/security-audit` → `/review-findings`. All changes follow the checklist methodology (SIGN IN → TIME OUT → SIGN OUT) with mandatory pause points. Install: `/plugin install agent-triforce@agent-triforce`.
