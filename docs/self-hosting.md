# Self-hosting Watchboard

Watchboard is a static site: HTML, JSON and assets, no accounts, no
database, no server-side secrets. Self-hosting it is serving a folder.
The official image does exactly that with nginx.

The image contains the site's data and text, which are not covered by the
code's MIT licence ([LICENSE-DATA.md](../LICENSE-DATA.md)): run it for your
own use, and ask before serving a public copy.

## One command

```bash
docker run -d --name watchboard -p 8080:8080 ghcr.io/artemiopadilla/watchboard:latest
# open http://localhost:8080/
```

Or with Compose (also carries the CasaOS app-store metadata):

```bash
curl -O https://raw.githubusercontent.com/ArtemioPadilla/watchboard/main/docker-compose.yml
WATCHBOARD_PORT=8080 docker compose up -d
```

Tags: `latest` (main), `sha-<commit>`, and `vX.Y.Z` / `vX.Y` on releases.
Images are built for `linux/amd64` and `linux/arm64` by
`.github/workflows/docker-publish.yml`, which smoke-tests every image
(homepage, a tracker page, the JSON API, RSS, CORS and CSP headers)
before pushing it.

## What is inside

| Layer | Content |
|---|---|
| Build stage (`node:22-alpine`) | `npm ci`, `npm run build` (generate-api → copy-cesium → astro build → pagefind → csp-hashes), then `scripts/headers-to-nginx.ts` |
| Runtime (`nginx:1.30.9-alpine`, pinned by digest) | `dist/` at `/usr/share/nginx/html`, `docker/nginx.conf`, generated `headers.conf`, runs as the unprivileged `nginx` user on port 8080, `HEALTHCHECK` on `/healthz` |

The HTTP headers (CSP, cache lifetimes, CORS on `/api/v1/`) are the ones
declared in `public/_headers`; the generator converts them to nginx
`location` blocks at build time so there is one statement of the policy.
GitHub Pages ignores `_headers`; the image does not.

## Data freshness

The trackers inside the image are the trackers at build time. Data on
watchboard.dev is refreshed by GitHub Actions committing JSON (nightly
updates, a 15-minute breaking-news scan). A self-hosted copy refreshes by:

- pulling a newer image (`latest` is rebuilt on every push to `main`), or
- building from source (`docker compose build`), or
- mounting your own build: `-v ./dist:/usr/share/nginx/html:ro` after
  `npm run build`.

There is no live sync. If you need the pipeline itself, fork the repo:
the workflows under `.github/workflows/` are the pipeline.

## Building locally

```bash
# The breaking-news scan state (/_hourly/alerts.json, the audit log) is not
# on main (ADR-0005); copy it from its state/* branches first, as CI does.
npx tsx scripts/ci/state-branch.ts pull light-scan hourly-scan telegram --optional
docker build -t watchboard .
bash tests/docker-smoke.sh watchboard   # same checks CI runs
```

## Environment variables

None are required to run the image. The site build reads only the two
`PUBLIC_*` analytics variables and `SITE` (all optional). Everything else
in the table belongs to the CI pipeline (AI updates, social posting,
video) and is irrelevant to a self-hosted copy. The Cloudflare Worker
under `worker/` takes its bindings from `wrangler.toml`, not from
`process.env`, so it is not listed.

The table is generated from the source by `scripts/list-env-vars.ts`
(`--check` fails CI when it drifts). Do not edit it by hand.

