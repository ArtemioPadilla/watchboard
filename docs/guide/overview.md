# Overview

The project, every command, how a pull request is merged and the decisions behind it, at length. Part of the project guide: the short version and the rules are in [CLAUDE.md](../../CLAUDE.md).

## Project

**Watchboard** — a news site organised by topic: what happened and from which sources. Each "tracker" (a "topic" to readers) is a self-contained page with its own data, sections, map region, 3D globe, and AI update prompts. Built with Astro 7 (`output: 'static'`), TypeScript, and React 19 islands. Data stored as JSON files per tracker, auto-updated via Claude Code Action (Max subscription OAuth).

**About 140 trackers** (139 on 2026-12-20: 128 active, 7 of them frozen, 11 archived, 0 draft; `status` in `tracker.json`; archived pages still build, drafts do not). The counts change whenever a story-queue draft is created or approved, and Prune freezes trackers on Sundays, so read them from the files instead of this line: `node -e "const fs=require('fs');const c={};for(const d of fs.readdirSync('trackers')){try{const s=JSON.parse(fs.readFileSync('trackers/'+d+'/tracker.json')).status;c[s]=(c[s]||0)+1}catch{}}console.log(c)"`, spanning country histories (Mexico, India, China, Russia, Israel, Iran, Brazil, Egypt, Nigeria, etc.), modern conflicts (Iran, Gaza, Ukraine, Sudan, Myanmar, Sahel), Mexican presidencies, scientific breakthroughs (mRNA, CRISPR, fusion), capitals (CDMX), and cultural arcs (BTS, Bad Bunny). The full backlog with proposed Tier 2-5 trackers is in `docs/tracker-roadmap.md`; community votes on what's next at `/vote` (GitHub-issue-backed, 10-vote threshold). New trackers can be created in ~25 min via the `init-tracker.yml` GitHub Actions workflow.

## Commands

```bash
npm run dev          # Start dev server
npm run build        # Build static site to dist/ — does NOT type-check (postbuild: strip-private-files, pagefind, csp-hashes)
npm run check-types  # tsc --noEmit plus the .astro files, failing only on errors absent from types-baseline.json
npm run check-design # DESIGN.md's rules, counted per file against design-baseline.json (`-- --update` lowers it)
npm test             # vitest (src/, tests/, scripts/), then the Astro container render tests (vitest.render.config.mts)
npm run test:e2e     # Playwright (e2e/); npm run test:live runs the network tests in tests/live/
npm run validate-data  # Zod + duplicate event/KPI ids across every tracker; warns on map categories a tracker does not declare
npm run lint-events  # lint the events added since HEAD (tier table, thumbnails, duplicates, figures)
npm run preview      # Preview built site
npm run update-data  # Run AI data update for all trackers (requires ANTHROPIC_API_KEY or OPENAI_API_KEY)
TRACKER_SLUG=iran-conflict npm run update-data  # Update a single tracker
npm run backfill-media              # Enrich events with og:image (and og:video) from source URLs
npm run backfill-media -- --dry-run # Preview what would change without writing
npm run backfill-media -- --tracker iran-conflict  # Single tracker only
npm run backfill-wikimedia          # Wikipedia REST + search fallback for events without source URLs
npm run backfill-wikimedia -- --videos  # Wikimedia Commons video file search

# Daily video — Remotion Studio is the timeline-editor equivalent of After Effects
make video-prep      # Refresh breaking.json + bundle thumbnails/globe assets into studio-data.json
make video           # Open Remotion Studio (auto-installs deps with --legacy-peer-deps if needed)
make video-render    # Render the daily breaking brief MP4 → video/output/
make video-render-progress  # Render the legacy progress brief MP4
make video-formats   # Remotion Studio on the production formats (Brief, DeepDive; video/src/formats)
make help            # List all Make targets
```

## Merging

`main` has no branch protection and no required checks, and 28 of the 49 workflows push straight to it with `GITHUB_TOKEN` (every one that runs `git push`, `push-state.sh` or `hourly-push.sh`, counted 2026-12-22; `telegram-notify.yml` pushes only its `state/*` branch) — that's why branch protection is intentionally absent (it would block those pushes). The consequence: a PR's auto-merge fires the instant it's enabled, checks or no checks, because nothing gates the merge button. Enable auto-merge only once checks have already passed, and otherwise merge PRs by hand only after `gh pr checks <n> --watch --fail-fast` comes back green.

## Architecture

```
trackers/{slug}/
  tracker.json           →  src/pages/[tracker]/index.astro  →  Astro components
  data/*.json                (getStaticPaths + loadTrackerData)   (static .astro + React islands)
src/lib/tracker-config.ts  →  src/lib/tracker-registry.ts
  (Zod config schema)         (discovers all trackers at build time)
src/lib/schemas.ts         →  update-data.yml / hourly-scan.yml finalize + act validation
  (data Zod schemas)           (scripts/update-data.ts is the legacy direct-API updater)
```

