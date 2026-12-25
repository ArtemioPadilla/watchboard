# Watchboard Product Roadmap

This is the **platform** roadmap — performance, growth, content, accessibility,
infrastructure, UX. New tracker requests live in
[`docs/tracker-roadmap.md`](./tracker-roadmap.md) and the community vote at
`/vote`. The interactive view is at
**[/roadmap/](https://watchboard.dev/roadmap/)** (kanban + timeline + filters).

**Source of truth: [`src/data/roadmap-items.ts`](../src/data/roadmap-items.ts).**
The tables below are generated from it by `scripts/sync-roadmap-doc.ts`, and
`npm test` fails if they drift.

They used to be a hand-maintained "narrative mirror", and on **2026-10-18** that
arrangement had failed completely. The canonical file still stopped at PR #135
while **204 PRs had merged**. Twenty-one of its thirty-nine items were wrong:
cross-tracker search, the daily briefing pages, shareable deep links, Zod
validation in CI, build-failure alerting, the Content Security Policy, the
country trackers and the per-tracker feed redesign were all listed as *planned*
months after they shipped, while the public page advertised "M2 — May 2026 ·
next" in October. Nothing in CI looked at any of it.

## Horizons, not months

The old milestones were calendar promises — `M1 — April 2026`, `M2 — May 2026`,
`M3 — June 2026`, `M4 — Q3 2026`. Dates on a roadmap rot on their own schedule,
and these did: by October every label was in the past and the one marked "next"
contained shipped work. Items now sit in one of five horizons, and the honest
chronology lives on each item's own `date`:

| horizon | means |
| --- | --- |
| **Shipped** | live in production |
| **Now** | in flight, or waiting on one named decision or credential |
| **Next** | committed, not started |
| **Later** | captured so it is not forgotten, no commitment |
| **Not doing** | decided against for now, with the reason |

## Status legend

- ✅ **Shipped** — live in production
- 🚧 **In progress** — actively being built
- 📋 **Planned** — committed, not started
- 💡 **Idea** — captured, no commitment
- ✖️ **Not doing** — decided against for now

## Priority

- **P0** must — drops everything if missing
- **P1** important — material impact on users or operations
- **P2** worth doing — clear ROI, scheduled
- **P3** maybe — captured for visibility, not blocking

---

<!-- roadmap:start -->

_Generated from `src/data/roadmap-items.ts` by `scripts/sync-roadmap-doc.ts`. Do not edit between the markers._

Last reviewed: **2026-12-25** · 79 items

✅ 71 shipped · ✖️ 8 not doing

## Shipped — What the site does today

71 items. live in production

| | Title | Area | Priority | Effort | PRs |
| --- | --- | --- | --- | --- | --- |
| ✅ | **Multi-step onboarding tour** | UX | P1 | L | #122 |
| ✅ | **Defer Cesium parse past LCP** | Performance | P1 | S | #123 |
| ✅ | **SSR mobile story carousel** | Performance | P1 | M | #124, #126 |
| ✅ | **PostHog Web Vitals capture** | Analytics | P1 | XS | #125 |
| ✅ | **Fix globe double-spin on tracker click** | UX | P2 | XS | #127 |
| ✅ | **Documentation sync** | Infrastructure | P2 | XS | #128 |
| ✅ | **Public /roadmap page** | Growth | P2 | M | #129 |
| ✅ | **CI hygiene: action versions + nightly headroom** | Reliability | P2 | S | #130 |
| ✅ | **Breaking-news pipeline redesign (light scan + per-tracker feeds + realtime + audit)** | Reliability | P0 | XL | #131 |
| ✅ | **Docs sync — README / CHANGELOG / roadmap for the breaking-news pipeline** | Infrastructure | P2 | XS | #132 |
| ✅ | **Consolidated freshness indicator (Header + audit page)** | UX | P1 | S | #133 |
| ✅ | **Docs sync — extensive sync for #133 (freshness) + #132** | Infrastructure | P2 | XS | #134 |
| ✅ | **Light-scan high-score hits now reach tracker data** | Reliability | P0 | S | #135 |
| ✅ | **Cut homepage HTML payload** | Performance | P1 | M | #778, #825 |
| ✅ | **OG meta tags / social sharing** | Growth | P1 | S | #288 |
| ✅ | **A way into the map and the 3D globe** | UX | P1 | XS | #824 |
| ✅ | **React error boundaries on all islands** | Reliability | P1 | S | #344 |
| ✅ | **Per-section dates** | UX | P0 | S | — |
| ✅ | **Cross-tracker search & filter** | UX | P1 | XL | — |
| ✅ | **"What changed today" view** | Growth | P1 | M | — |
| ✅ | **Shareable deep links** | Growth | P2 | S | #269 |
| ✅ | **Zod validation in CI workflow** | Reliability | P0 | S | #144, #214 |
| ✅ | **Build / nightly failure alerting** | Reliability | P0 | S | #168, #170, #174, #175, #219 |
| ✅ | **Content Security Policy** | Reliability | P2 | S | #190, #196, #199, #218, #250, #322 |
| ✅ | **Accessibility audit (WCAG)** | Accessibility | P1 | L | #536, #550 |
| ✅ | **Country trackers — India / China / Russia / Iran / Turkey / Saudi** | Content | P0 | XL | — |
| ✅ | **Data export (CSV / JSON)** | Growth | P2 | S | #825 |
| ✅ | **Page weight limit in CI** | Infrastructure | P2 | S | #825 |
| ✅ | **Per-tracker RSS / Atom feed redesign** | Growth | P2 | S | #188, #189 |
| ✅ | **Compare topics side by side** | UX | P3 | M | #829 |
| ✅ | **Per-topic alerts** | Growth | P3 | S | — |
| ✅ | **Embeddable mini-trackers** | Growth | P3 | L | — |
| ✅ | **Print-friendly view** | UX | P3 | S | #825 |
| ✅ | **E2E smoke tests (Playwright)** | Reliability | P3 | M | #214, #334, #340, #341, #343, #357 |
| ✅ | **Daily intelligence brief video** | Growth | P1 | XL | #194, #227, #228, #229, #232, #301 |
| ✅ | **Spoken narration in two languages, news first** | Growth | P2 | M | #301, #333 |
| ✅ | **Social Command Center** | Growth | P1 | XL | #166, #233, #306, #307 |
| ✅ | **Approval alerts for the social queue** | Growth | P1 | S | #338 |
| ✅ | **Breaking-news scan hardening** | Reliability | P0 | L | #154, #155, #211, #213, #215, #296, #319, #321, #323 |
| ✅ | **Credential canary, freshness alarm and alert routing** | Reliability | P0 | M | #168, #170, #174, #175, #187, #219, #289, #310 |
| ✅ | **Self-hosting: Docker image, GHCR publish, generated nginx headers** | Infrastructure | P2 | L | #270, #279, #280, #366 |
| ✅ | **One cache in front of every live feed, with visible status** | Reliability | P1 | L | #268, #271, #272 |
| ✅ | **Place dossier on right-click** | UX | P1 | XL | #273 |
| ✅ | **Provenance-stamped geo layers** | Content | P1 | L | #274 |
| ✅ | **Gazetteer geoparsing for scan candidates** | Content | P2 | L | #276 |
| ✅ | **Activity index with declared weights** | UX | P2 | L | #277 |
| ✅ | **Provenance badges, degraded sources and thumbnail fingerprints** | Reliability | P1 | L | #275 |
| ✅ | **Radio towers and stations, click to listen** | Content | P2 | L | #287, #290, #291, #293 |
| ✅ | **Declared interests and relevance ranking** | UX | P2 | L | #292, #294, #308 |
| ✅ | **Spanish, French and Portuguese locales** | Growth | P2 | L | #217, #245 |
| ✅ | **Tracker scout and lifecycle** | Infrastructure | P2 | L | #165, #176, #202, #225, #320, #332, #339 |
| ✅ | **Weekly self-review with a retirement path** | Infrastructure | P2 | M | #330, #335 |
| ✅ | **Type-check gate as a ratchet** | Infrastructure | P1 | M | #337 |
| ✅ | **Secrets and variables runbook** | Infrastructure | P1 | S | #327, #369 |
| ✅ | **One place decides the model** | Infrastructure | P2 | S | #324 |
| ✅ | **Ingestion metrics dashboard** | Reliability | P1 | M | — |
| ✅ | **Community vote on the tracker backlog** | Growth | P2 | M | — |
| ✅ | **Machine-readable surfaces for agents** | Growth | P2 | L | — |
| ✅ | **Keep data-derived strings out of inline scripts** | Reliability | P1 | S | #340 |
| ✅ | **The daily brief's voice: silent on Telegram, and out of step with the picture** | Growth | P1 | S | #359 |
| ✅ | **X posting** | Growth | P1 | S | #226, #306, #338 |
| ✅ | **Migrate astro 5 → 7** | Infrastructure | P2 | L | #348, #354, #355, #358 |
| ✅ | **Ratchet the type baseline down** | Infrastructure | P2 | M | #342, #346, #347, #355, #360 |
| ✅ | **Repair or delete the legacy data updater** | Infrastructure | P2 | S | #347 |
| ✅ | **Decide which cut the daily brief uses** | Growth | P2 | S | #228, #229, #353 |
| ✅ | **Spanish narration reads Spanish** | Growth | P1 | S | #364, #367, #368, #370 |
| ✅ | **The alerts-panel e2e flake** | Reliability | P2 | S | — |
| ✅ | **Wire or revoke CLOUDFLARE_API_TOKEN** | Infrastructure | P2 | XS | — |
| ✅ | **Gate the production build on pull requests** | Reliability | P1 | S | #352 |
| ✅ | **Nothing compiled or ran video/ or mcp/** | Infrastructure | P2 | S | #346, #361, #365 |
| ✅ | **Rewrite the parked command-center e2e spec** | Reliability | P2 | S | #346, #362 |

- **Multi-step onboarding tour** — New visitors learn the navigation surfaces and source-tier system without leaving the homepage
- **Defer Cesium parse past LCP** — vendor-globe long-task: 5018 ms → 178 ms (verified post-deploy)
- **SSR mobile story carousel** — LCP-critical p.story-briefing-text element exists at first paint on mobile
- **PostHog Web Vitals capture** — Real-user perf samples flowing into PostHog → Insights → Web Vitals
- **Breaking-news pipeline redesign (light scan + per-tracker feeds + realtime + audit)** — Major-wire breaking news cadence: 6h → 15min. Mexican/Indian/Israeli trackers automatically pull native-language outlets. Every triage decision visible for tuning at /breaking-news-audit/.
- **Consolidated freshness indicator (Header + audit page)** — ~38 lines of vanilla DOM mutation deleted. 9 unit tests lock down classifyFreshness boundaries + formatAgo buckets. Locale-aware "unknown" copy (en/es/fr/pt). Reusable for future pages that need at-a-glance freshness.
- **Light-scan high-score hits now reach tracker data** — Closes the alert→triage→data-update loop the original two-tier redesign assumed but never wired. High-confidence breaking news now lands in tracker events files within ~6 h instead of being lost.
- **Cut homepage HTML payload** — scripts/ci/page-weight.ts holds the home page under 90 KB gzipped and 12 KB of scripts in build-check.yml (it was 168 KB gzipped on 2026-10-19)
- **OG meta tags / social sharing** — og:image and twitter:card per page in BaseLayout.astro, generated by src/pages/og/[tracker].png.ts and og-card.png.ts
- **A way into the map and the 3D globe** — Map is in the site menu of every page, the home page has a picture of the map that leads to /map/, and a topic with places to show links its 3D globe under its map
- **React error boundaries on all islands** — 7 of 20 island files carried a boundary before this; 16 do now, covering every page-level mount. The title used to say "all islands", which was never the right criterion.
- **Per-section dates** — Figures, casualty rows and economy cards show their own date (amber when old), events and military entries are dated, and the top of the page says when the topic was last updated. The who-is-who list has no check date of its own
- **Cross-tracker search & filter** — Live at /search/ — Pagefind UI over the built site, indexed by the postbuild step, with a client-side tracker filter as fallback
- **"What changed today" view** — Live at /briefing/{date}/ — per-day cross-tracker summary pages with provenance badges per digest
- **Shareable deep links** — src/lib/view-state.ts is the one URL format for every surface; ADR-0001 records why it stayed island-local, so no cross-island state library was needed
- **Zod validation in CI workflow** — The nightly validates JSON and Zod, dispatches a fix agent on failure, re-validates, and gates on a build before committing; the vitest suite now runs on every PR
- **Build / nightly failure alerting** — Daily credential canary, a freshness alarm that judges each tracker against its own cadence, and ops alerts routed to the private chat with a guard against the public channel
- **Content Security Policy** — Enforced, with per-page SHA-256 hashes replacing 'unsafe-inline' at postbuild and violations reported to PostHog — because report-uri is ignored in a meta element and Pages serves no CSP header
- **Accessibility audit (WCAG)** — e2e/a11y-axe.spec.ts (axe, WCAG 2.2 AA) fails on any new violation, e2e/a11y-keyboard.spec.ts checks what axe cannot; one known violation stays in the baseline (the scrolling ticker of the map)
- **Country trackers — India / China / Russia / Iran / Turkey / Saudi** — 125 active trackers including India, China, Russia, Iran, Turkey and Saudi Arabia; new ones take ~25 minutes via the init-tracker workflow
- **Data export (CSV / JSON)** — Every topic offers its figures and its events as CSV (src/lib/topic-files.ts) and links the JSON files and their terms at /api/
- **Page weight limit in CI** — build-check.yml runs scripts/ci/page-weight.ts: a ceiling on the compressed HTML and scripts of each kind of page. No bundle visualiser or Lighthouse budget was added
- **Per-tracker RSS / Atom feed redesign** — Global, breaking, light-scan and per-tracker feeds, with an HTML index, a JSON list and an OPML bundle all discovered automatically from each endpoint's feedMeta export
- **Compare topics side by side** — On /map/, the compare panel (ComparePanel.tsx) sets topics side by side by what all of them have. It is a panel of the map, not a /compare address
- **Per-topic alerts** — Web push per topic and a follow list are live; the newsletter is by domain. Per-topic email and Telegram were not built
- **Embeddable mini-trackers** — Live at /embed/{tracker}/
- **Print-friendly view** — src/styles/print.css on every page; a topic has a Print button and writes its chapters out on paper
- **E2E smoke tests (Playwright)** — A coverage test asserts every spec is run by the workflow, so a spec cannot exist without running — the defect that started this, 225 tests nothing executed.
- **Daily intelligence brief video** — Publishes unattended every night to Telegram and Bluesky, in English and Spanish; /videos/ plays them on the site
- **Spoken narration in two languages, news first** — Verified in production: 331 characters EN / 324 ES, three headlines, one brand mention at the end
- **Approval alerts for the social queue** — Measured before it existed: 0 posts a day reached X while 1-5 proposals a day waited unseen in the queue
- **Breaking-news scan hardening** — Hourly Breaking News Scan failure rate 26% → 0 over three days
- **Self-hosting: Docker image, GHCR publish, generated nginx headers** — A self-hosted instance had no PWA until #366. The page unregistered foreign service workers with `!reg.scope.includes('watchboard.dev')` — the production hostname, hard-coded, in a project that ships an image for other people to run. On any other host every registration looked foreign, so the page unregistered its own worker on each load and lost offline support and push. Measured in a browser: the registered worker was `http://localhost:4321/` and the old predicate would have removed exactly that one.
- **One cache in front of every live feed, with visible status** — A hook that swallows a failure is now a bug with a name: docs/silent-failure-patterns.md
- **Tracker scout and lifecycle** — Backlog arrival ~2/week against a 60-66 day lifetime, so it settles near 15-20 open instead of growing
- **Type-check gate as a ratchet** — Caught a real latent error on its first three runs: JSX.Element resolving only on machines where another dependency declared it
- **Secrets and variables runbook** — Every secret and variable the workflows read has a row with what breaks without it.
- **Ingestion metrics dashboard** — Live at /metrics/ — src/components/islands/MetricsDashboard.tsx, public/_metrics/
- **Community vote on the tracker backlog** — Live at /vote/ — src/pages/vote.astro, .github/workflows/tally-tracker-votes.yml
- **Machine-readable surfaces for agents** — Live at /api/, /skill/, /feeds/, /feeds.json, /feeds.opml and /embed/{tracker}/
- **Keep data-derived strings out of inline scripts** — Control: the new test fails against the unfixed page, naming the leaked tracker titles
- **The daily brief's voice: silent on Telegram, and out of step with the picture** — Measured, not assumed, with the production filter over the real render. Overrun: a 29.6 s stand-in leaves its last 1.5 s at exactly the halved music floor (-34.1 dB against -28.2 dB of music alone) — none of the narration survives; the 20.7 s version sits 8 dB above it. Alignment: with the delay applied, the intro window stays at the music floor (-38 dB), the first slide carries the voice (-27.2 dB), the closing line lands inside the video (-26.4 dB) and the last second is clean (-43.5 dB). The cost is one headline at 23 s — three plus the call to action need about 20.5 s and the window after the intro is 20.06 s. The merge step now ffprobes its own output for an audio stream, because an amix that produced none still exits 0.
- **X posting** — Human approvals, and the judge approvals under scripts/lib/x-rules.ts, at most 3 a day. Paused until 2027-01-01 by the monthly spend cap of the X API
- **Migrate astro 5 → 7** — Merged on astro 7.0 with the full suite green, playwright included: 20+ specs that had reported "element(s) not found" were islands that never hydrated, not markup that had moved
- **Ratchet the type baseline down** — 0 baselined errors, from 56. `types-baseline.json` is now an empty list, so the gate fails on the first error anyone adds rather than on the twenty-sixth. The homepage globe was rechecked in a real browser after the globe.gl change — canvas, texture, pins and atmosphere — because that one was a runtime call shape, not an annotation.
- **Repair or delete the legacy data updater** — The repair cost one line. The delete decision stays open and no longer blocks anything.
- **Decide which cut the daily brief uses** — Decided: the two alternate by ISO week (#243, video/src/select-cut.ts). Since then the daily brief comes from the new video formats, and those two cuts run only with VIDEO_FORMAT=legacy
- **Spanish narration reads Spanish** — The Spanish cut is a checked translation with its own voice, posted to the separate Spanish channels (public/_social/video-post-2026-12-24.json records bluesky-es)
- **The alerts-panel e2e flake** — No retried or failed test in the last six successful E2E runs on main as of 2026-12-25. The cause of the October failure was never identified
- **Wire or revoke CLOUDFLARE_API_TOKEN** — deploy-worker.yml deploys the Worker with it (and CLOUDFLARE_ACCOUNT_ID); kv-newsletter-audit.yml reads it too
- **Gate the production build on pull requests** — Full build ~31 min, sampled build 4m13s, same 18,316 pages. The job also asserts the artefact rather than the exit code: page count, a non-empty homepage, and that csp-hashes.ts actually removed unsafe-inline.
- **Nothing compiled or ran video/ or mcp/** — Both packages compile in CI, and video/ runs its own tests there. Getting the job green took three attempts and a git worktree with no root node_modules to reproduce what CI saw: the error named `../src/lib/activity-index.ts`, but the file that was missing is `astro/tsconfigs/strict`, which the ROOT tsconfig extends and only the root install provides.
- **Rewrite the parked command-center e2e spec** — All 7 tests pass and the spec runs in CI, so the EXCLUDED map in tests/e2e-workflow-coverage.test.ts is empty — which is the state worth keeping, since a spec parked there is a spec nobody runs.

## Not doing — Left out for now, with the reason

8 items. decided

| | Title | Area | Priority | Effort | PRs |
| --- | --- | --- | --- | --- | --- |
| ✖️ | **Move from GitHub Pages to Cloudflare Pages** | Infrastructure | P2 | S | — |
| ✖️ | **Reduce the Cesium bundle** | Performance | P2 | L | — |
| ✖️ | **"On This Day" view** | Content | P3 | M | — |
| ✖️ | **Migration corridors globe layer** | Content | P3 | M | — |
| ✖️ | **Split the event files further** | Infrastructure | P3 | M | — |
| ✖️ | **Instagram, Facebook and YouTube video** | Growth | P1 | M | #306, #325, #350, #356 |
| ✖️ | **Android app** | Growth | P3 | M | #363, #366 |
| ✖️ | **Publish the May triage archive** | Growth | P3 | XS | — |

- **Move from GitHub Pages to Cloudflare Pages** — Not for now: the measured gain is too small for a move of host.
- **Reduce the Cesium bundle** — Not for now: it is already out of the way of opening a page.
- **"On This Day" view** — Not for now.
- **Migration corridors globe layer** — Not for now.
- **Split the event files further** — Not for now: the daily partitions still do the job.
- **Instagram, Facebook and YouTube video** — Not for now: it needs accounts and credentials the owner has chosen not to set up.
- **Android app** — Not for now: the site already installs from the browser.
- **Publish the May triage archive** — Not for now: they stay recoverable from git.

<!-- roadmap:end -->

---

## How priority gets set

1. **Impact ÷ effort.** A P0 has either large impact (a page that does not
   open) or a hard reliability cost (a revoked
   token once took seven workflows down for two weeks unnoticed).
2. **Measure before optimising.** Real-user Web Vitals shipped before the perf
   work specifically so those decisions rest on field data rather than on
   single-run Lighthouse noise.
3. **A gate beats a reminder.** Several items here exist because a green step
   was doing nothing: 225 tests no workflow ran, a CSP the browser ignored, a
   type check the build never performed. Where a defect class can be gated, it
   is gated — see [`silent-failure-patterns.md`](./silent-failure-patterns.md).
4. **Content and platform are tracked separately.**
   `docs/tracker-roadmap.md` covers which trackers to build; this covers
   everything else.

## Update protocol

Anyone — maintainer, contributor, agent — changing the roadmap:

1. Edit **`src/data/roadmap-items.ts`**. Nothing else is canonical.
2. When shipping, set `status: 'shipped'`, move it to `milestone: 'done'`, and
   fill `prs` (or `outcome` with the path or URL, for work that landed as a
   direct commit). `npm test` rejects a shipped item with neither. What is
   decided against gets `status: 'dropped'`, `milestone: 'dropped'` and the
   reason in `outcome`.
3. Regenerate this file:
   `npx tsx scripts/sync-roadmap-doc.ts --write docs/product-roadmap.md`
4. Bump `ROADMAP_LAST_REVIEWED`. Past 45 days the test suite warns; the weekly
   self-review's `roadmap-drift` dimension files an issue, because blocking an
   unrelated PR over a stale document is how checks get switched off.
