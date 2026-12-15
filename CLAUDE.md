# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

**Watchboard** — a multi-topic intelligence dashboard platform. Each "tracker" is a self-contained dashboard with its own data, sections, map region, 3D globe, and AI update prompts. Built with Astro 7 (`output: 'static'`), TypeScript, and React 19 islands. Data stored as JSON files per tracker, auto-updated via Claude Code Action (Max subscription OAuth).

**135 trackers: 123 active, 11 archived, 1 draft** (`status` in `tracker.json`; archived pages still build, drafts do not), spanning country histories (Mexico, India, China, Russia, Israel, Iran, Brazil, Egypt, Nigeria, etc.), modern conflicts (Iran, Gaza, Ukraine, Sudan, Myanmar, Sahel), Mexican presidencies, scientific breakthroughs (mRNA, CRISPR, fusion), capitals (CDMX), and cultural arcs (BTS, Bad Bunny). The full backlog with proposed Tier 2-5 trackers is in `docs/tracker-roadmap.md`; community votes on what's next at `/vote` (GitHub-issue-backed, 10-vote threshold). New trackers can be created in ~25 min via the `init-tracker.yml` GitHub Actions workflow.

## Commands

```bash
npm run dev          # Start dev server
npm run build        # Build static site to dist/ — does NOT type-check (postbuild: strip-private-files, pagefind, csp-hashes)
npm run check-types  # tsc --noEmit, failing only on errors absent from types-baseline.json
npm test             # vitest (src/, tests/, scripts/), then the Astro container render tests (vitest.render.config.mts)
npm run test:e2e     # Playwright (e2e/); npm run test:live runs the network tests in tests/live/
npm run validate-data  # Zod + duplicate event/KPI ids across every tracker
npm run lint-events  # lint the events added since HEAD (tier table, thumbnails, duplicates, figures)
npm run preview      # Preview built site
npm run update-data  # Run AI data update for all trackers (requires ANTHROPIC_API_KEY or OPENAI_API_KEY)
TRACKER_SLUG=iran-conflict npm run update-data  # Update a single tracker
npm run backfill-media              # Enrich events with og:image (and og:video) from source URLs
npm run backfill-media -- --dry-run # Preview what would change without writing
npm run backfill-media -- --tracker iran-conflict  # Single tracker only
npm run backfill-wikimedia          # Wikipedia REST + search fallback for events without source URLs
npm run backfill-wikimedia -- --videos  # Wikimedia Commons video file search
YOUTUBE_API_KEY=xxx npx tsx scripts/backfill-youtube.ts   # YouTube clip backfill (modern events 1990+)

# Daily video — Remotion Studio is the timeline-editor equivalent of After Effects
make video-prep      # Refresh breaking.json + bundle thumbnails/globe assets into studio-data.json
make video           # Open Remotion Studio (auto-installs deps with --legacy-peer-deps if needed)
make video-render    # Render the daily breaking brief MP4 → video/output/
make video-render-progress  # Render the daily progress brief MP4
make help            # List all Make targets
```

### Type checking

`npm run build` is `generate-api && copy-cesium && astro build`. **It does not
type-check** — the line above said it did for a long time, and no workflow ran
`tsc` or `astro check`, so a type error could reach `main` through a green
build. `npm run check` (`astro check`) is not usable here either: it dies with
`FATAL ERROR: ... JavaScript heap out of memory` on a project of this size.

`npm run check-types` runs `tsc --noEmit` and compares the result against
`types-baseline.json` — **empty since 2026-10-19**, down from 56 when the gate
shipped. The gate now fails on the first error anyone adds rather than on the
twenty-sixth, so keep it that way: fix the error instead of baselining it.
`npm run check-types -- --update` still exists for a genuinely pre-existing
error that a dependency bump introduces, and it runs in the Tests workflow.
Signatures are `file|TScode|message` with the line and column dropped: an error
that moves from line 42 to 87 is the same error, and a baseline that churns on
every edit is one nobody keeps current.

It checks `tsconfig.check.json`, which is the root config minus `video/` and
`mcp/` — separate packages with their own `package.json`, lockfile and
tsconfig, whose deps the root `npm ci` does not install. Those two are
type-checked by `.github/workflows/subpackage-types.yml` instead, which
installs each package (`video` with `--legacy-peer-deps`, plus the root
install its `src/lib` imports need), runs its own `tsc`, and runs video's own
vitest suite, which the root `include` never reaches. `mcp-smoke.yml` also
builds and starts the MCP server (below).

They are excluded from the root check because including them made the same commit report 56 errors
locally and 64 in CI — every extra one an unresolvable import rather than a
defect — and a baseline only ratchets if the answer is the same everywhere.
For the same reason the script runs `astro sync` first: the ambient types behind
`src/env.d.ts` (the global `JSX` namespace among them) live in the gitignored
`.astro/types.d.ts`, so without it a fresh clone or a CI runner gets "Cannot find
namespace 'JSX'" in files that are fine. `--no-sync` skips it for a quick re-run.

Fixed one? `npm run check-types -- --update` rewrites the baseline; the run
tells you how many entries no longer occur.

## Self-hosting