## Adding a new tracker

**Automated (recommended):** Dispatch `init-tracker.yml` from GitHub Actions with slug, topic description, start date, and region. Claude Code generates the full config + empty data files, validates schema, builds, commits, then auto-seeds historical data via a second job, which dispatches a deploy. Total ~25 min. (Trackers Scout or the heavy scan propose go to the story queue instead; an approved one arrives as `draft`, unseeded.)

**Manual:**
1. Create `trackers/{slug}/tracker.json` (copy from an existing tracker as template)
2. Define sections (valid IDs: `hero`, `kpis`, `timeline`, `map`, `military`, `casualties`, `economic`, `claims`, `political`)
3. Create `trackers/{slug}/data/` with seed JSON files (at minimum: `meta.json`, empty arrays for unused sections)
4. Run `npm run build` — the tracker auto-discovers and generates pages
5. Dispatch `seed-tracker.yml` to backfill historical data

## Adding a new dashboard section

1. Add Zod schema in `src/lib/schemas.ts`
2. Create component in `src/components/static/` (or `islands/` if interactive)
3. Add section ID to `SectionId` enum in `src/lib/tracker-config.ts`
4. Add conditional render in `src/components/static/TrackerDashboard.astro`
5. Add to tracker's `sections` array in `tracker.json`
6. Add update function in `scripts/update-data.ts` if it should be auto-updated

## Data Conventions

Every data point carries a source tier classification:
- **Tier 1**: Official/primary (government, UN, IAEA)
- **Tier 2**: Major outlet (Reuters, AP, BBC, CNN)
- **Tier 3**: Institutional (CSIS, HRW, Oxford Economics)
- **Tier 4**: Unverified (social media, unattributed)

The model does not pick tiers freely any more: `src/lib/source-tiers.ts` is the fixed table every prompt embeds and every linter applies (tier 1 only for allowlisted official domains, listed outlets at 2, any unlisted domain at 3, aggregators/wiki/social at 4).

Casualty figures use a `contested` field (`'yes'`/`'no'`/`'evolving'`/`'heavily'`/`'partial'`).

## Architecture decisions

`docs/adr/` holds ADRs (template `0000-template.md`). ADR-0001 settles that
shareable URL view state is island-local (no nanostores needed for BL-003);
ADR-0002 defines the live-layer registry; ADR-0003 (proposed) ships Android as
a Trusted Web Activity, not a Tauri shell; ADR-0004 keeps two scan workflows
with one writer per `public/_hourly/` file and has the light scan dispatch
the heavy scan on demand; ADR-0005 (accepted 2026-12-09) moves high-churn scan
state out of `main` onto one orphan `state/*` branch per writer, without
rewriting the existing history; ADR-0006 gives dates ahead their own file. Write one before changing shared
state, data contracts, or external sources.

Tests that hit the network use `liveIt`/`liveDescribe` from
`tests/helpers/live.ts` and only run under `npm run test:live`.

## Failure modes

`docs/silent-failure-patterns.md` records the dominant defect class in this
repo: **a step reporting success while its work goes nowhere**. Found eleven
times in one session — metrics committing with no data, a `git add` aborting
wholesale since May, 225 tests no workflow ran, a CSP the browser ignored, a
Cesium guard that was always true.

December 2026 added five more of the same class, all on green runs: an `if:`
that is false when a step output is null (the heavy scan's triage, #680), a
bot actor that `claude-code-action` refused behind `continue-on-error` (#622),
one `lastRun` written by two pipelines (no nightly for `iran-conflict` for 25
days, #684), an X "monthly spend cap" 403 filed as duplicate content, and
merges resolved by keeping both sides — which is how the project guide came to hold
five bullets twice.

Read it before trusting a green checkmark. The short version: verify the
artefact, not the exit code — re-read the file, count the entries, load the
page, render the frame.

It also lists traps specific to this repo, including `[tracker]` directories
being invisible to plain git pathspecs and ReliefWeb's 403 on plain fetches.

## Development Methodology

This project uses **Agent Triforce** (`ArtemioPadilla/agent-triforce`) for structured development:

- **Prometeo (PM)** — Feature specs, prioritization, business logic
- **Forja (Dev)** — Architecture, implementation, TDD workflow
- **Centinela (QA)** — Security audits, code review, compliance

Workflow: `/feature-spec` → `/implement-feature` → `/security-audit` → `/review-findings`

All changes follow the checklist methodology (SIGN IN → TIME OUT → SIGN OUT) with mandatory pause points. Install the plugin: `/plugin install agent-triforce@agent-triforce`