<!-- env-vars:start -->
| Variable | Used by | Files |
|---|---|---|
| `AGENT_OUTCOME` | CI scripts | `scripts/kpi-refresh-check.ts` |
| `AI_PROVIDER` | CI scripts | `scripts/backfill.ts`, `scripts/update-data.ts` |
| `ALERTS_SECRET` | CI scripts | `scripts/ci/publish-alerts.ts` |
| `ANTHROPIC_API_KEY` | CI scripts | `scripts/backfill.ts`, `scripts/generate-social-queue.ts`, `scripts/hourly-triage.ts`, `scripts/update-data.ts` |
| `ANTHROPIC_MODEL` | CI scripts | `scripts/lib/model.ts` |
| `AUDIT_BY_MONTH` | CI scripts | `scripts/ci/kv-newsletter-audit.ts` |
| `AWS_REGION` | CI scripts | `scripts/local-hourly.ts` |
| `BEDROCK_MODEL` | CI scripts | `scripts/local-hourly.ts` |
| `BLUESKY_HANDLE` | CI scripts | `scripts/bluesky-post.ts`, `scripts/post-video-social.ts`, `scripts/year-recap-post.ts` |
| `BLUESKY_PASSWORD` | CI scripts | `scripts/bluesky-post.ts`, `scripts/post-video-social.ts`, `scripts/year-recap-post.ts` |
| `BOARD_BODY_FILE` | CI scripts | `scripts/story-queue.ts` |
| `BOARD_FILE` | CI scripts | `scripts/story-queue.ts` |
| `CLAUDE_FALLBACK_NIGHTLY_MAX` | CI scripts | `scripts/metrics/quota.ts` |
| `CLAUDE_MODEL` | CI scripts | `scripts/lib/model.ts` |
| `CLOUDFLARE_ACCOUNT_ID` | CI scripts | `scripts/ci/kv-newsletter-audit.ts` |
| `CLOUDFLARE_API_TOKEN` | CI scripts | `scripts/ci/kv-newsletter-audit.ts` |
| `DECIDER_MAX_CANDIDATES` | CI scripts | `scripts/decider-shadow.ts` |
| `DECIDER_MODEL` | CI scripts | `scripts/decider-shadow.ts`, `scripts/decider/prefilter.ts` |
| `DECIDER_PREFILTER_BUDGET_S` | CI scripts | `scripts/decider/prefilter.ts` |
| `DECIDER_REVISION` | CI scripts | `scripts/decider-shadow.ts`, `scripts/decider/prefilter.ts` |
| `DECIDER_SERVE_OUTCOME` | CI scripts | `scripts/decider/prefilter.ts` |
| `DECIDER_SLOW` | CI scripts | `scripts/decider/prefilter.ts` |
| `DECIDER_URL` | CI scripts | `scripts/decider-shadow.ts`, `scripts/decider/prefilter.ts`, `scripts/ontology/assign-topics.ts`, `scripts/ontology/map-event-types.ts` |
| `ELEVENLABS_API_KEY` | CI scripts | `scripts/narrate-elevenlabs.ts` |
| `ELEVENLABS_MODEL_ID` | CI scripts | `scripts/narrate-elevenlabs.ts` |
| `ELEVENLABS_VOICE_EN` | CI scripts | `scripts/narrate-elevenlabs.ts` |
| `ELEVENLABS_VOICE_ES` | CI scripts | `scripts/narrate-elevenlabs.ts` |
| `ELIGIBLE_SLUGS` | CI scripts | `scripts/generate-review-manifest.ts` |
| `ENTRY_DATA` | CI scripts | `scripts/ci/prefetch-sources.ts`, `scripts/ci/write-breaking-digest.ts` |
| `EVENT_ISSUE` | CI scripts | `scripts/story-queue.ts` |
| `EXECUTION_FILE` | CI scripts | `scripts/ci/agent-denials.ts`, `scripts/ci/remember-spanish.ts`, `scripts/ci/structured-output.ts`, `scripts/ci/write-breaking-digest.ts`, `scripts/kpi-refresh-check.ts`, `scripts/ontology/statements-write.ts` |
| `FRESHNESS_CADENCE_FACTOR` | CI scripts | `scripts/check-data-freshness.ts` |
| `FRESHNESS_GLOBAL_STALE_DAYS` | CI scripts | `scripts/check-data-freshness.ts` |
| `FRESHNESS_KPI_STALE_RATIO` | CI scripts | `scripts/check-data-freshness.ts`, `scripts/kpi-refresh-pick.ts` |
| `FRESHNESS_STALE_RATIO` | CI scripts | `scripts/check-data-freshness.ts` |
| `GH_TOKEN` | CI scripts | `scripts/self-heal/repair-publish.ts`, `scripts/tally-tracker-votes.ts` |
| `GITHUB_API_URL` | CI scripts | `scripts/self-heal/repair-publish.ts` |
| `GITHUB_ENV` | CI scripts | `scripts/ci/claude-fallback.ts` |
| `GITHUB_OUTPUT` | CI scripts, video render | `scripts/check-data-freshness.ts`, `scripts/check-hero-freshness.ts`, `scripts/check-kpi-contradictions.ts`, `scripts/ci/claude-fallback.ts`, `scripts/ci/confine-agent-writes.ts`, `scripts/ci/express-plan.ts`, `scripts/ci/freezer.ts`, `scripts/ci/hold-broken-trackers.ts`, `scripts/ci/parse-triage-plan.ts`, `scripts/ci/prune-candidates.ts`, `scripts/ci/schedule-guard.ts`, `scripts/ci/structured-output.ts`, `scripts/ci/triage-outcome.ts`, `scripts/decider/prefilter.ts`, `scripts/edition/cli.ts`, `scripts/kpi-data/cli.ts`, `scripts/kpi-refresh-check.ts`, `scripts/kpi-refresh-pick.ts`, `scripts/metrics/delivery-canary.ts`, `scripts/metrics/quota.ts`, `scripts/metrics/weekly-retro.ts`, `scripts/record-heavy-triage.ts`, `scripts/sections/cli.ts`, `scripts/self-heal/cli.ts`, `scripts/self-review-pick.ts`, `scripts/settle-casualty-rows.ts`, `scripts/settle-figures.ts`, `scripts/story-queue.ts`, `scripts/translate/cli.ts`, `scripts/translation-run.ts`, `video/src/resolve-cut.ts` |
| `GITHUB_REPOSITORY` | CI scripts | `scripts/ci/confine-agent-writes.ts`, `scripts/ci/host-release-asset.ts`, `scripts/ci/prune-merged-branches.ts`, `scripts/metrics/audience.ts`, `scripts/metrics/delivery-canary.ts`, `scripts/metrics/latency-ledger.ts`, `scripts/notify-social-proposals.ts`, `scripts/self-heal/repair-publish.ts`, `scripts/story-queue.ts`, `scripts/tally-tracker-votes.ts` |
| `GITHUB_RUN_ID` | CI scripts | `scripts/self-heal/repair-publish.ts`, `scripts/story-queue.ts` |
| `GITHUB_SERVER_URL` | CI scripts | `scripts/self-heal/cli.ts`, `scripts/self-heal/repair-publish.ts` |
| `GITHUB_STEP_SUMMARY` | CI scripts, video render | `scripts/check-data-freshness.ts`, `scripts/check-hero-freshness.ts`, `scripts/check-kpi-contradictions.ts`, `scripts/check-media-fingerprints.ts`, `scripts/check-video-destinations.ts`, `scripts/ci/agent-denials.ts`, `scripts/ci/claude-fallback.ts`, `scripts/ci/confine-agent-writes.ts`, `scripts/ci/hold-broken-trackers.ts`, `scripts/ci/kv-newsletter-audit.ts`, `scripts/ci/page-weight.ts`, `scripts/ci/prune-candidates.ts`, `scripts/ci/publish-alerts.ts`, `scripts/ci/site-size.ts`, `scripts/coverage/build-coverage.ts`, `scripts/coverage/check-bullets.ts`, `scripts/decider-shadow.ts`, `scripts/decider/prefilter.ts`, `scripts/kpi-data/cli.ts`, `scripts/kpi-refresh-check.ts`, `scripts/kpi-refresh-pick.ts`, `scripts/link-figure-sources.ts`, `scripts/mark-generic-media.ts`, `scripts/metrics/delivery-canary.ts`, `scripts/metrics/figure-sample.ts`, `scripts/metrics/images.ts`, `scripts/metrics/quota.ts`, `scripts/metrics/weekly-retro.ts`, `scripts/newsletter/send.ts`, `scripts/notify-social-proposals.ts`, `scripts/ontology/normalize-new-data.ts`, `scripts/ontology/statements-write.ts`, `scripts/pin-intro.ts`, `scripts/sections/cli.ts`, `scripts/self-heal/cli.ts`, `scripts/self-heal/repair-publish.ts`, `scripts/self-review-file.ts`, `scripts/self-review-notify.ts`, `scripts/settle-casualty-rows.ts`, `scripts/settle-evidence.ts`, `scripts/settle-map-points.ts`, `scripts/settle-political.ts`, `scripts/settle-published.ts`, `scripts/settle-upcoming.ts`, `scripts/settle-why.ts`, `scripts/story-queue.ts`, `scripts/translate/cli.ts`, `scripts/translation-run.ts`, `video/src/formats/cli.ts`, `video/src/resolve-cut.ts` |
| `GITHUB_TOKEN` | CI scripts | `scripts/ci/host-release-asset.ts`, `scripts/metrics/audience.ts`, `scripts/metrics/delivery-canary.ts`, `scripts/metrics/latency-ledger.ts`, `scripts/self-heal/repair-publish.ts`, `scripts/tally-tracker-votes.ts` |
| `GRADUATES_OUT` | CI scripts | `scripts/tally-tracker-votes.ts` |
| `HAS_FALLBACK_TOKEN` | CI scripts | `scripts/ci/claude-fallback.ts`, `scripts/metrics/quota.ts` |
| `HOME` | CI scripts | `scripts/ci/confine-agent-writes.ts` |
| `KOKORO_PYTHON` | video render | `video/src/formats/cli.ts`, `video/src/formats/recap-make.ts` |
| `KOKORO_SPEED` | video render | `video/src/formats/cli.ts`, `video/src/formats/recap-make.ts` |
| `KOKORO_VOICE` | video render | `video/src/formats/cli.ts`, `video/src/formats/recap-make.ts` |
| `KPI_REFRESH_ADAPTIVE` | CI scripts | `scripts/kpi-refresh-pick.ts` |
| `KPI_REFRESH_TRACKERS` | CI scripts | `scripts/kpi-refresh-pick.ts` |
| `MAX_BACKFILL_GAPS` | CI scripts | `scripts/backfill-gaps.ts` |
| `MERGED_EVENTS_FILE` | CI scripts | `scripts/ci/write-breaking-digest.ts` |
| `META_FB_PAGE_ID` | CI scripts | `scripts/check-video-destinations.ts`, `scripts/lib/meta-publish.ts` |
| `META_GRAPH_API_VERSION` | CI scripts | `scripts/check-video-destinations.ts`, `scripts/lib/meta-publish.ts` |
| `META_IG_USER_ID` | CI scripts | `scripts/check-video-destinations.ts`, `scripts/lib/meta-publish.ts` |
| `META_PAGE_ACCESS_TOKEN` | CI scripts | `scripts/check-video-destinations.ts`, `scripts/lib/meta-publish.ts` |
| `META_VIDEO_URL` | CI scripts | `scripts/lib/meta-publish.ts` |
| `NAME` | video render | `video/render.ts` |
| `NATURAL_EARTH_DIR` | video render | `video/src/formats/cli.ts`, `video/src/formats/recap-cli.ts`, `video/src/formats/recap-make.ts` |
| `NEWSLETTER_FROM` | CI scripts | `scripts/newsletter/send.ts` |
| `NEWSLETTER_POSTAL_ADDRESS` | CI scripts | `scripts/newsletter/build.ts`, `scripts/newsletter/send.ts` |
| `NIGHTLY_STRUCTURED_OUTPUT` | CI scripts | `scripts/nightly-run-report.ts` |
| `OG_EVENT_LIMIT` | site build | `src/lib/event-card.ts` |
| `OG_PNG_TRUECOLOR` | site build | `src/lib/og-render-worker.mjs` |
| `OPENAI_API_KEY` | CI scripts | `scripts/backfill.ts`, `scripts/update-data.ts` |
| `OPENAI_MODEL` | CI scripts | `scripts/backfill.ts`, `scripts/update-data.ts` |
| `POSTHOG_API_HOST` | CI scripts | `scripts/metrics/audience.ts`, `scripts/metrics/social-engagement.ts` |
| `POSTHOG_PERSONAL_API_KEY` | CI scripts | `scripts/metrics/audience.ts`, `scripts/metrics/social-engagement.ts` |
| `POSTHOG_PROJECT_ID` | CI scripts | `scripts/metrics/audience.ts`, `scripts/metrics/social-engagement.ts` |
| `PUBLIC_POSTHOG_HOST` | site build | `src/layouts/BaseLayout.astro` |
| `PUBLIC_POSTHOG_KEY` | site build | `src/layouts/BaseLayout.astro` |
| `PULSE_MAX_PER_NIGHT` | CI scripts | `scripts/self-heal/pulse-node.ts` |
| `QWEN_PYTHON` | video render | `video/src/formats/cli.ts` |
| `RADIO_TOWERS_ACCEPT_DROP` | CI scripts | `scripts/geo/refresh-layers.ts` |
| `REMOTION_BROWSER_EXECUTABLE` | video render | `video/src/formats/cli.ts`, `video/src/formats/recap-make.ts` |
| `RENDER_CONCURRENCY` | video render | `video/src/formats/cli.ts` |
| `RESEND_API_KEY` | CI scripts | `scripts/newsletter/send.ts` |
| `REVIEW_WINDOW_MAX_DAYS` | CI scripts | `scripts/generate-review-manifest.ts` |
| `RUNNER_TEMP` | CI scripts | `scripts/self-heal/cli.ts`, `scripts/self-heal/repair-publish.ts` |
| `SCHEDULER_HEALTH_URL` | CI scripts | `scripts/metrics/delivery-canary.ts` |
| `SCOUT_OUTPUT_FILE` | CI scripts | `scripts/story-queue.ts` |
| `SENDER` | CI scripts | `scripts/story-queue.ts` |
| `SHOCK_FILE` | CI scripts | `scripts/story-queue.ts` |
| `SITE` | site build | `src/components/static/EntityPage.astro`, `src/components/static/EventPage.astro`, `src/components/static/StorylinePage.astro`, `src/layouts/BaseLayout.astro`, `src/pages/briefing/[date].astro`, `src/pages/briefing/index.astro`, `src/pages/es/hoy/[date].astro`, `src/pages/es/hoy/index.astro`, `src/pages/today/[date].astro`, `src/pages/today/index.astro` |
| `SKIP_FETCH` | video render | `video/render.ts` |
| `SOCIAL_ES_ENABLED` | CI scripts | `scripts/generate-social-queue.ts` |
| `STAMP_TODAY` | CI scripts | `scripts/stamp-provenance.ts` |
| `STRUCTURED_OUTPUT` | CI scripts | `scripts/ci/remember-spanish.ts`, `scripts/ci/structured-output.ts`, `scripts/ci/write-breaking-digest.ts`, `scripts/kpi-refresh-check.ts`, `scripts/ontology/statements-write.ts` |
| `TELEGRAM_ALERT_CHAT_ID` | CI scripts | `scripts/notify-social-proposals.ts`, `scripts/telegram-channel.ts`, `scripts/year-recap-post.ts` |
| `TELEGRAM_API_BASE` | CI scripts | `scripts/year-recap-post.ts` |
| `TELEGRAM_BOT_TOKEN` | CI scripts | `scripts/metrics/audience.ts`, `scripts/notify-social-proposals.ts`, `scripts/pin-intro.ts`, `scripts/repost-daily-telegram.ts`, `scripts/telegram-channel.ts`, `scripts/year-recap-post.ts` |
| `TELEGRAM_CHANNEL_ID` | CI scripts | `scripts/metrics/audience.ts`, `scripts/notify-social-proposals.ts`, `scripts/repost-daily-telegram.ts`, `scripts/telegram-channel.ts`, `scripts/year-recap-post.ts` |
| `TELEGRAM_CHANNEL_ID_ES` | CI scripts | `scripts/telegram-channel.ts`, `scripts/year-recap-post.ts` |
| `TMPDIR` | CI scripts | `scripts/self-heal/cli.ts` |
| `TRACKER_DRAFTS_PER_WEEK` | CI scripts | `scripts/story-queue.ts` |
| `TRACKER_SLUG` | CI scripts | `scripts/ci/write-breaking-digest.ts`, `scripts/update-data.ts` |
| `TRAFFIC_TOKEN` | CI scripts | `scripts/metrics/audience.ts` |
| `TRIAGE_MODEL` | CI scripts | `scripts/record-heavy-triage.ts` |
| `UPDATE_SECTIONS` | CI scripts | `scripts/update-data.ts` |
| `VIDEO_CUT` | CI scripts, video render | `scripts/narrate-elevenlabs.ts`, `video/render.ts`, `video/src/resolve-cut.ts` |
| `VIDEO_DATA_PATH` | CI scripts | `scripts/post-video-social.ts` |
| `VIDEO_MODE` | video render | `video/render.ts`, `video/src/data/fetch-breaking.ts` |
| `VIDEO_TYPE` | CI scripts | `scripts/post-video-social.ts` |
| `WATCHBOARD_ROOT` | MCP server | `mcp/server.ts` |
| `WATCHBOARD_VIDEO_STATE_DIR` | video render | `video/src/data/fetch-breaking.ts` |
| `X_ACCESS_TOKEN` | CI scripts | `scripts/post-social-queue.ts`, `scripts/x-check.ts` |
| `X_ACCESS_TOKEN_SECRET` | CI scripts | `scripts/post-social-queue.ts`, `scripts/x-check.ts` |
| `X_API_KEY` | CI scripts | `scripts/post-social-queue.ts`, `scripts/x-check.ts` |
| `X_API_SECRET` | CI scripts | `scripts/post-social-queue.ts`, `scripts/x-check.ts` |
| `X_AUTO_MODE` | CI scripts | `scripts/post-social-queue.ts` |
| `X_POSTING_ENABLED` | CI scripts | `scripts/notify-social-proposals.ts`, `scripts/post-social-queue.ts` |
| `X_TEST_TEXT` | CI scripts | `scripts/x-check.ts` |
| `YOUTUBE_CLIENT_ID` | CI scripts | `scripts/check-video-destinations.ts`, `scripts/lib/youtube-publish.ts`, `scripts/youtube-oauth.ts` |
| `YOUTUBE_CLIENT_SECRET` | CI scripts | `scripts/check-video-destinations.ts`, `scripts/lib/youtube-publish.ts`, `scripts/youtube-oauth.ts` |
| `YOUTUBE_PRIVACY_STATUS` | CI scripts | `scripts/lib/youtube-publish.ts` |
| `YOUTUBE_REFRESH_TOKEN` | CI scripts | `scripts/check-video-destinations.ts`, `scripts/lib/youtube-publish.ts` |
<!-- env-vars:end -->

## Reverse proxies

The container speaks plain HTTP on 8080. Put Caddy, Traefik or nginx in
front for TLS. `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'none'`
are set on every page except `/embed/*`, which is meant to be framed.