`Dockerfile` (multi-stage: `node:22-alpine` build → `nginx:1.27-alpine` serving `dist/` on 8080 as the `nginx` user) and `docker-compose.yml` (with CasaOS metadata). `scripts/headers-to-nginx.ts` converts `public/_headers` into nginx `location` blocks at image build time so headers are declared once. `scripts/list-env-vars.ts` greps every `process.env.*` / `import.meta.env.*` and embeds the table in `docs/self-hosting.md` (`--check` in CI). `dist/` is copied with `COPY --chown` (a later `chown -R` duplicated the 3.3 GB site into a second layer), and compose mounts `/var/cache/nginx` and `/run` as tmpfs owned by uid 101 so the read-only container starts (#414). `.github/workflows/docker-publish.yml` builds the multi-arch image once as a `sha-` candidate, runs `tests/docker-smoke.sh` on its amd64 half (routes, CORS, CSP; a second pass with `--read-only` and the compose tmpfs flags; fails if the image is more than 512 MB larger than the site) and only then promotes it to `latest`/`v*` on GHCR. It also runs daily, because bot pushes start no workflow and `latest` otherwise carried October data (#451).

## Deployment & Workflows

- **Build + deploy**: `.github/workflows/deploy.yml` — builds Astro and deploys `dist/` to GitHub Pages. A push to `main` triggers it only outside the bot paths (`trackers/**`, `public/_{metrics,hourly,social,tracker-votes}/**`, `video/state/**` are ignored); data reaches the site through the nightly's `workflow_run`, explicit `gh workflow run deploy.yml` dispatches (hourly scan's `trigger-deploy`, seed and init jobs since #491) and a daily 19:30 UTC safety net. Retries the build once, from a clean `dist/`, on exit 134 or 139 (native heap aborts in OG rendering); OG PNGs are rasterised in a bounded pool of child processes (`src/lib/og-render-pool.ts`, B-02 #562) that retries a crashed image once and then emits `fallbackOgPng()` with a `::warning title=OG image fell back::`, so the retry is now a second line of defence.
- **Nightly data update**: `.github/workflows/update-data.yml` — cron **14:00 UTC** (GitHub starts it hours late), 3-phase pipeline, detailed below. A quota probe runs first (`scripts/metrics/quota.ts`, #534).
- **Breaking news**: `light-scan.yml` (keyword scan every 15 min, no AI) and `hourly-scan.yml` (the "heavy" scan: AI triage + act matrix, dispatched on demand by the light scan) — see "Breaking-news pipeline" below and ADR-0004.
- **Init new tracker**: `.github/workflows/init-tracker.yml` — manual dispatch with slug, topic, start_date, region. Claude Code generates `tracker.json` + empty data files. Auto-chains into seed job. `batch-init-trackers.yml` does several, seeding through `seed-tracker.yml`. Input `template` (war, disaster, election, political-crisis; default `none`) pre-fills `tracker.json` from `src/data/tracker-templates/` (outside `trackers/` so nothing discovers them; `scripts/lib/tracker-templates.ts`) so the agent only fills topic fields; the heavy scan's drafts use the same templates (D-03, #568, runbook `docs/runbooks/shock-tracker.md`).
- **Approve a draft tracker**: `gh workflow run approve-tracker.yml -f slug=<slug>` — draft → active (validated, no template placeholder left), clears `lastRun`, deploys, runs the nightly for that slug and closes the approval issue.
- **Seed tracker data**: `.github/workflows/seed-tracker.yml` — manual dispatch for comprehensive historical backfill, then dispatches `deploy.yml` (a `GITHUB_TOKEN` push starts no workflow).
- **Tracker lifecycle**: `tracker-lifecycle.yml` — Scout (Sundays) no longer opens issues: its output and the heavy scan's `new_tracker` decisions go to the **story queue** (`scripts/story-queue.ts`, rules in `scripts/lib/story-queue.ts`, state `scripts/state/story-queue.json`, job `queue`, daily and on board edits). Deterministic, no LLM: dedupe against the queue, 90-day tombstones and every tracker; **fold** into an existing tracker (a `storyHints` entry in its `review-manifest.json` for its next 2 nightly runs), **draft** only within `TRACKER_DRAFTS_PER_WEEK` (default 0) and under 70 % quota (a ticked box dispatches `init-tracker.yml` with `draft=true`, no seed), or **expire** after 21 quiet days. One board issue, "Cola de trackers (historias ausentes)", replaces the loose Scout issues (migration: `docs/proposals/scout-migration.json`). Prune (Sundays) (`scripts/lib/prune.ts`, `scripts/ci/prune-candidates.ts`): every active live tracker with no event in 45 days or 10 consecutive quiet runs is **frozen**, not proposed for archiving (owner decision O5, 2026-12-15): `"frozen": {"since", "reason"}` written after `status` in its `tracker.json` and committed by the job, nothing filed, one table in the step summary; already-frozen trackers and those thawed < 30 days ago (`FREEZE_GRACE_DAYS`) are skipped; `dry_run` input. **Freezer** (`scripts/lib/freezer.ts`, CLI `scripts/ci/freezer.ts`): a frozen tracker stays `active` for the site (pages, homepage, sitemap; the header says PAUSED with the reason as tooltip, `src/lib/paused-tracker.ts`) but the nightly resolve and the heavy scan's plan (`triage-plan.ts`, reason `frozen-tracker`) skip it, and `check-data-freshness` ignores it. The light scan still scores it; the step "Thaw frozen trackers with new coverage" in `light-scan.yml` (before its commit, no LLM) thaws it when, within 72 h of light-scan entries routed to it at score ≥ 0.85, ≥ 2 independent publishers of outlet tier ≤ 3 (`publisherOf`) or one tier 1 source covered it: the marker becomes `"thawed": {"at", "reason"}`, the decision and evidence go to `public/_hourly/freezer-log.json` (light scan is its only writer; it also records the freezes Prune wrote), at most one thaw per tracker per 24 h, and after the commit `update-data.yml` is dispatched for the slug, unless a nightly is queued or running (a dispatch would replace a pending run): then it is retried by later scans for 24 h. The moderate band never thaws (replayed on Oct–Dec logs it would have thawed india-youth-uprising on an escaped tiger). `archived` stays a human decision.
- **Translations**: `translate-data.yml` — weekly, one locale per day (es Sun, fr Tue, pt Thu), plus an extra es run Wed that skips unless a quota probe reads < 70 % (`quota.ts headroom`).; `translate-materialise.yml` (daily 19:05 UTC, no model) rewrites from the translation memory every locale file whose strings it already holds. See "Translations" below.
- **Credential canary**: `.github/workflows/credential-canary.yml` — daily liveness check on Telegram, Bluesky, Claude OAuth (plus a quota reading) and PostHog. Built after a revoked token took seven workflows down for two weeks unnoticed. A `delivery` job every 3 h (`scripts/metrics/delivery-canary.ts`) alerts when the last light scan is older than `LIGHT_SCAN_MAX_AGE_MIN` (60), the last Telegram send older than 24 h, the last deploy older than the last data commit, or the Pages artifact ≥ 1 GB; `break_check` dry-run input. Infra alerts go to `TELEGRAM_ALERT_CHAT_ID` (private ops chat), **never** `TELEGRAM_CHANNEL_ID` (public content channel with outside subscribers)
- **Decider shadow**: `decider-shadow.yml` (6×/day) — serves Strands Decider v2 E2B (pinned revision, CPU-only torch, bf16) on the runner through the composite action `.github/actions/decider-serve` (pip install, background `strands-decider serve`, `GET /health` with 5 s probes for up to 10 min, then one warm-up `POST /v1/systemone` with a 300 s timeout — the old `curl -m 10` probe against `/v1/systemone` aborted every cold first pass and failed half the runs; server log tail on failure; outputs `url`, `model`, `revision`) and re-routes the light-scan candidates of a lagged window with policy B (the model decides queue vs discard and the tracker; a keyword alert is never touched, the model never creates one). Changes nothing the light scan does; writes per-day counts, agreement with the heavy scan and rescued discards to `public/_metrics/decider-shadow.json` (only writer) and the rows as an artifact. Logic in `scripts/lib/decider-shadow.ts`; model calls through `scripts/decider/client.ts` (503 and timeouts retried twice, 5 s then 10 s; three failed candidates in a row stop the asking); evaluation and decision in `docs/proposals/decision-models.md`. Its numbers drive the heavy scan's prefilter gate (below).
- **Metrics**: `metrics-daily.yml` (05:41 UTC) — latency ledger, audience series and GitHub traffic archive (see "Ingestion Metrics").
- **Worker**: `deploy-worker.yml` bundles `worker/` on PRs and deploys it with wrangler on `main` (no-op with a warning without `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID`), then checks the edge answers 401 on `/cron` and serves `/health`.
- **Docker image**: `.github/workflows/docker-publish.yml` — build + smoke test on PRs touching the image, daily, publish to GHCR on `main`/tags
- **CI gates**: `test.yml` (vitest + render tests, `list-env-vars --check`, `check-translations`, type gate) on every PR — added after finding 225 tests no workflow had ever executed; `e2e.yml` (Playwright on `ubuntu-24.04` — `ubuntu-latest` is 26.04, which Playwright does not support — plus a `playwright-dist` job that builds a sample, serves it with `astro preview` and fails on any CSP violation; also daily); `build-check.yml` (full build + `tests/seo-build.test.ts` against `dist/`, on PRs touching the site and weekly); `lint-workflows.yml` (actionlint/shellcheck, plus a non-blocking pinned `zizmor --offline` job that writes findings by audit and severity to the step summary, #541); `subpackage-types.yml` and `mcp-smoke.yml` (`video/`, `mcp/`); `validate-data.yml`; `live-tests.yml` (weekly, fails if the live tests were skipped). Scheduled gate failures alert the private ops chat.
- **Ontology refresh**: `ontology-refresh.yml` (Mondays 17:41 UTC, no model) — re-runs `extract-entities.ts`, `build-happenings.ts` and `suggest-related.ts` on the current corpus, fails if they touch anything outside `ontology/`, event files, `tracker.json` and `public/_metrics/happenings.json`, validates and pushes with `push-state.sh`.
- **Self-review**: `self-review.yml` (Tuesdays) — one "dimension" per run, issues deduped by `dimension|file`, rotation state committed via `push-state.sh`, weekly summary to the ops chat (#413).
- **X API check**: `.github/workflows/x-api-check.yml` — manual dispatch, `verify` (read-only) or `post-test`
- All AI workflows use `claude-code-action` with `CLAUDE_CODE_OAUTH_TOKEN` (Max subscription) — no per-token API costs — and `--model ${{ vars.CLAUDE_MODEL || '<default>' }}`, the default pinned to `scripts/lib/model.ts` by a test. Dynamic prompt content arrives as step outputs (`scripts/ci/set-output-file.sh`): `prompt:` never goes through a shell, so `$(...)` in a prompt reached the model literally until #402, and `tests/ci/workflow-prompts.test.ts` now fails on it. Dispatch inputs and step outputs reach `run:` scripts only through `env:` (#491, #541; `tests/ci/workflow-run-injection.test.ts`). Prompts forbid sub-agents; the hourly agents run with an explicit `--allowedTools` list instead of `--dangerously-skip-permissions` (#537, #540)
- Each workflow produces a `$GITHUB_STEP_SUMMARY` with data inventory tables
- Legacy: `scripts/update-data.ts` still works with direct API keys (`ANTHROPIC_API_KEY` / `OPENAI_API_KEY`)

### Credentials

`docs/runbooks/secrets-and-variables.md` lists every secret and repo variable
the workflows read, what breaks without each one, and which are configured.
Read it before concluding a feature is broken: **a missing secret is an empty
string, not an error**, so the step usually goes green having done nothing,
and of the repo variables only `X_POSTING_ENABLED` is set — the rest leave
the Meta adapters, the freshness check and similar features off by default
rather than failing.

Infra alerts go to `TELEGRAM_ALERT_CHAT_ID` (private ops chat), **never**
`TELEGRAM_CHANNEL_ID` (public channel with outside subscribers).

### Merging

`main` has no branch protection and no required checks, and 14 bot workflows push straight to it with `GITHUB_TOKEN` — that's why branch protection is intentionally absent (it would block those pushes). The consequence: a PR's auto-merge fires the instant it's enabled, checks or no checks, because nothing gates the merge button. Enable auto-merge only once checks have already passed, and otherwise merge PRs by hand only after `gh pr checks <n> --watch --fail-fast` comes back green.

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

### Tracker System

Each tracker is a directory under `trackers/` containing:
- `tracker.json` — config (slug, name, `status` active|archived|draft, `temporal` live|historical, `startDate`/`endDate`, sections, map bounds/categories, globe presets, nav, AI prompts, political avatars, `updateIntervalDays`, `ai.updatePolicy`, `backfillTargets`, `ai.relatedTrackers`, typed `related` (see `generate-sibling-brief.ts` below), `topics` (below)). Archived trackers keep their pages but leave every scan and the nightly; drafts are not built (`[tracker]` routes filter them) and only the heavy scan creates them (see "Breaking-news pipeline"). An active tracker may carry `frozen: {since, reason}` (written by Prune) and, after a thaw, `thawed: {at, reason}`: frozen = still built and shown as PAUSED, skipped by the nightly and the heavy scan's act step, still scored by the light scan, which thaws it on new coverage (see "Tracker lifecycle")
- `topics` — 2–6 ids from the topic vocabulary `ontology/topics.json` (77 topics, ≤ 80, labels en/es/fr/pt; schema `src/lib/ontology/topics.ts`, ON-03). Written by `scripts/ontology/assign-topics.ts`: shortlist from tags, text and domain, one `noul` per candidate to the local decision model, keep p ≥ 0.6 bounded to 2–6; audit (and cache: same inputs ask nothing) `ontology/topics-audit.json`, which also maps every free tag to a topic or the rule that dropped it (`scripts/lib/topics.ts`); a person's edit is kept; `--revert`. `tags` stay: the light scan's keyword index reads them. Exposed in `public/api/v1/trackers.json` and the MCP `list_trackers` `topic` filter
- `tracker.json` — config (slug, name, `status` active|archived|draft, `temporal` live|historical, `startDate`/`endDate`, sections, map bounds/categories, globe presets, nav, AI prompts, political avatars, `updateIntervalDays`, `ai.updatePolicy`, `backfillTargets`, `ai.relatedTrackers`, typed `related` (see `generate-sibling-brief.ts` below)). Archived trackers keep their pages but leave every scan and the nightly; drafts are not built (`[tracker]` routes filter them) and come from the story-queue board (`init-tracker.yml` with `draft=true`, see "Tracker lifecycle"). An active tracker may carry `frozen: {since, reason}` (written by Prune) and, after a thaw, `thawed: {at, reason}`: frozen = still built and shown as PAUSED, skipped by the nightly and the heavy scan's act step, still scored by the light scan, which thaws it on new coverage (see "Tracker lifecycle")
- `data/` — JSON data files (kpis, timeline, map-points, map-lines, etc.)
- `data/events/` — partitioned daily event files (`YYYY-MM-DD.json`)
- `data-{es,fr,pt}/` — translated copies of the translatable files, plus `translation-hashes.json` (see "Translations")

Key files:
- `src/lib/tracker-config.ts` — `TrackerConfigSchema` (Zod) + types (`TrackerConfig`, `MapCategory`, `CameraPreset`, `NavSection`, `Tab`)
- `src/lib/tracker-registry.ts` — `loadAllTrackers()`, `loadTrackerConfig(slug)`, `getTrackerSlugs()`

### Data Layer (`trackers/{slug}/data/`)

Each tracker has its own data files: `kpis.json`, `timeline.json`, `map-points.json`, `map-lines.json`, `strike-targets.json`, `retaliation.json`, `assets.json`, `casualties.json`, `econ.json`, `claims.json`, `political.json`, `meta.json`, `digests.json`. The nightly update script modifies these files directly.

`update-log.json` tracks the last run time and per-section status; the nightly's `scripts/nightly-run-report.ts` writes the sections a run really changed.

`digests.json` stores RSS digest entries (date, title, summary, sectionsUpdated, `provenance`). The nightly prepends one per run, and `scripts/settle-run-meta.ts` ("Stamp update-log") undoes it: when nothing outside meta/digests/update-log changed against HEAD, `meta.lastUpdated` goes back to its previous value and `digests.json` back to HEAD, so quiet or quota-killed runs neither look fresh nor emit hollow digests (#405). These feed the site's RSS endpoints.

Data loader: `src/lib/data.ts` — `loadTrackerData(slug, eraLabel?, locale?)` uses `import.meta.glob` to load all tracker data at build time, validates via Zod, merges partitioned events, and derives `meta.dayCount`, `meta.dateline` and `dayCounter` KPIs from `startDate` (`src/lib/day-count.ts`: day 1 = start date, capped at `endDate`), so the dashboard, homepage cards, embed, RSS, OG and `generate-api` all show the same day number (#405, #530). Cross-field validation: strike/retaliation map-lines must have `weaponType` + `time`. `scripts/validate-tracker-data.ts` fails on duplicate event ids (two ids that kebab to the same slug share one permalink, so one event got no page) and duplicate KPI ids; `scripts/dedupe-event-ids.ts` merges them and runs before every nightly and hourly data commit (#406).

### Event Media

Events can include a `media` array of `MediaItemSchema` objects: `{ type: "image"|"video"|"article", url, caption?, source?, thumbnail? }`. Media is displayed across multiple surfaces:

**Data supply:**
- The nightly and hourly act prompts allow `media` only with an `og:image` read from the page — never the article URL as thumbnail; the hourly prefetch returns null instead of falling back to the page (#417, #533, #537)
- `scripts/backfill-media.ts` enriches existing events by fetching `og:image` meta tags from source URLs, and writes a thumbnail only after a GET of its first bytes shows an image of at least 200×100 (`scripts/lib/image-probe.ts`)
- `media-utils.ts`: `thumbnailProblem()` flags a thumbnail that is the page URL, a document or a page-only host; `usableMedia()` drops such a thumbnail and keeps the link; `sizedThumbnail()` / `firstThumbnail({ width })` ask Photon/Jetpack and Times of India hosts for the drawn size. `scripts/check-thumbnails.ts` reports by problem and tracker; `validate-tracker-data` warns per tracker
- `latestEventMedia` is extracted at build time in `index.astro` (Tier 1-2 sources only) and passed to homepage components via `TrackerCardData`

**Display surfaces (with source attributions):**
- `MapFactCards.tsx` — thumbnail on map overlay cards (auto from event media)
- `MapEventsPanel.tsx` / `CesiumEventsPanel.tsx` — media gallery in expanded event detail
- `MobileStoryCarousel.tsx` — 3-tier image fallback (event media → OSM tile → gradient)
- `BroadcastOverlay.tsx` — 72px thumbnail in lower-third (event media → OSM tile)
- `TimelineSection.tsx` — image strip in expanded timeline detail
- `SidebarPanel.tsx` — thumbnail in expanded tracker row
- `TrackerDirectory.tsx` — card image (event media → OSM tile)

**Validation:** Nightly finalize step runs HEAD requests against media URLs (non-blocking, logs broken URLs as warnings).

### Schemas (`src/lib/schemas.ts`)

Single source of truth for all data types. Zod schemas are used both by Astro components (via inferred TypeScript types) and the update script (for runtime validation). Key enums are loosened to `z.string()` for multi-tracker extensibility (`cat`, `avatar`, `type`).

Important schema constraints:
- `DateFieldSchema` rejects future dates via `.refine()`
- `MapLineSchema.superRefine()` requires `weaponType` + `time` for `strike`/`retaliation` lines
- `year` field on events is `z.string()` (NOT number) — common AI error; the nightly prompt's example is `"Dec 5, 2026"`
- KPI `value` is at most `KPI_VALUE_MAX_LENGTH` (80) characters — a figure or short status (#533); optional `deltaDetail` and `dayCounter: { from: 'startDate' | ISO date, mode?: 'dayOf' | 'daysSince' }`
- events carry an optional `status: "unverified"` (#532): a breaking or deaths-reporting event needs one source of tier ≤ 2 or two independent sources of tier ≤ 3 (`src/lib/event-verification.ts`), else `scripts/mark-unverified-events.ts` (nightly finalize, before Zod) marks it and the timeline and event page show an "Unverified" badge
- `direction` on econ is `"up" | "down"` only (NOT `"stable"`)
- `pole` on sources is `"western" | "middle_eastern" | "eastern" | "international"` only

Metrics schemas: `MetricsRunSchema`, `MetricsIndexEntrySchema`, `MetricsInventorySchema`, `MetricsValidationErrorSchema`.

### Pages & Routing

- `src/pages/index.astro` — home page: tracker index with cards for each active/archived tracker
- `src/pages/[tracker]/index.astro` and `src/pages/{es,fr,pt}/[tracker]/index.astro` — thin wrappers (`getStaticPaths()` + `locale`) around `src/components/static/TrackerDashboard.astro`, the one dashboard component. Heavy data is not inlined: the map, mobile shell and timeline loaders share one fetch of `/api/data/{slug}.json` (or `/api/data/{locale}/{slug}.json` where a current translation exists), LatestEvents gets ≤ 20 events, and a render test keeps every variant of `/iran-conflict/` under 300 KB gzipped (#551)
- `src/pages/[tracker]/globe.astro` — 3D globe (only for trackers with `globe.enabled`)
- `src/pages/[tracker]/about.astro` — about page per tracker
- `src/pages/search.astro` — full-text search page (Pagefind UI, dark themed)
- `src/pages/metrics.astro` — ingestion metrics dashboard (Salesforce-style status page)
- `src/pages/vote.astro` — community vote on Tier 2-4 backlog trackers
- `src/pages/videos.astro` — daily brief video archive (reads `video/state/daily-log.json` through `src/lib/static-page-data.ts`, resolved from `process.cwd()`: a path from `import.meta.url` points into `dist/` in the static build, #399)
- `src/pages/breaking-news-audit.astro` — public audit page for the breaking-news pipeline (reads `public/_hourly/triage-log.json` at runtime; light- and heavy-scan decisions)
- `src/pages/methodology.astro` / `corrections.astro` (+ `/es/` variants, #548) — how the pipeline works and what is AI, with thresholds and the tier table read from the code that enforces them (`src/lib/methodology.ts` over `source-tiers.ts`, `keyword-match.ts`, `alert-format.ts`, `nightly-run-report.ts`); the corrections log is `src/data/corrections.json`, validated by `src/lib/corrections.ts`. Linked from the footer
- `src/pages/es/`, `fr/`, `pt/` — localized homepage and tracker dashboards (plus es methodology/corrections); see "Translations"
- `src/pages/[tracker]/events/[...slug].astro` — event permalinks; `src/pages/og/` — OG cards (per-event PNGs only for events within 30 days of their tracker's newest, or its three newest dates; every other event page points at the tracker card — `src/lib/og-event-policy.ts`, #403; the tracker card is built from repo files only, never downloaded thumbnails)
- `src/pages/404.astro` — `noindex`, no canonical
- `/newsletter/` + `/es/newsletter/` — relaunched with double opt-in on Resend's free tier (docs/proposals/newsletter.md): form rendered "coming soon" and opened only when the Worker's `GET /newsletter/status` says `configured`; one email per chosen topic (overview + the 10 domains, `src/lib/newsletter.ts`). `newsletter.yml` (Sundays) builds the issues with no model (`scripts/newsletter/issue.ts`: non-hollow digests ranked by `computeActivity`, KPIs re-verified in 7 days, the week's corrections, AI label, `{{{RESEND_UNSUBSCRIBE_URL}}}`, postal address) and creates drafts unless `NEWSLETTER_SEND_MODE=send`; no-op with a warning without `RESEND_API_KEY` / `NEWSLETTER_POSTAL_ADDRESS`. The old (#409) `newsletter:` KV keys are never read or emailed. `/privacy/` + `/es/privacidad/` (`PrivacyContent.astro`) are the privacy notice, linked from the footer
- `src/pages/rss.xml.ts` — global RSS feed (all tracker digests)
- `src/pages/rss/breaking.xml.ts` — breaking news only (digests flagged `breaking` by the heavy scan)
- `src/pages/rss/light-scan.xml.ts` — every triage decision from the 15-min light scan (firehose, LLM-friendly)
- `src/pages/[tracker]/rss.xml.ts` — per-tracker RSS feed
- `src/pages/feeds.astro` — human HTML index of every feed; auto-discovers via `import.meta.glob` of `feedMeta` exports
- `src/pages/feeds.json.ts` — machine-readable JSON list of all feeds (for agents/LLMs)
- `src/pages/feeds.opml.ts` — OPML 2.0 bundle (one-click import in any RSS reader)
- `src/lib/feed-registry.ts` — shared `FeedMeta` type + `discoverStaticFeeds()` helper backing the three index endpoints. New RSS endpoint = create the file with a `feedMeta` export, all four indexes update on next build.

### Translations (es, fr, pt)

- **What gets served** (`src/lib/locale-data.ts`, #400, per file since 2026-12-14): each `data-{locale}/` file on its own, while the sha256 that `translation-hashes.json` (version 2) records for it under that locale equals the sha256 of the English file on disk now — it translates exactly today's English. A missing hash, another version, or an English file that changed since → English for that file only, so a past day's partition stays translated while today's partition, kpis and meta wait for the next run. #400's checks still apply on top: a locale meta's `lastUpdated` ≥ English, digests reach the newest English digest date, id-keyed arrays (kpis, event partitions) carry exactly the English ids; a locale file with no English counterpart is never served. `data.ts` hashes the English bytes relative to `process.cwd()` and throws if a loaded file is not there. Real-data tests check the loader against hashes computed independently and that no tracker × locale serves a meta or digest older than the English.
- **How it is produced** (`translate-data.yml` + `scripts/lib/translation-run.ts`, #404): pending files per locale by sha256 of the English source; per-tracker validation of the files a run changed (structure equal to the English except translatable strings, plus the Zod schema); rejected trackers and any edit outside `data-{locale}/` are undone; hashes recorded after validation in `translation-hashes.json` `{version: 2, locales: {<locale>: {lastTranslated, hashes}}}`. The job publishes the trackers that pass and fails (and alerts the ops chat) when any is rejected or pending work published nothing. The prompt sets the variant (es-MX/neutral, fr-FR typography, pt-BR), sentence case, whole datelines, per-locale number formats and a glossary; `lastUpdated` and every non-translatable field (KPI `value` included) stay byte-identical.
- **String table + translation memory** (`scripts/translate/`, 2026-12-14): the model no longer reads or writes data files (a run finished ~3 files while 9,837 were pending per locale). `cli.ts extract` collects the translatable strings of the pending files tier-major across trackers (meta → kpis → newest 10 digests → events ≤ 30 days → timeline → claims/political → other files → older partitions and digests; trackers by activity index within a tier), drops what `i18n/memory/{locale}.json` holds (sha256 of the English string → `{t, d}`; kept out of `trackers/`, where every directory is a tracker), dedupes, splits texts over 1,500 characters into parts (the Read tool cuts lines at 2,000) and cuts 40k-character chunks: three agent sessions × four chunks, each session with `--allowedTools "Read,Write"` and the rules from `scripts/translate/prompt.ts` as a step output, later sessions only while the previous session's quota reading is < 85 %. `cli.ts apply` undoes any model edit under `trackers/`/`i18n/`, rejects empty, English-left (check-translations rules), tag/URL/placeholder-breaking or padded entries, grows the memory, and splices translations into the English text of every pending file the memory fully covers (digests as a newest-first prefix), so every other byte is the English byte; `translation-run.ts validate --also` then validates and records hashes as before, and the memory is committed even when no file completed. Measured 2026-12-14: ~26.7 M English characters (97 k distinct strings) pending per locale, 1.24 M of them in tiers 0-3; ~40 k new characters a day; 480 k per run.
- **What the UI speaks** (#542): `getPreferredLocale()` returns the locale of the page's URL; the browser's language only suggests one (`getSuggestedLocale`, `LocaleSuggestion`). The language switcher navigates to the same view in the next locale; tracker links keep the locale prefix. `BaseLayout`'s `data-i18n` swap follows `<html lang>`, and `Header` renders its labels server-side in the page locale. UI strings go through `t()` (`src/i18n/translations.ts`); Spanish uses a Mexican/neutral register and "tracker" as the one product term. `scripts/check-translations.ts` keeps English out of `data-{es,fr,pt}/`.

### Worker (`push.watchboard.dev`, `worker/`)

Cloudflare Worker, deployed from CI by `deploy-worker.yml`; KV namespace `PUSH_SUBSCRIPTIONS`; cron trigger `*/15 * * * *`. Routes: web push `/subscribe`, `/unsubscribe`, `/preferences`; `/cron` (manual RSS poll, `Authorization: Bearer CRON_SECRET`, 401 otherwise, including while unset); `/health` (read-only, last dispatch attempt per workflow); `/alerts` (GET serves the light scan's latest `alerts.json` from KV; POST stores a newer one behind `ALERTS_SECRET`, refusing older files with 409, #535); `/newsletter/*` (double opt-in: `status`, `subscribe` — 503 while `RESEND_API_KEY` is unset —, `confirm` (GET shows a button, POST confirms once), `cancel`; pending records `nl-pending:<sha256(token)>` with a 48 h TTL; `/send` stays 410 and the legacy `unsubscribe` still removes pre-#409 addresses; `worker/handlers/newsletter.ts`, `worker/lib/resend.ts`). The cron trigger also dispatches the allowlist in `worker/handlers/dispatch.ts` — `light-scan.yml` every slot, `post-social-queue.yml` at 08/13/18/22 UTC — with `GITHUB_DISPATCH_TOKEN` (a fine-grained PAT, Worker secret; not created yet, so the GitHub schedules still carry both). Shared bearer check in `worker/auth.ts`. The old `functions/api/push/` duplicate was deleted (#416).

### MCP server (`mcp/`)

Separate npm package (`npm ci && npm run build && npm start`). Tools: `list_trackers` (`domain`, `status`, `topic`, `sort: name|lastUpdated|activity`), `get_tracker_summary`, `get_tracker_events`, `get_breaking_news` (`limit`, `digestsPerTracker`), `search_events` (partitions newest first across trackers), `get_tracker_kpis`, `get_tracker_claims`. Data access lives in `mcp/lib.ts`; the repo root is found by walking up to the first directory with `trackers/*/tracker.json` (or `WATCHBOARD_ROOT`), and the process exits 1 with the reason when there is none, instead of serving empty data (#420). Every response is compact JSON of at most 50,000 characters; lists come in an envelope `{total, returned, truncated, hint?}` cut between items; errors are JSON with `isError`. `mcp/smoke.ts` starts the real server over stdio (tsx and `dist`) and compares its answers with the files on disk; `mcp-smoke.yml` runs it with the `node:test` unit tests on `mcp/` changes and daily.

### Static Components (`src/components/static/`)

Server-rendered Astro components — zero client-side JS: `Header` (labels rendered in the page locale), `Hero`, `HeroKpiCombo` (live KPIs older than 14 days show "as of {date}", `src/lib/kpi-freshness.ts`), `KpiStrip`, `CasualtyTable`, `EconGrid`, `ClaimsMatrix`, `PoliticalGrid`, `SourceLegend`, `ProvenanceBadge`, `MethodologyContent`, `CorrectionsContent`, `Footer` (links methodology and corrections).

Components accept tracker config as props (navSections, trackerSlug, categories, tabs, etc.) instead of importing hardcoded constants.

### React Islands (`src/components/islands/`)

Client-hydrated interactive components:
- **`TimelineSection.tsx`** — click-to-expand event detail panel
- **`IntelMap.tsx`** — Leaflet map with filter toggles, accepts `categories` prop
- **`MilitaryTabs.tsx`** — tabbed view, accepts `tabs` prop
- **`MetricsDashboard.tsx`** — Salesforce-style ingestion status page with uptime calendar, KPI cards, per-tracker health table, expandable run log, error trend chart; `metrics/ObservabilityPanels.tsx` adds the latency table, audience tiles and the quota strip (#534); `metrics/DeciderShadowPanel.tsx` reads `decider-shadow.json` (decision-model shadow mode: per-day transitions, agreement with the heavy scan, rescued list, promotion gate; "no shadow runs yet" while the file is absent)
- **`CesiumGlobe/`** — 3D globe with missile animations, satellites, earthquakes, cinematic event mode (`useCinematicMode.ts`). Globe is fully parameterized — camera presets, categories, and initial view come from `tracker.json` props, not hardcoded.
- **`BroadcastOverlay.tsx`** — TV news broadcast mode for homepage globe. Lower-third headlines, scrolling ticker, LIVE badge. Auto-cycles through trackers with smooth globe fly-tos. Uses `useBroadcastMode.ts` hook (state machine: idle → transitioning → dwelling). Toggle with `B` key.
- **`MobileStoryCarousel.tsx`** — Instagram Stories-style carousel on mobile homepage. Circle avatar row, auto-advancing story cards (10s), 3-tier image fallback (verified event media → OSM map tile → domain gradient), swipe-up to open tracker. Always present in the SSR HTML (visibility via `.cc-mobile-live-slot` CSS @media); the `enabled` prop suppresses the rAF auto-advance and `localStorage` writes when hidden on desktop.
- **`Onboarding/`** — first-visit guided tour. `OnboardingTour.tsx` (7-step desktop controller), `MobileOnboarding.tsx` (3-step bottom-sheet), `SpotlightStep.tsx` (SVG-mask spotlight + auto-positioned tooltip primitive), `HeroStep.tsx` (fullscreen hero / tier-explainer / closing variants). Triggers from `localStorage.watchboard-tour-{desktop,mobile}-v1` (versioned, with one-shot legacy migration). Replayable via the `?` shortcuts panel on desktop and the ↻ button on the mobile carousel.
- **`FreshnessBadge.tsx`** — "Updated Xh ago" pill with tier-colored staleness states (green < `freshHours`, neutral, amber ≥ `staleHours` with explicit "— Data may be outdated" copy). SSR-safe: emits the static date string before hydration so server and first client render match (avoids React #418). Ticks every 60 s post-mount. Locale-aware "unknown" copy for en/es/fr/pt. Mounted from `Header.astro` (page-wide indicator using `meta.lastUpdated`) and `TriageLogBoard.tsx` (audit page, label "Last scan:" with tighter 1 h fresh / 6 h stale thresholds since the light scan runs every 15 min). Class hooks `.freshness-indicator`/`.fresh`/`.stale` are styled in `src/styles/global.css:220` — reuse those classes for any new mount of this component.
- **Accessibility (#536)** — one motion preference (`src/lib/motion.ts`, `shared/useMotionPreference.ts`): `prefers-reduced-motion`, overridable by the visible `shared/MotionToggle.tsx` pause/play button (persisted in `localStorage`; `html[data-motion="still"]` stops CSS animations), stops globe auto-rotation, rings and arcs, the broadcast auto-cycle, the ticker scroll and story/image auto-advance, and turns fly-tos into jumps. Dialogs: the tour's first step is a non-modal invitation; the steps after it are one modal with a Tab trap (only the topmost modal handles Tab), the page behind `inert` (`src/lib/dialog-a11y.ts`, `Onboarding/useFocusTrap.ts`). The alerts and dossier panels move focus to their heading on open and back to the opener on close (`shared/usePanelFocus.ts`); the dossier opens from the keyboard (Enter on a GEO-view country or a focused tracker map). e2e: `a11y-tour`, `a11y-panels`, `reduced-motion`. **#550** fixed the feed's nested-interactive rows, contrast, accessible names and 24 px targets, and added an axe gate: `e2e/a11y-axe.spec.ts` (`@axe-core/playwright`, WCAG 2.2 AA, 12 page/viewport pairs) fails only on `rule|selector` signatures missing from `e2e/a11y-baseline.json` (regenerate with `AXE_UPDATE_BASELINE=1`); `tests/axe-baseline.test.ts` keeps the fixed rules out of the baseline. Keyboard checks axe cannot see live in `e2e/a11y-keyboard.spec.ts`.
- **`shared/LocaleSuggestion.tsx`** — "Ver en español"-style link on unprefixed pages when the browser's language differs; the UI language itself comes from the URL (see "Translations").
- **`TriageLogBoard.tsx`** — `/breaking-news-audit/` page. Fetches `public/_hourly/triage-log.json` at runtime; filter chips by decision (update / new_tracker / defer / discard), scan type (light / heavy), and minimum confidence score. Each entry expands to show full reason text + source. Displays a `FreshnessBadge` showing "Last scan: X ago" derived from the most recent entry timestamp (or `lastPruned` as fallback when the log is empty).

### Nightly Update Pipeline

Three-phase matrix pipeline in `.github/workflows/update-data.yml`:

**Phase 1 — Resolve:**
- Finds eligible trackers (`updateIntervalDays` / `ai.updatePolicy` vs `lastRun`; active only)
- **Quota guard** (`scripts/metrics/quota.ts`, #534): a 3-turn probe reads `rate_limit_event` from claude-code-action's execution file; ≥ 0.85 of the Max window alerts the ops chat, ≥ 0.95 or a rejected session drops trackers whose cadence is ≥ 7 days
- `scripts/generate-sibling-brief.ts` — related trackers for the prompt: typed `related` links first (written by `scripts/ontology/suggest-related.ts` from shared articles, ON-02 #564; audit `ontology/related-audit.json`, rejections `ontology/related-overrides.json`, `--revert`; also shown as "Related trackers" on the dashboard), then `ai.relatedTrackers`, then keyword overlap in `searchContext`; unknown slugs are dropped. Outputs `/tmp/sibling-brief.json` with each sibling's relation
- `scripts/generate-review-manifest.ts` — per-tracker event gap detection. Window: `min(max(days_since_last_run, 7), 30)`. Outputs `trackers/{slug}/data/review-manifest.json` (gitignored)

**Phase 2 — Update (matrix):**
- 1 job per tracker, max 5 concurrent, 40 turns each
- The prompt (rewritten in #533) works in steps: context (sibling brief, review manifest, the fixed tier table from `src/lib/source-tiers.ts` embedded via a step output), a **research minimum** of ≥ 6 dated WebSearch queries and ≥ 3 WebFetch reads before it may conclude nothing happened, events filed under the day they happened, a mandatory KPI pass on live trackers (value ≤ 80 chars, `lastUpdated` set on re-verification), then other sections. The high-impact sourcing bar is stated; `lastUpdated`, `dayCount` and `dateline` stay the workflow's
- `--json-schema` makes the closing report structured (searches, fetches, eventIds, KPIs, sections, `quietReason`). `scripts/nightly-run-report.ts` checks it against git and the tool calls counted in the execution log, and writes the sections really changed to `update-log.json`
- A matrix job whose own session was rejected for quota fails, so "Stamp update-log" (`settle-run-meta.ts`) does not fake freshness
- Uploads changed `trackers/{slug}/data/` as artifact

**Phase 3 — Finalize:**
- Downloads all tracker artifacts, applies to working tree
- Validates JSON syntax, normalises event enums (`scripts/normalize-event-enums.ts`, events and timeline eras), marks unverified high-impact events (`scripts/mark-unverified-events.ts`), then Zod (captures errors as structured JSON)
- Non-blocking checks: translation freshness, source tiers (`check-source-tiers.ts`), `lint-new-events.ts` on the events the run added, media fingerprints
- Writes the per-tracker run reports and their medians to the step summary, warning below the research targets
- **Fix agent** (1 retry): if Zod fails, dispatches lightweight Claude Code agent with 15 turns to fix schema errors using a pattern library (type coercions, invalid enums, missing fields)
- Re-validates after fix
- **Build gate**: runs `npm run build` before commit to catch runtime errors Zod misses
- Backfills missing digests, stamps provenance, dedupes event ids, commits data (if valid)
- **Metrics collection** (runs always): writes this run's JSON to `public/_metrics/runs/` (with the research aggregate), then `scripts/metrics/metrics-index.ts` rebuilds `public/_metrics/index.json` and prunes > 90 days
- Social queue (below), quota record (`public/_metrics/quota.json`), metrics commit (separate commit, runs always)

### Breaking-news pipeline (ADR-0004)

Two workflows, **one writer per file** in `public/_hourly/` (`tests/ci/scan-pipeline.test.ts` parses every workflow's `git add`/`git rm` and fails on a second writer):

| file | writer |
|---|---|
| `state.json` (`seen`, `alerted`, `gdacsSeeded`, `telegramFailed`), `pending-candidates.json`, `triage-log.json` + weekly `triage-log-YYYY-Www.json`, `alerts.json`, `gdacs.json` | `light-scan.yml` |
| `heavy-state.json` (`lastHeavyScan`, its own `seen`), `heavy-triage.json` | `hourly-scan.yml` (job `scan`) |
| `telegram-sent.json` | `telegram-notify.yml` |

**Light scan** (`light-scan.yml` → `scripts/hourly-light-scan.ts`, every 15 min, no LLM):
- Triggered by the Worker scheduler (`worker/handlers/dispatch.ts`, #416: a 15-min cron trigger calls `workflow_dispatch` with `GITHUB_DISPATCH_TOKEN`; without it — the case today — it warns and does nothing). GitHub's `schedule:` at `7,22,37,52` is the fallback, behind a `guard` job that skips a schedule run when a dispatch run started in the last 15 min
- Polls a curated RSS subset (`tracker-feeds.ts`), Bluesky and Telegram (`realtime-sources.ts`) and GDACS. Every candidate carries the item's own publication date; undated items and items older than `MAX_ITEM_AGE_HOURS` (24) are dropped, pinned and reposted Bluesky posts skipped, and every fetch runs under a 15 s `withTimeout` (#401)
- Scores with `keyword-match.ts` (`scoreCandidate`, `routeCandidate`, #543): a tracker's own entity names (from its slug, demonyms, other-language names) are anchors; anchor plus an event word or another hit is substance; sibling codes veto (MH370 scores zero for mh17); explainers, videos, live blogs and questions are scaled under the alert threshold; diacritics fold. `tests/scan-scoring.test.ts` replays 262 hand-labelled candidates and fails below the measured precision/recall floors
- ≥ `HIGH_THRESHOLD` (0.85) with substance → a **public alert**, but only from a tier 1-2 publisher or with two independent tier ≤ 3 publishers on the same story in this scan or the queue (`scripts/lib/alert-format.ts`, #538); otherwise queued without alerting. The alert has one language (2026-12-15): an English headline gets English labels and goes only to the English channels; a Spanish headline (`guessAlertLang`, e.g. google-news-mx) gets Spanish labels ("Alerta automática, sin verificar · medio (tier N) · fuente"), the `/es/` tracker page and `langs: ['es']`, and goes only to the SEPARATE Spanish channels (`TELEGRAM_CHANNEL_ID_ES`, `BLUESKY_HANDLE_ES`/`_PASSWORD_ES`; `alertRoute`, `scripts/lib/spanish-channels.ts`) — without them it is queued only, never sent to the English channel. The text is the tracker's emoji and the cleaned headline (`cleanHeadline`: no outlet suffix, short link, "JUST IN -", hashtags or "Follow @…"), one context line from the tracker's own data when there is one (`pickAlertContext`: a KPI sharing a word with the headline, with its as-of date, else the newest event of 14 days not marked unverified), the tracker link (Telegram: HTML with the preview pinned to the tracker; Bluesky: a link card with the OG image re-encoded under 1 MB) and last "Automated alert, not yet verified · publisher (tier N) · source"; to fit, the context goes before the headline is shortened, by whole sentences then whole words. It goes to Telegram, then to Bluesky through `createPostOnce()` (`scripts/lib/bsky-retry.ts`: rkey chosen before the first attempt, so a lost response never double-posts). Cap (6/day) and 12 h topic cooldown read `state.alerted` and govern both channels of a language, counted per language channel (`alertLimits`; entries carry `lang: 'es'`); the Spanish context line comes only from a served Spanish KPI translation
- ≥ `MODERATE_THRESHOLD` (0.25) → queued in `pending-candidates.json`; below → discarded to the triage log. Entries expire after `PRUNE_HOURS` (48)
- Writes `alerts.json` (`buildAlertsFile()`, last 72 h, ≤ 60 entries) and **POSTs it to the Worker** (`scripts/ci/publish-alerts.ts`, `Authorization: Bearer ALERTS_SECRET`; no secret = warning and no-op), which serves it live at `push.watchboard.dev/alerts` with ETag, a 60 s cache and 503 once 2 h stale (#535). `deploy.yml` ignores `public/_hourly/**`, so the committed copy reached the site a median 200 min late
- Folds `heavy-triage.json` into the triage log (deduped, main window only), prunes weekly partitions to `ARCHIVE_RETENTION_WEEKS` (8) and stages the deletions (#411, #539)
- After its state commit, `scripts/ci/heavy-dispatch.ts dispatch` starts the heavy scan when something waits in the queue, no heavy run is queued or running, fewer than `MAX_DISPATCHES_PER_24H` (10) were dispatched in 24 h, and 60 min (a candidate ≥ 0.85) or 180 min have passed since the last attempt (#547)

**Heavy scan** (`hourly-scan.yml`):
- `guard` job (`heavy-dispatch.ts guard`, reads `lastHeavyScan` from `main`): a manual dispatch always runs, a light-scan dispatch is skipped within 60 min of the last heavy poll, a schedule run within 180 min. The `schedule:` (`23 */6 * * *`) is only the fallback. Concurrency `hourly-scan`, never cancelled
- `scan` job (checks out `main`): `scripts/hourly-scan.ts` polls its own sources plus the pending queue (pending first, window `max(lastHeavyScan − 30 min, now − 24 h)`, ≤ 80 candidates, #410) and reports every source attempted / ok / failed / skipped with a `::warning::` on failures (#539). The triage agent runs with `--allowedTools Read,Write` and a catalog from `scripts/ci/hourly-triage-context.ts`; `scripts/ci/parse-triage-plan.ts` drops any slug that is not kebab-case, any update to a non-active tracker and any `new_tracker` that would overwrite one. `scripts/record-heavy-triage.ts` writes one decision per candidate to `heavy-triage.json`; the job commits that and `heavy-state.json`, and fails if either was not staged
- `act` matrix (one job per tracker, `Read,Write,Edit,Glob,Grep,WebFetch`, no shell): the prompt embeds the tier table, resolves aggregator links or rates them tier 4, verifies date (stops on items older than 72 h), source and duplicates in the last three day files, applies the high-impact bar, and may return `skipReason` (then no digest and no update-log stamp). Lints new events, writes the `source: 'breaking'` digest with `provenance.pipeline: 'hourly-scan'`, its own metrics run file, dedupes ids and pushes with `scripts/ci/hourly-push.sh` (rebase + `resolve-rebase-conflicts.sh` structural JSON unions, jittered retries). It never stages `public/_hourly/` or `public/_metrics/index.json`
- **Decision-model prefilter** (phase 2 of `docs/proposals/decision-models.md`): with ≥ 3 candidates (and unless the repo variable `DECIDER_PREFILTER` is `off`) the `scan` job serves the model with `decider-serve` and runs `scripts/decider/prefilter.ts` before the AI triage. It re-routes with policy B only the keyword-queued candidates the light scan did not alert (`scripts/decider/prefilter-plan.ts`; a keyword alert, a light alert, a keyword discard and model-says-breaking-but-no-tracker — a possible new tracker — are never dropped). The gate `src/lib/decider-gate.ts` reads `public/_metrics/decider-shadow.json`: open only with ≥ 7 days of heavy-scan comparisons, policy B ≥ 15 pp more agreement than the keywords, and < 5 % of ≥ 30 measured drops used by the heavy scan, on the same model and revision. Closed: it only lists what it would drop in the step summary. Open: drops them from `/tmp/hourly-candidates.json` and records each in `heavy-triage.json` as `discard`, reason "decision-model prefilter (gate open)"; the AI triage is skipped only if nothing is left. Fail-open: serve failure, any model call failed after retries, a 360 s budget (`DECIDER_PREFILTER_BUDGET_S`) or any error leaves the file untouched; every decider step is `continue-on-error` with a time cap, and the job timeout is 30 min
- **New trackers are drafts** (#540): a `new_tracker` is created with `status: "draft"` (`scripts/ci/draft-tracker.ts` forces it, adds the default `updatePolicy` and validates `tracker.json` against `TrackerConfigSchema`), and after the push an issue asks the owner to approve it (status → active, then dispatch `deploy.yml`). Seeding is dispatched after the tracker is on `main`
- **New trackers go to the story queue**: a kept `new_tracker` decision is logged in `heavy-triage.json` and never reaches the act matrix (`actMatrix` in `scripts/lib/triage-plan.ts`), so the heavy scan creates no tracker and seeds nothing; the story queue (see "Tracker lifecycle") folds it, offers it as a draft within the weekly budget, or lets it expire. The matrix's `new_tracker` steps (draft-tracker `mark`/`issue`, seed) are unreachable until `hourly-scan.yml` drops them. Drafts (#540) are created by `init-tracker.yml` with `draft=true` and approved with `approve-tracker.yml`
- `trigger-deploy` dispatches `deploy.yml` when the last commits are hourly ones; `metrics-index` rebuilds the metrics index once; `notify-failure` alerts the ops chat

**Telegram channel** (`telegram-notify.yml`, #415): runs after every heavy scan that ended success or failure and posts what the act jobs committed — `source: 'breaking'` digests with `provenance.pipeline` `hourly-scan` or `local-hourly` from the last 12 h not yet in `telegram-sent.json` (`scripts/lib/telegram-updates.ts`), ≤ 3 per run and 10 per day (the rest recorded as capped; over the cap, ranked by the event's source tier, tracker activity and recency, with a penalty for a tracker posted in the last 12 h, instead of arrival order). Each post: domain emoji + `shortName`, the summary, the event's sources with their tier from the fixed table (and "marked unverified" when it is), at most 2 KPIs the update is about or that moved this week, each with its as-of date (none rather than unrelated ones), the tracker card as photo, a `utm_source=telegram` link to the event page — once a HEAD shows it deployed, else the tracker page — and the AI label last; no hashtags. The event comes from the digest's `eventIds` (written since 2026-12 by `scripts/ci/write-breaking-digest.ts` / `local-hourly.ts` via `scripts/lib/breaking-digest.ts`, ids checked against the event files) or, for older digests, a title-word match on events of that date. Labelled a tracker update, not BREAKING (that is the light scan's unverified alert). Each send is classified sent / rejected / unknown and logged immediately; unknown is never retried; failures alert the ops chat and turn the job red. **Spanish channel** (2026-12-15): the same run posts to the SEPARATE `TELEGRAM_CHANNEL_ID_ES` the updates whose digest carries `summaryEs` — one Spanish sentence the act agent writes in the same call, asked for only while that secret exists (`hourly-scan.yml` step "Spanish summary wanted"), kept by `write-breaking-digest.ts` only if `checkSpanishSummary` accepts it (reads as Spanish, no figure the English summary lacks). Same layout and caps, Spanish labels, KPI lines only from a served `data-es/kpis.json`, the event page marked "(en inglés)" or `/es/<slug>/`, `utm_source=telegram_es`, own log `public/_hourly/telegram-sent-es.json`. Without the secret: a `::warning::`, nothing sent; Spanish never reaches the English channel nor English the Spanish one.

`scripts/local-hourly.ts` is the manual, Bedrock-backed equivalent of the heavy scan for a developer machine; it stages only the heavy scan's two files.

### Ingestion Metrics (`public/_metrics/`)

Served as static assets from GitHub Pages:
- `public/_metrics/runs/*.json` — one file per run: the nightly's `YYYY-MM-DDTHH-MM-SSZ.json` (validation errors, fix agent result, per-tracker inventory, research aggregate) and one per hourly act job, `YYYY-MM-DDTHH-MM-SSZ-<slug>.json`
- `public/_metrics/index.json` — array of `{file, timestamp, status, trackerCount, errorCount, pipeline}`, 90-day retention. **One writer per workflow**: `scripts/metrics/metrics-index.ts` folds every run file not yet listed into it and deletes entries and run files past retention. The hourly act matrix writes only its own run files and a `metrics-index` job after the matrix runs the script once; the nightly finalize runs it after writing its run file. Each act job rewriting the index used to cause ~70% of the matrix's push conflicts (H-05; `tests/ci/metrics-index-writers.test.ts`)
- `latency.json` (`src/lib/latency.ts` + `scripts/metrics/latency-ledger.ts`) — per item `publishedAt / firstSeenAt / alertedAt / committedAt / liveAt` from the triage log, alert state, tracker event commits and deploy runs; p50/p90 per stage over 7 days and the lead against the first tier 1-2 source
- `audience.json` + `github-traffic.json` (`scripts/metrics/audience.ts`) — daily series of Telegram members, Bluesky followers, GitHub stars/views, `/vote`, PostHog visitors; archives GitHub's 14-day traffic (`TRAFFIC_TOKEN`) and fills `utmClicks` from PostHog. Missing credentials are warnings and nulls
- `quota.json` — the night's worst Max-window reading
- `social-engagement.json` (`scripts/metrics/social-engagement.ts`, schema `SocialEngagementFileSchema`) — posts and likes/reposts/replies/quotes per channel × kind of post × ISO week, best/worst post per week. Bluesky from the public author feed (no key), each post classified by queue URI → own thread (folded into its root) → video records → light-scan alert (triage log URL, `utm_medium=alert`, label line) → `utm_medium` → reply/other; Telegram counts messages sent (no per-message stats for a bot), with "not recorded" before a send record began. A failed fetch keeps yesterday's file. On Mondays `metrics-daily.yml` sends last week's summary to the private ops chat; `/metrics/` shows it in `metrics/SocialEngagementPanel.tsx`
- `metrics-daily.yml` writes `latency.json`, `audience.json`, `github-traffic.json` and `social-engagement.json`

Metrics page at `/metrics/` (`src/components/islands/MetricsDashboard.tsx`) fetches these at runtime — no build dependency, so metrics from runs after the last deploy are still visible.

### Social Command Center (`/social/`)

AI-drafted social posting with a deterministic judge: Bluesky publishes by rules (nothing waits for a human, owner decision O5, 2026-12-15), X keeps its human gate. A SEPARATE Spanish Bluesky account (`bluesky_es`, 2026-12-15) posts only `lang: 'es'` entries; the English account and X never do.

**Architecture:**
- `social-config.json` — all config (budget, scheduling, judge thresholds, hashtags, languages)
- `scripts/generate-social-queue.ts` — reads tracker digests + budget + history, builds the LLM prompt (`--dry-run` → `public/_social/prompt-latest.txt`; hollow digests — no news section changed, or "no new events" with only KPIs — are left out; the last 7 days of English posts are shown so the model neither repeats nor quietly lowers a figure; each recent event comes with its exact event-page link), and `--postprocess` judges the model's `raw-queue.json` and merges it into the day's queue (an event link that is not one of the tracker's last week of event pages becomes the dashboard link)
- `scripts/lib/social-judge.ts` — the judge is rules, not the model (#460): every figure in a post must appear in the tracker's data or the post goes to REVIEW; unknown tracker or off-site link is REVIEW; disallowed language or type, over 280 characters, or a first sentence Bluesky cannot show whole, is KILL. `contested` posts also need two attributed clauses on what Bluesky will show and no adjudicating word ("actually", "false", "debunked"…) the tracker data does not use. The model's self-assessment can only make the outcome stricter; a status written by the model is ignored. `decideStatus`: PUBLISH → `auto_approved` (contested, stale_data, escalation, cross_tracker with `approval: 'rules'`, Bluesky only); REVIEW/HOLD → `dropped`, KILL → `rejected`, non-English → `dropped`, each with `dropReason` — nothing is left in `pending_review`. `capContestedPerDay` (one a day), `settlePending` (closes older pending/held entries at post time) and `blueskyPostGate` (English only, contested cap, `findInconsistency`: a count lower than the same count in the tracker's posts of the last 7 days, within 20 % and unexplained, or a post whose figures all repeat one recent post, is dropped) live here too
- `scripts/post-social-queue.ts` (X) and `scripts/bluesky-post.ts` — both read yesterday's and today's queues and post anything up to 26 h overdue, oldest first, saving each entry to its own file (missed slots are caught up, #460); `utm_source` per platform on the stored bare link. Bluesky: at most one post per 45 min (`BLUESKY_MIN_GAP_MS`, from `postedTo` and `history.json`; the rest wait for the next slot, and one older than the 26 h window is closed with `droppedOn.bluesky`), `langs: ['en']`, text fitted by dropping whole sentences (never cut mid-word), and the entry's own link shown — the event page when there is one — with a link facet carrying the UTM URL
- Spanish account (`scripts/lib/spanish-channels.ts`): with `SOCIAL_ES_ENABLED=true` (`update-data.yml` sets it when `BLUESKY_HANDLE_ES` and `BLUESKY_PASSWORD_ES` exist) the prompt asks for Spanish versions of at most `spanish.maxPerDay` (4) entries, LatAm trackers first (`social-config.json` → `spanish.priorityTrackers`), same figures; the same judge (`JudgeContext.spanish`), dashboard links → `/es/<slug>/`, `capLanguagePerDay`, contested cap and `findInconsistency` per account (Spanish separators read). `bluesky-post.ts --account es` (step in `post-social-queue.yml`) posts them with `langs: ['es']`, `utm_source=bluesky_es`, `history.json` `platform: 'bluesky_es'`, its own 45-min spacing; without the secrets it warns and touches nothing. Without the account, an `es` entry is dropped with `NO_SPANISH_ACCOUNT_REASON`
- `scripts/lib/social-budget.ts` — `public/_social/budget.json` is X's ($1/month, $0.01 text / $0.02 with image); Bluesky keeps its own uncapped counter
- `scripts/lib/social-disclosure.ts` — the AI label (`src/lib/ai-disclosure.ts`, #548): Bluesky posts reserve the short label, X posts and thread tails get it only when the post still fits 280
- `scripts/social-types.ts` — shared types and utilities
- `public/_social/queue-YYYY-MM-DD.json` — daily queue with judge assessments; `history.json` — posted archive with IDs and UTM click data
- `src/components/islands/SocialCommandCenter.tsx` — `/social/` (`noindex`): queue viewer, X preview, judge panel, batch approve. Each action reads `queue-<date on screen>.json` from the contents API, changes only the entries it names and PUTs with that sha, re-reading on 409 (`src/lib/social-queue-patch.ts`); only yesterday's and today's files are writable. Only a fine-grained token that can write the repo is accepted (classic `ghp_` tokens are refused)

**Tweet types:** digest, breaking, thread, data_viz, contested, stale_data, escalation, cross_tracker (`hot_take` and `meme` were removed after the April 2026 X suspension for "inauthentic behavior"; the last four are approved by rules for Bluesky only — X posts them only after a human approves them in `/social/`, which sets `approval: 'manual'`)
**Voices:** analyst only (one register per account, same reason)
**Languages:** en on the English account and X (`social-config.json` `languages`, owner decision 2026-12-14: the audience came for English); es only on the separate Spanish account (2026-12-15); fr/pt were dropped earlier for X
**Hashtags:** 2 max per tweet (1 topic + #Watchboard), threads last tweet only
**Scheduling:** hourly 07:13–23:13 UTC via `.github/workflows/post-social-queue.yml`, so the 45-minute spacing between Bluesky queue posts does not cap them at four a day (the Worker scheduler still dispatches the old 08/13/18/22 slots once `GITHUB_DISPATCH_TOKEN` exists, #416). Bluesky always; X only while the repo variable `X_POSTING_ENABLED` is `true`, and then only entries a human approved in `/social/` until `X_ALLOW_AUTO_APPROVED` is also `true` (#235). Per-platform state (`postedTo`, `approval`) in `scripts/lib/social-due.ts` lets both posters share one queue without starving each other; approving an entry one platform already posted records the approval without un-posting it
**Images:** an entry's `image` URL if it has one. `scripts/generate-stat-card.ts` (satori + resvg stat card PNG) is a manual CLI: no workflow calls it and nothing writes `image` from it

**Workflows:**
- `update-data.yml` finalize phase: `generate-social-queue.ts --dry-run` writes `prompt-latest.txt`, a `claude-code-action` step (`--allowedTools "Read,Write,Edit"`) writes `raw-queue.json`, and `generate-social-queue.ts --postprocess` judges and **merges** into `queue-YYYY-MM-DD.json` by id. A missing or invalid raw file alerts the private ops chat. `scripts/reslot-social-queue.ts` then moves past-due `publishAt` values to the future, spaced 3 h from the moment the queue is written, and hands entries landing after midnight to the next day's queue file
- `post-social-queue.yml` runs hourly: `bluesky-post.ts`, `bluesky-post.ts --account es` (the Spanish account; a warning until its secrets exist), then `post-social-queue.ts` (X) behind the `X_POSTING_ENABLED` gate (`true` on 18 Oct 2026, `false` again from 9 Dec 2026, decision D2: queues are still generated and judged as history, `scripts/social-proposal-history.ts` summarises them)
- `scripts/notify-social-proposals.ts` announces every entry waiting on a human for X (`pending_review`, `held`, and `approval: 'rules'` entries X has not posted) in the **private ops chat** — type, tracker, judge verdict and comment, fact-check summary, slot, tracker link, `/social/` link. Runs after the nightly writes the queue and at each posting slot; `public/_social/notified-proposals.json` stops it repeating itself, and a failed send is not recorded so the next run retries. Without it `X_POSTING_ENABLED=true` publishes nothing, because the X poster only sends what a human approved. Announces nothing unless `X_POSTING_ENABLED` is `true`
- `weekly-digest.yml` builds a thread from non-hollow digests (`scripts/generate-weekly-thread.ts`, `scripts/lib/social-weekly.ts`), auto-approved with a template judge, and appends it to the same day's queue file (merge, not overwrite — Sundays share the file with the nightly), so Bluesky posts it on the next slot

### Utilities (`src/lib/`)

- `tracker-config.ts` — TrackerConfigSchema + types
- `view-state.ts` — `encodeViewState` / `decodeViewState` / `mergeIntoUrl` / `createViewStateWriter`: the one URL format for shareable views (`lat, lon, alt|zoom, heading, pitch, layers, event, date, tracker`). Each island reads it on mount and writes it debounced with `replaceState`; see ADR-0001. Share button: `islands/shared/ShareViewButton.tsx`; `S` copies the link on globe and homepage.
- `live-source.ts` — the one cache in front of every live feed: TTL, in-flight dedupe, stale-on-error (last good data kept and reported as `stale` / `rate-limited`), empty payload = failed refresh, 60 s retry after failure, 30/60/120 s after 429, `MAX_ENTRIES` eviction. Pure (clock and fetch injectable); `use-live-source.ts` adds the React polling loop, the `visibilitychange` pause and abort-on-unmount. Every globe/map hook that fetches goes through `useLiveSource` and exposes `{status, updatedAt, error}`; a hook that swallows a failure is a bug (see `docs/silent-failure-patterns.md`).
- `flights-source.ts` / `geo-sources.ts` — shared parsers and URL builders (OpenSky, USGS, Open-Meteo) plus bbox helpers; the globe derives its bbox from the camera (`computeViewRectangle`, quantised to 1°) and the 2D map from the tracker's `map.bounds`. Nothing is hard-coded to the Middle East any more.
- `snapshots.ts` — loads `src/data/snapshots/{nfz,gps-jamming,blackouts}.json` (Zod-validated, `_provenance` with `snapshotDate` and `scope`) for both Cesium and Leaflet; these are curated March-2026 overlays scoped to `iran-conflict`, shown with their date and never as live.
- E5 layers — `deepstate.ts` (DeepStateMAP frontline parser, polygons only, Zod + 2 MB cap; layer gated by `PUBLIC_ENABLE_DEEPSTATE` until `docs/licenses/deepstate.md` records permission), `scripts/lib/gdacs.ts` (GDACS RSS → `public/_hourly/gdacs.json` written by the light scan, Orange/Red of the last 7 days; alerts also enter the pipeline as geo-tagged `feedOrigin: 'gdacs'` candidates, first run seeds `state.seen` without alerting), `geo-layer-schema.ts` + `scripts/geo/refresh-layers.ts` (provenance-stamped static GeoJSON under `public/geo/layers/`: nuclear plants from Wikidata, TeleGeography cables, curated chokepoints; `--check` validates). Trackers opt in with `map.liveLayers` / `map.staticLayers`; renderers in `CesiumGlobe/useGeoLayers.ts` and `GeoLayersLeaflet.tsx`; `/sources/` lists everything from the registries. License records: `docs/licenses/`.
- `dossier.ts` + `rate-limiter.ts` — the click dossier (plan E4): right-click / long-press on the globe (`useConflictData` RIGHT_CLICK + touch long-press), the 2D map (Leaflet `contextmenu`) or the homepage globe (`onGlobeRightClick`; a country polygon click also opens it without geocoding). `buildDossier()` composes Nominatim reverse geocoding (1 req/s limiter, 0.1° cell cache 24 h in sessionStorage), Wikidata SPARQL country facts (7 d cache in localStorage), `trackersForCountry()` and `eventsNear()` over `src/pages/api/geo-index.json.ts` (every non-draft tracker + 20 map points each). Every provider failure is isolated and named in `degraded`; the panel (`islands/shared/DossierPanel.tsx`, hook `useDossier.ts`) never hides. Live tests: `tests/live/dossier.live.test.ts`.
  A country-polygon click passes `countryCode` and never spends a Nominatim request (the code the reader clicked is never overridden by a bbox centroid); free clicks geocode at zoom 10 (city level). Wikidata goes through its own 1 req/s limiter and rows are merged field-by-field (several OPTIONALs multiply rows). The English Wikipedia REST summary supplies `extract`; `degraded` names `geocode` | `facts` | `extract`. The dossier and the alerts panel are mutually exclusive sheets.
- `alert-severity.ts` / `alerts-file.ts` — severity (`critical|high|elevated|low`) from the light-scan score plus source tier (no invented "assessment" text), and `buildAlertsFile()` which the light scan runs every 15 min to write `public/_hourly/alerts.json` (actionable decisions of the last 72 h, ≤ 60 entries, ≤ 60 KB). Read by `islands/shared/useAlerts.ts` — the Worker's live copy first on the production origin, the static file as fallback (`src/lib/alerts-source.ts`, #535) — → `CommandCenter/AlertsPanel.tsx` (homepage, `A` shortcut, click flies to the tracker, USGS M≥4.5 tab) and by the tracker page's mobile FEED tab. `light-scan.yml` fails if the file was not staged.
- `islands/shared/SourceStatusChip.tsx` — per-layer status chip and the collapsible "degraded sources" summary mounted in `CesiumHud`, `CesiumControls` and `MapLayerToggles` (BL-020).
- `live-source.ts` — shared stale-on-error cache behind every live layer (`fetchLiveSource`, `useLiveSource`). The TTL belongs to the cache entry, not to the caller: two surfaces sharing a key must pass the same `ttlMs` (dev warns otherwise), so hooks import the layer's constant (`FLIGHTS_TTL_MS` from `flights-source.ts`) instead of re-declaring it. Consecutive 429s back off 30/60/120 s on their own counter; the 200-entry cap is a hard invariant. An empty payload counts as a failed refresh by default; layers where "nothing here" is real data (flights over an empty bbox) pass `isEmpty: () => false`. Flights poll at `pollIntervalForBbox()` (30 s × OpenSky credit tier, so a theatre-wide view polls every 2 min and a day of viewing stays inside the 400-credit anonymous quota).
- `live-layers.ts` — `LIVE_LAYERS` registry (Zod `LiveLayerSpecSchema`): every external globe/map layer with kind (`feed` | `snapshot`), URL, TTL, CORS mode, license and tracker `scope`. `live-layers.test.ts` fails CI if a feed host is missing from `connect-src` in `BaseLayout.astro` or `public/_headers` (parser in `scripts/lib/csp-hosts.ts`). Rationale: `docs/adr/0002-live-layer-registry.md`.
- `csp-report.ts` — CSP violation reporting. `report-uri`/`report-to` are ignored in a `<meta>` element and Pages serves no CSP header, so violations are caught in-page and sent to PostHog as `csp_violation` (normalised, deduped, ≤ 10 per page load, query strings stripped, browser-extension noise dropped). The listener itself is a minimal inline buffer at the top of `BaseLayout.astro` — parse-time inline-script refusals happen before any module script runs, and PostHog initialises inside `requestIdleCallback`, so events are buffered until a sink exists. This is what makes a hash mismatch visible: once `csp-hashes.ts` pins each inline script, an inline script edited after the hashes are computed is silently refused by the browser and nothing in CI notices (#241).
- `feed-buckets.ts` — the sidebar feed order, shared by `FeedList` (what renders) and `flatSlugs` (what arrow keys walk). OPS + Relevance: followed → the first `INTEREST_BAND_MAX` (6) declared-interest matches *in relevance order* under a "Your interests" label → recent (≤ 48 h, `OLDER_THRESHOLD_MS`) → older (dimmed, also inside the band). Relevance is not freshness (activity and breaking outweigh recency), so a stale active match can hold a band slot while a fresh quiet match stays in `recent`; that is by design and pinned by a unit test. No interests, or a non-empty search, = the pre-v2 layout exactly (tested against a literal copy). Activity is flat, DOMAIN groups by domain; neither has a band. The one-time sidebar nudge (mobile visitors, and desktop visitors who finished the tour, while no interests are set) is `shouldShowInterestsNudge` in `onboarding.ts` (feature key `'interests'`, never a `COACH_HINTS` entry); with the sidebar collapsed it shows as a dot on the rail's expand button, and its Pick button switches to OPS + Relevance.
- `tracker-registry.ts` — discovers and loads tracker configs
- `data.ts` — `loadTrackerData(slug, eraLabel?, locale?)` parameterized data loader
- `source-tiers.ts` — the one fixed outlet-to-tier table (#419): tier 1 only for an allowlist of official domains; aggregators (Google News, Yahoo, MSN, AllAfrica…), social and wiki domains fixed at tier 4; listed outlets capped at 2, institutional at 3. `renderTierTableForPrompt()` gives every prompt the same text (`check-source-tiers.ts --print-table`), so prompts and linters cannot drift apart
- `ai-disclosure.ts` — the one AI label line ("AI-generated summary from cited sources · Methodology" / Spanish) and its short form (#548), used by `ProvenanceBadge`, every RSS item and channel (`rss/light-scan.xml` says "automated, unverified" for keyword-scored items), the `disclaimer` object first in every `public/api/v1` file, video captions, the Telegram tracker update and the social queue
- `seo.ts` / `seo-index.ts` — per-locale canonical (the page's own URL with its locale prefix) and the full hreflang set (en, es, fr, pt, x-default) on home and dashboards; English-only pages emit no hreflang pair (#531). A tracker is *thin* with fewer than 10 events, or if live, not archived and without an event in 90 days: its pages get `noindex, follow` and drop out of the sitemap. The sitemap's `lastmod` is the latest day-precise event a page shows, and `serialize` never throws (the integration answers a throw by writing no sitemap)
- `locale-data.ts` — when a `data-{locale}/` file may be served (see "Translations")
- `map-utils.ts` — `geoToSVG()`, `MAP_CATEGORIES`, `generateSparkline()`
- `tier-utils.ts` — `tierClass()`, `tierLabel()`, `contestedBadge()`
- `constants.ts` — `NAV_SECTIONS`, `MIL_TABS` (loaded from default tracker config)
- `timeline-utils.ts` — `flattenTimelineEvents()`, `resolveEventDate()` (supports "Mon DD, YYYY" and "Mon DD" formats)
- `cesium-config.ts` — `configureCesium()`, `CameraPreset` type, `CameraPresetsMap` type (presets come from tracker.json, not hardcoded)
- `onboarding.ts` — tour persistence (`getTourState`, `markTourComplete`, `resetTour`, `isTourCompleted`) backed by versioned localStorage keys + one-shot legacy migration. Also keeps the older `COACH_HINTS` queue for post-tour micro-discovery hints.
- `onboarding-steps.ts` — pure step config: `DESKTOP_STEPS` (6) + `MOBILE_STEPS` (3) consumed by the Onboarding controllers.
- `defer-load.ts` — `deferImport(factory)` wraps `React.lazy()` factories with `requestIdleCallback` (with `setTimeout(50)` fallback) so heavy chunks like Cesium are not parsed during the LCP/hydration window. Used at `CommandCenter.tsx` for `GlobePanel`.
- `tracker-feeds.ts` — `REGION_FEEDS`/`DOMAIN_FEEDS` registry + `resolveFeedsForActiveTrackers()` so adding a tracker auto-extends the breaking-news source list.
- `keyword-match.ts` — `buildKeywordIndex(tracker)` + `scoreCandidate(candidate, index)` + `routeCandidate()`. Pure deterministic scoring used by the light scan (see "Breaking-news pipeline").
- `triage-log.ts` — append helpers backing the audit page: the main file keeps about two weeks, older entries move to weekly partitions pruned at `ARCHIVE_RETENTION_WEEKS` (8); `appendTriageEntries` also folds in the heavy scan's `heavy-triage.json`.
- `realtime-sources.ts` — `pollBluesky()` + `pollTelegram()` returning the same `Candidate` shape as RSS, each item with its own date.

### Activity index (E7)

- `src/lib/activity-index.ts` — `computeActivity(input, now)` returns `{score 0-100, factors[], windowDays}` from real data: events in the window (35), `meta.breaking` (20), digest freshness (15), sections updated (10), KPI deltas (10), mean source tier (10); weights live in `ACTIVITY_WEIGHTS` and every factor reports value + contribution so badges can say why. Live trackers use a 7-day window; historical ones twice their `updateIntervalDays` (minimum 7 days) so slow cadence is not penalised. Deterministic for a fixed clock.
- Consumers: `index.astro` (all locales) puts `activity: {score, windowDays}` on every serialized tracker (event dates resolved from `year` with `resolveEventDate`; the factor breakdown rides in `/api/cards/{slug}.json` as `activityFactors` so the homepage HTML stays slim); `scripts/generate-api.ts` adds it to `public/api/v1/trackers.json`; `relevance.ts` uses `activityScore × 0.3` for its editorial block when present (legacy heuristic otherwise) so hero selection, stories and broadcast follow it; `SidebarPanel` offers Relevance | Activity ordering (persisted in `localStorage`, read after mount; `sortByActivity`; the activity order renders flat, without recency buckets) and `FeedRow` shows the score with a factor tooltip once the detail is loaded; `mcp/server.ts` `list_trackers` accepts `sort: name|lastUpdated|activity` and reads scores from the generated API; the video scorer adds up to `ACTIVITY_BONUS_MAX` points in conflict mode.
- `KpiSchema.deltaDetail {value, direction, period}` (BL-024) is the structured change the nightly updater fills when a value moves; `delta` stays the free-text display string. `KpiStrip.astro` renders `deltaDetail` when there is no `delta`.
- `src/lib/interests.ts` — visitor-declared domain/region interests. Stored in `localStorage` as `watchboard:interests-v1`, synced across mounts by the `watchboard:interests-changed` window event, and add `INTEREST_BONUS` (+10) in `computeRelevanceScore`. Follow still ranks higher (+15). The UI is `InterestChips`, mounted in the sidebar sort row, the `?` overlay and the desktop tour step `hero-interests`. In the sidebar's OPS view, relevance is bucketed (followed / recent / older by `lastUpdated`), so an interest match reorders trackers within a bucket, not across buckets.

### Gazetteer geoparsing (E6)

- `src/lib/gazetteer.ts` — `buildGazetteer(trackers)` turns every `map-points.json` label (cleaned of "— Strike (Day 96)" suffixes), each tracker's `city`/`state` at `map.center`, and the country table (`COUNTRY_NAMES` + multilingual `COUNTRY_ALIASES` + `COUNTRY_CENTROIDS` in `country-names.ts`) into `{name, normalized, lat, lon, trackers[], kind: point|center|country, aliases[]}`. `geoparse(text, matchedTracker, gz)` is longest-match first with word boundaries, minimum 4 characters, a stopword list, a common-word list (en/es/fr/pt function words never match) and a non-place word list (event titles and institutions never become entries). Ranking: an entry owned by the matched tracker wins outright (≥ 0.8), then a country centroid (0.6) beats a foreign tracker's point or centre (0.5 / 0.45), so "Georgia" under `georgia-crisis` is the country and a plain "Mexico" is the centroid, not another tracker's map point. No match returns `undefined`, never a default centre. Same name in two trackers stays as two entries.
- `scripts/lib/gazetteer-node.ts` rebuilds `scripts/state/gazetteer.json` (gitignored, ~5.4k entries, well under a second) at the start of every light scan; `hourly-light-scan.ts` geoparses each candidate title against its best tracker and stores `candidate.geo` (`method: 'gazetteer'`), which then rides into `pending-candidates.json`, the triage log and `alerts.json`. GDACS georss coordinates are kept as-is.
- `alerts.json` entries gain `resolved: true` once a tracker event from the last 7 days (daily partitions or `timeline.json` eras) cites the same URL (`scripts/lib/event-urls-node.ts`). `useAlerts` takes its URL and TTL from the `pending-candidates` registry entry. The homepage globe (`GlobePanel.tsx`, `htmlElementsData`) shows unresolved geolocated alerts as dotted tier-4 `.cc-pending-pin` elements titled "Unverified candidate · source · place" (registry layer `pending-candidates`); a resolved one drops out so the real event takes its place.

### Provenance and honesty surfaces (E9)

- `ProvenanceSchema` (`src/lib/schemas.ts`) — `{ method: 'llm'|'heuristic'|'human', model?, generatedAt?, pipeline? }`, optional on `DigestEntrySchema` and `MetaSchema`. `src/components/static/ProvenanceBadge.astro` renders "AI · Claude · 6 Sep", "Editorial" or "No provenance recorded" (a missing value is shown, never hidden), plus the AI label line with the methodology link (`src/lib/ai-disclosure.ts`; in the compact hero variant the label is in the tooltip), in the hero (`Hero.astro`, `HeroKpiCombo.astro`) and next to each digest on `/briefing/[date]`. Pure helpers in `src/lib/provenance.ts`. The nightly prompt asks the model for the field and `scripts/stamp-provenance.ts` fills it in for the trackers a run touched; `ensure-digests.ts`, `local-hourly.ts` and the hourly-scan digest writer stamp their own.
- `src/components/islands/shared/DegradedSources.tsx` — collapsed block under the KPI strip listing live layers in `stale|error|rate-limited` (from `listLiveSources()`) and a digest gap ≥ 3 days from `_health/status.json`. Renders nothing when all is well. Pure collector in `src/lib/degraded-sources.ts`.
- Media fingerprints — `scripts/backfill-media.ts` records `hash` (sha1 of the first 64 KB), `etag`, `contentLength`, `fetchedAt` on each thumbnail it writes; `scripts/check-media-fingerprints.ts` (nightly finalize, before the data commit, time-boxed, non-blocking) HEAD-probes items with a record and sets `suspect: true` when ETag/Content-Length disagree. Every surface reads media through `usableMedia()`/`firstThumbnail()` in `src/lib/media-utils.ts`, so a suspect thumbnail degrades to the next fallback tier instead of pairing a confident caption with a photo nobody has seen. Never hand-edit those fields.
- `ClaimSchema.status` — `confirmed|contested|unverifiable|retracted`, optional; `src/lib/claim-status.ts` infers `contested` for legacy rows and `ClaimsMatrix.astro` shows the icon + label (`data-claim-status` on each card).

### Scripts (`scripts/`)

- `update-data.ts` — legacy AI data updater (direct API keys)
- `generate-review-manifest.ts` — event gap detection per tracker (used by nightly workflow)
- `generate-sibling-brief.ts` — cross-tracker context generation (used by nightly workflow)
- `backfill-media.ts` — enriches existing events with `media` arrays by fetching `og:image` and `og:video` from source URLs. Walks both `data/events/*.json` partitions and `data/timeline.json` era-grouped events. Flags: `--dry-run`, `--tracker <slug>`.
- `backfill-wikimedia.ts` — Wikipedia REST `page/summary` + full-text search fallback for events without source URLs (typical for pre-internet historical events). With `--videos`, switches to Wikimedia Commons `filetype:video` search and attaches `.webm/.ogv/.mp4` clips with still-frame thumbnails. Idempotent across re-runs.
- `backfill-youtube.ts` — YouTube Data API v3 search scoped to a curated list of trustworthy news channels (Reuters, AP, BBC, AlJazeera, CNN, etc.). Only processes events dated 1990+. Requires `YOUTUBE_API_KEY` env var (free tier = 10k units/day = ~100 searches; budget per-tracker via `--max N`).
- `hourly-light-scan.ts`, `hourly-scan.ts`, `record-heavy-triage.ts`, `ci/heavy-dispatch.ts`, `ci/publish-alerts.ts`, `ci/parse-triage-plan.ts`, `ci/draft-tracker.ts` — the breaking-news pipeline (section above). Only the heavy scan writes tracker JSON, so queuing is what closes the light scan's data-update loop.
- `check-source-tiers.ts` / `lint-new-events.ts` (+ `lib/event-lint.ts`, `lib/new-events.ts`) — the tier table applied to the corpus, and a linter for the events a run added (working tree vs `--base`): tier, thumbnail equal to the article URL, `year` without a day, a source an earlier event already cites, near-duplicate titles within 14 days, sources dated 2+ days before the event, title figures absent from the source text, unmarked unverified high-impact events. Offline by default (`--fetch` opt-in). `fix-aggregator-sources.ts` brought the corpus into line with the table (#532); edits are spliced token by token (`lib/json-splice.ts`) so compact files keep their layout
- `ontology/` (plan `docs/specs/2026-12-ontologia-trackers-eventos.md`) — `build-entity-catalog.ts` (ON-04: `ontology/entities/*.json`, 509 entities with Wikidata QIDs, audit + `overrides.json`, `--offline` from the cached answers), `extract-entities.ts` (ON-05: `ontology/event-entities/{tracker}.json`, references beside the events, not in them; precision sample `sample-entities.ts`), `build-happenings.ts` (ON-06: `ontology/happenings/{YYYY-MM}.json`, the `happening` field spliced onto member events, `audit.json`, `--revert`, metric `public/_metrics/happenings.json`; hand-checked sample `sample-happenings.ts`). `--git <ref>` reads the corpus from git where a script allows it; `ontology-refresh.yml` re-runs ON-02, ON-05 and ON-06 weekly
- `ontology/map-event-types.ts` (ON-01, decision O3) — the event-type vocabulary in `ontology/event-types.json`: 22 types in 11 groups (`conflict.assault`, `diplomacy.talks`…, PLOVER codes where they apply) plus `other`, labelled in en/es/fr/pt, and `aliases` from every normalised raw `type` to a type or group id. Events are never rewritten: `src/lib/ontology/event-types.ts` (`typeIdFor`, `resolveTypeId`, `eventTypeBadge`) derives `typeId` at build time for `public/api/v1` events and the search index, the MCP event output, and the event-page and mobile-feed type badges (group label shown, raw text in the tooltip). The script asks the shared decision model one `choice` per raw type with no alias (state: the raw type and three example titles): confidence ≥ 0.6 takes the type, else a group holding ≥ 0.6 of the probability takes the group, else `other`; every decision, the model and its revision go to `ontology/event-types-audit.json`. Rerunnable: only unmapped types are asked (`--retry-low` re-asks the `other` ones, `--dry-run` lists). `event-lint.ts` warns (`unmapped-type`) on new events whose raw type has no alias yet
- `check-translations.ts` — flags translatable fields that read as English or equal the current English (≥ 3 words); `--purge` deletes the offending files so the site falls back to English and the next run redoes them (#542). Runs in `test.yml`
- `check-thumbnails.ts`, `validate-tracker-data.ts`, `dedupe-event-ids.ts`, `settle-run-meta.ts`, `nightly-run-report.ts`, `normalize-event-enums.ts`, `mark-unverified-events.ts` — data gates described above
- `metrics/` — `latency-ledger.ts`, `audience.ts`, `delivery-canary.ts`, `quota.ts`, `metrics-index.ts` (see "Ingestion Metrics")
- `check-source-tiers.ts` walks partitions and timeline eras source by source against the table; Zod cannot catch a wrong tier (it is a valid number whatever the source says), and the tier scale is the product's core promise. `--strict` fails on certain findings only; non-blocking in the nightly finalize; the hourly act job lints its new events with `lint-new-events.ts`.
- `csp-hashes.ts` — postbuild step replacing `'unsafe-inline'` with per-page SHA-256 script hashes. This site is `output: 'static'`, and nonces are impossible on static output because a nonce must be unique per request. Hashes JSON-LD blocks too — CSP treats `application/ld+json` as a script element, and omitting them breaks structured data silently.
- `generate-hook.ts` — hook headline candidates for the daily video, against the four patterns in #157, written to `video/src/data/hook.json`. **Not wired**: no workflow runs it and nothing reads `hook.json` — `HookVideo.tsx` falls back to `deriveHookHeadline()` because `render.ts` never passes `hookHeadline`. Validation (tested in `tests/generate-hook.test.ts`) rejects over-length, hashtags, emoji, unknown patterns, and empty strings; every rejection falls back to the derived headline.
- `x-check.ts` — X API check with two modes. `verify` is one read-only `GET /2/users/me`; `post-test` publishes one tweet, verifying auth first so a write is never spent discovering the account is suspended. Manual dispatch only, never scheduled.

### Tracker request voting (`/vote`)

The `/vote` page lists Tier 2-4 backlog candidates from `docs/tracker-roadmap.md`; candidates and `VOTE_THRESHOLD` (10) live in `src/lib/vote.ts`, shared by the page and the tally. A candidate's button opens a pre-filled issue with a `vote-slug:` marker, or links to its existing issue for 👍. `tally-tracker-votes.yml` (`scripts/tally-tracker-votes.ts` + `scripts/lib/vote-tally.ts`) runs nightly and on issue/comment events of vote issues only; it counts issues by the `vote-slug:` marker **with or without the `tracker-vote` label** (GitHub drops `labels=` from the URL for users without triage rights, so external votes never counted before #563), labels them afterwards, counts unique accounts (author + 👍 + `+1` comments), fails on an API error instead of publishing a lower count, and leaves `public/_tracker-votes/tally.json` byte-identical when no count changed (no empty commits). It opens a `[Graduate] tracker: <slug>` issue when a candidate first crosses the threshold. Linked from the footer, the homepage sidebar footer and the last post of the weekly Bluesky thread.

### Daily intelligence brief video (`video/`)

Each day a 30s vertical 1080×1920 video summarises the top breaking trackers and posts to Telegram + Bluesky. Pipeline:

- **Compositions** live in `video/src/Root.tsx` — `WatchboardDaily` (dark/breaking), `WatchboardProgress` (day/positive), `WatchboardDaily-Short` (1-tracker preview).
- **Components** under `video/src/components/` — `Intro`, `TrackerSlide`, `Outro`, `CanvasGlobe`, `Background`. Each accepts a `style` prop with sane defaults.
- **All tunable typography / position / animation values** are lifted into `video/src/data/slide-style.ts` as `SlideStyle`, `IntroStyle`, `OutroStyle` types with `DEFAULT_*_STYLE` constants and matching Zod schemas. Edit those constants → both Studio preview AND production renders pick up the new values.
- **Renderer**: `video/render.ts` — fetches breaking news, downloads thumbnails as base64, loads GeoJSON + Earth texture, renders MP4 to `video/output/`. Run via `cd video && npx tsx render.ts` or `make video-render`.
- **Selection** (#418): a headline shown in either brief in the last 14 days is excluded (matched across trackers after normalising case and punctuation; history from both briefs' post records plus `daily-log.json`); `noveltyBonus` rewards a changed headline, not a moved `meta.lastUpdated`. The breaking brief skips trackers not updated in 72 h, the progress brief those older than 14 days and headlines reporting a setback; a headline carrying its own date is dropped once that date is 72 h old. Too few usable items (1 breaking, 2 progress) skips the day: `render.ts` exits 78 and every later step stands down instead of rendering a repeat or `SAMPLE_DATA`. Progress brief only: an excluded hero headline gives way to the tracker's newest event of the last 14 days that is not `unverified`, not of type `setback` and passes the same rules (`progressEventHeadline`) — the 13 progress trackers rewrite `heroHeadline` every few weeks, so with the 14-day window all 13 were excluded and the brief skipped every day from 2026-12-08. The chosen title is what the brief shows and records, so the no-repeat guarantee holds. Each pick carries `eventId`/`eventDate` when its headline is (or conservatively matches, `matchEventForHeadline`) an event, so captions link the event page. The third skipped day in a row (then weekly) sends one line to the private ops chat (`video/src/skip-streak.ts`, from the post records; step "Alert when the brief keeps being skipped").
- **Workflow**: `.github/workflows/daily-video.yml` cron 00:00 UTC (GitHub started it at a median 05:54 in Nov-Dec), posts to Telegram and Bluesky with text from `scripts/lib/video-caption.ts` (it used to be inline JS in the workflow): headlines in sentence case (`sentenceCase`, deterministic, with casing evidence from the trackers' own event prose — `buildCaseLexicon`/`loadCaseLexicon`; acronyms, codes, mixed-case names and `NAMED_PHRASES` kept), each item linked to its event page or tracker page, fitted by dropping whole items, never cutting one. Telegram: one line per tracker (name linked, `utm_source=telegram`), the AI label (#548), tracker hashtags (≤ 4 + `#Watchboard`, which go first past 1024 characters). Bluesky: "📊 Today's brief: <lead headline>. Also: A and B." + the lead's link (an event URL shown as `watchboard.dev/<slug>/events/…` with a link facet to the full URL) + the short AI label, ≤ 300 graphemes, `langs: ['en']`. **Cut** (#243, decision V1): `WatchboardDaily` on odd ISO weeks, `WatchboardDaily-Hook` on even ones (`resolveCut` in `video/src/select-cut.ts`, step "Choose the cut"; `VIDEO_CUT=hook|daily` pins one), passed to render and narration and recorded as `cut` in `daily-log.json` (`video/src/daily-log.ts`).
- **Narration**: `scripts/narrate-elevenlabs.ts` (ElevenLabs, replaced AWS Polly — #244) composes the spoken script from `breaking.json` / `breaking-data-progress.json` (lead headline, other names, tracker count from the repo) and writes `video/output/narration-en.mp3` / `narration-progress-en.mp3`, which `video/mix-narration.sh` mixes under the music in both jobs (`amix normalize=0`, two-pass `loudnorm` to -14 LUFS / -1.5 dBTP, then the artefact is measured: no audio stream or off-target loudness fails the step). The English channels get the English cut only (owner decision 2026-12-14). The Spanish track (`--lang es`, exit 4 when no tracker has a current Spanish headline) is synthesised, mixed and captioned only while a SEPARATE Spanish channel exists (step "Spanish channels configured"), and step "Post the Spanish cut to the Spanish channels" sends it to the Spanish Bluesky account (`post-video-social.ts --lang es`, `posted['bluesky-es']`, `langs: ['es']`) and the Spanish Telegram channel (`telegram-video-post.ts --channel es`, `posted['telegram-es']`), with texts from `video-caption.ts` `buildBlueskyVideoTextEs` / `buildTelegramVideoCaptionEs` (Spanish headlines only, `/es/` links, Spanish AI label). Env: `ELEVENLABS_API_KEY` (secret; absent → video ships silent with a `::warning::`), `ELEVENLABS_VOICE_EN` / `ELEVENLABS_VOICE_ES` (repo variables, optional), `ELEVENLABS_MODEL_ID` (default `eleven_multilingual_v2`). Exit 3 = no key, 1 = failure. The workflow step alerts the private ops chat via `scripts/ci/ops-alert.sh` and the final gate turns the job red; the video still renders and posts. `--print` shows the text without calling the API. Text is plain with `<break time="0.7s" />` pauses — no SSML. The script is written to fit the picture: the workflow ffprobes the rendered MP4 and passes `--video-seconds`, and `budgetForSeconds()` allows `seconds × CHARS_PER_SECOND (14) × SPEECH_HEADROOM (0.9)` characters, dropping a trailing headline rather than truncating one. A fixed 420-char budget "because the brief is ~30s" against a 23.06 s render made the voice run ~6.5 s long every night: it lagged the slides it described and `amix duration=first` cut off the closing brand line. Measuring also covers `VIDEO_CUT=hook` (18.05 s) for free. The voice also starts where the picture does: `narrationDelaySeconds()` returns the lead-in (3 s, the `INTRO_FRAMES` the composition already wraps its own narration `<Sequence>` in; 2 s for the hook cut), the script is budgeted on the window *after* it, and the ms land in a `<out>.mp3.delay-ms` sidecar that the merge step feeds to `adelay` — the ffmpeg path used to start the voice at frame 0, ~3 s ahead of every slide it described. A script too long to afford the full lead-in gets as much of it as fits rather than being cut off at the end. Both jobs send the **narrated** cut to Telegram — the public channel used to get the silent one while Bluesky and Meta got the voice — and the merge step ffprobes its own output for an audio stream, because an `amix` that produced none still exits 0.
- **Burned-in captions** (proposal `docs/proposals/video-tools.md`, improvement 1): the narration calls ElevenLabs `/with-timestamps` (same body and billed characters; the response adds per-character times) and saves `<mp3>.alignment.json` beside the MP3. After the mix, the "Burn captions" step in both jobs runs `video/src/build-captions.ts` (alignment + the same `.delay-ms` lead-in → pages of ≤ 2 lines of ≤ 20 characters, never across a sentence or pause, spoken word in amber, top-centre 300 px down, DejaVu Sans Bold 68 px; pure code in `video/src/captions.ts`, tested in video's own vitest) and `video/burn-captions.sh` (libass, audio copied, checks streams, duration and that a caption frame really changed, then replaces the narrated file in place). A second ffmpeg pass rather than a Remotion prop so the render-first budget order and the cuts stay as they are; each language is burned from its own alignment, so the Spanish post carries Spanish captions. No narrated file = no captions (no key, failed narration); a narrated file without alignment or a failed burn posts it uncaptioned, alerts the ops chat and turns the gate red.
- **Instagram Reels + Facebook Page** (#234): `scripts/lib/meta-publish.ts` (pure request builders, container poll, publish; fetch/sleep injectable, 17 tests) behind the `instagram` and `facebook` adapters in `post-video-social.ts`. Enabled only when `META_PAGE_ACCESS_TOKEN` (secret), `META_IG_USER_ID` / `META_FB_PAGE_ID` (repo variables) and `META_VIDEO_URL` are all set. Meta fetches the MP4 from a public URL, so `daily-video.yml` first uploads it as an asset on the rolling `daily-video` GitHub release (`scripts/ci/host-release-asset.ts`, keeps 14) and passes that URL; the whole path is a no-op until the secret exists. TikTok stays manual; YouTube Shorts is still a stub. `post-video-social.ts` exits 2 when an enabled platform did not get the video (the record is still saved, so a re-run retries only the missing ones); the workflow alerts the private ops chat and the final gate turns the job red. The Bluesky post call retries with a pre-chosen rkey (`scripts/lib/bsky-retry.ts`) so a lost response never double-posts.
- **Progress job state**: `video-progress` checks out `ref: main` (not `github.sha`, which is two commits stale once the `video` job has pushed) and commits `tracker-history.json` together with its post record, because `render.ts --mode positive` also calls `saveUsedTrackers()`.
- **Daily log**: `video/state/daily-log.json` — appended each run with full per-day metadata (items, KPIs, source tiers, file size, run ID). Powers `/videos` archive page.
- **Tracker history**: `video/state/tracker-history.json` — slugs+dates only, used to avoid the same trackers showing 2 days in a row.

#### Editing the video — Remotion Studio (timeline editor)

```bash
make video-prep   # 1st time: refreshes breaking.json + downloads thumbnails as base64 + bundles globe assets into video/src/data/studio-data.json (gitignored, ~3 MB). Re-run anytime you want fresh data in the preview.
make video        # opens Remotion Studio at http://localhost:3000
```

The Studio is the equivalent of After Effects for code-driven video:
- **Sidebar**: 3 compositions (`WatchboardDaily`, `WatchboardProgress`, `WatchboardDaily-Short`)
- **Center**: live preview at the chosen frame; ←/→ steps frame, Space plays
- **Right Props panel**: thanks to Zod `videoSchema` in `Root.tsx`, every styling field renders as a slider/colour picker/text input. Three tunable trees: `slideStyle`, `introStyle`, `outroStyle`.

Edits in the right panel are **transient** (preview only). To make them persist, copy the values to the matching `DEFAULT_*_STYLE` constants in `slide-style.ts`. Hot-reload picks up changes instantly.

DPR is hard-coded to 2 in `CanvasGlobe.tsx` so Studio (Retina browser) and the renderer (Chrome headless) produce pixel-identical output. Don't read `window.devicePixelRatio` again — it caused divergence.

Helper: `tools/video-editor.html` is a standalone vanilla-JS mockup of the TrackerSlide composition for static layout iteration without the Studio. Doesn't render animation; use Studio for motion work.

### Adding a new tracker

**Automated (recommended):** Dispatch `init-tracker.yml` from GitHub Actions with slug, topic description, start date, and region. Claude Code generates the full config + empty data files, validates schema, builds, commits, then auto-seeds historical data via a second job, which dispatches a deploy. Total ~25 min. (Trackers Scout or the heavy scan propose go to the story queue instead; an approved one arrives as `draft`, unseeded.)

**Manual:**
1. Create `trackers/{slug}/tracker.json` (copy from an existing tracker as template)
2. Define sections (valid IDs: `hero`, `kpis`, `timeline`, `map`, `military`, `casualties`, `economic`, `claims`, `political`)
3. Create `trackers/{slug}/data/` with seed JSON files (at minimum: `meta.json`, empty arrays for unused sections)
4. Run `npm run build` — the tracker auto-discovers and generates pages
5. Dispatch `seed-tracker.yml` to backfill historical data

### Adding a new dashboard section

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

The model does not pick tiers freely any more: `src/lib/source-tiers.ts` is the fixed table every prompt embeds and every linter applies (tier 1 only for allowlisted official domains, outlets capped at 2, aggregators/wiki/social at 4).

Casualty figures use a `contested` field (`'yes'`/`'no'`/`'evolving'`/`'heavily'`/`'partial'`).

## CSS

Global stylesheet at `src/styles/global.css`. Dark theme via CSS custom properties on `:root`. Key color semantics: `--accent-red`, `--accent-amber`, `--accent-blue`, `--accent-green`, `--accent-purple`. Tier colors: `--tier-1` through `--tier-4`. Fonts live under `public/fonts/` and are served from `/fonts/` — the base path is configured in `astro.config.mjs` (`base: '/'`), so always build font/asset URLs from `import.meta.env.BASE_URL` rather than hardcoding a prefix.

Broadcast styles in `src/styles/broadcast.css`. Mobile story carousel in `src/styles/mobile-stories.css`.

## Architecture decisions

`docs/adr/` holds ADRs (template `0000-template.md`). ADR-0001 settles that
shareable URL view state is island-local (no nanostores needed for BL-003);
ADR-0002 defines the live-layer registry; ADR-0003 (proposed) ships Android as
a Trusted Web Activity, not a Tauri shell; ADR-0004 keeps two scan workflows
with one writer per `public/_hourly/` file and has the light scan dispatch
the heavy scan on demand; ADR-0005 (proposed) moves high-churn scan state out
of `main`'s history without rewriting it. Write one before changing shared
state, data contracts, or external sources.

Tests that hit the network use `liveIt`/`liveDescribe` from
`tests/helpers/live.ts` and only run under `npm run test:live`.

## Failure modes

`docs/silent-failure-patterns.md` records the dominant defect class in this
repo: **a step reporting success while its work goes nowhere**. Found eleven
times in one session — metrics committing with no data, a `git add` aborting
wholesale since May, 225 tests no workflow ran, a CSP the browser ignored, a
Cesium guard that was always true.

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
