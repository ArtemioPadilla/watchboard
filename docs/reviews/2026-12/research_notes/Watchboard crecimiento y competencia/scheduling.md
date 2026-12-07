# Reliable, low-cost scheduling alternatives to GitHub Actions `schedule:` for Watchboard's 15-minute pipeline

Research date: 2026-12-07. Prices and limits are as shown on the vendor pages on that date. The Cloudflare limits page was last modified 2026-11-25 and the Workers pricing page 2026-12-03. Upstash and cron-job.org show no effective date.

Primary evidence from this repo: `gh run list` against `artemiopadilla/watchboard`, run 2026-12-07. Repo config read: `.github/workflows/light-scan.yml`, `update-data.yml`, `deploy.yml`, `wrangler.toml`, `worker/handlers/cron.ts`.

## 1. What GitHub documents about schedule delays and drops, what users report in 2025-2026, and which mitigations work

### Takeaway
GitHub's documentation says scheduled runs can be delayed under load, that the top of every hour is a high-load time, and that some queued jobs may be dropped. It promises no delivery time. Watchboard's own run history shows severe throttling. The 15-minute light scan ran about 4 times a day out of 96 slots (~4%) over seven weeks. The 14:00 UTC nightly typically starts around 21:40 to 23:25 UTC, 7.5 to 9.5 hours late. Reports in 2026 community threads match this pattern. Changing the cron minute, the documented mitigation, did not measurably help in the best-documented report. Triggering `workflow_dispatch` from an external cron did help.

### Cited Findings
**Official GitHub documentation**
- "The `schedule` event can be delayed during periods of high loads of GitHub Actions workflow runs. High load times include the start of every hour. If the load is sufficiently high enough, some queued jobs may be dropped. To decrease the chance of delay, schedule your workflow to run at a different time of the hour." — [GitHub Docs: Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
- The shortest schedule interval is 5 minutes. Schedules run only on the default branch. "In a public repository, scheduled workflows are automatically disabled when no repository activity has occurred in 60 days." — [GitHub Docs: Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
- GitHub status incidents in 2025 affected scheduled runs. On 2025-05-22, about 11% of runs were delayed by an average of 44 minutes. On 2025-09-24, processing of Actions webhooks and scheduled invocations was paused, and about 98% of events were eventually processed, which means about 2% were lost. These figures come from the search result summary of the githubstatus.com incident list; the individual incident pages were not opened. — [githubstatus.com incidents](https://www.githubstatus.com/incidents/cbdzqm5fw0fm) (search summary)

**Watchboard's own measured history** (`gh run list --workflow light-scan.yml --event schedule`, 2026-12-07)
- 200 scheduled light-scan runs between 2026-10-18 01:19 and 2026-12-07 04:13 UTC: **3.99 runs/day against 96 scheduled (≈4.2%)**. Median gap 5.5 h, maximum 25.6 h, minimum 1.9 h. Over the last three weeks (2026-11-16 to 2026-12-07) there were 60 runs, about 2.9 a day. Gaps of 6 to 9 hours are typical, for example 12-05 09:27 to 18:18 and 12-03 18:58 to 12-04 09:52 (≈15 h). Source: repo Actions API.
- Each scheduled light-scan run lasts only about 30 to 50 seconds from creation to completion (for example 2026-12-07 04:13:36 to 04:14:03). The bottleneck is entirely the trigger, not the work. Source: repo Actions API.
- Start times of the nightly `update-data.yml` (cron `0 14 * * *`) from 2026-11-11 to 2026-12-06 were mostly 20:24 to 23:25 UTC, i.e. **6.5 to 9.5 h late**. Outliers: 2026-11-24 01:32, 2026-12-01 04:32, 2026-12-02 12:20 and 2026-12-03 16:23. No run started on calendar days 2026-11-23 or 2026-11-30, so those slots were either dropped or ran 11 to 22 h late. The API listing does not show which slot a run belongs to, so this mapping is ambiguous. Source: repo Actions API.
- Of the 17 distinct cron entries across the repo's 14 scheduled workflows, 15 sit on minute `:00` (only `30 13` and `30 19` do not), including the light scan (`0,15,30,45`) and the nightly (`0 14`). Source: `grep` of `.github/workflows/*.yml`.

**Community reports in 2026**
- In GitHub Community discussion #185355 (opened 2026-01-26), a GitHub staff member (SrRyan) said a change from the previous week had been rolled back and that "any commit pushed to the default branch will resync the impacted scheduled workflows". Later reports in the thread: in April 2026, a `*/30` job ran at irregular 1 to 1.5 h intervals and a `*/5` job about every 40 to 50 min. In September 2026, one user got only 3 of about 49 ten-minute slots, later 5 of about 76, with gaps of 2 to 3 h, and said "Dropped runs left no trace anywhere in the UI." On 2026-11-23, a user got no scheduled runs at all for `7,22,37,52 * * * *`, and neither a resync commit nor re-enabling the workflow helped. In August 2026, several users said their schedules stopped after the 2026-08-26 Actions incidents. — [GitHub Community #185355](https://github.com/orgs/community/discussions/185355)
- In the same thread (September 2026), the user who switched to "an external cron service calling the `workflow_dispatch` REST endpoint" reported that every slot since arrived within about 35 seconds of the intended time. This is a single user's report. — [GitHub Community #185355](https://github.com/orgs/community/discussions/185355)
- Discussion #201738 (2026-07-13) reported a daily job "consistently delayed 8-14 hours, one day dropped entirely" on a new free account. Moving the cron from `0 22` to `7 22` still produced runs in the same 10:30 to 12:30 UTC window, 8.3 to 12.5 h late, so **the off-minute mitigation had no visible effect**. No GitHub staff replied. The accepted answer's theory of "new-account low-priority queue" is undocumented speculation, and another commenter said as much. — [GitHub Community #201738](https://github.com/orgs/community/discussions/201738)
- A HackerNoon article (Malek Damiri, 2026-11-04) restates the documented caveats: silent drops, the top-of-hour peak, the 60-day disable, and the 5-minute minimum. It recommends a scheduler with timing guarantees, a watchdog workflow that alerts when no successful run happened, and an external heartbeat ping. It gives no measurements. — [HackerNoon](https://hackernoon.com/your-github-actions-cron-job-can-disappear-without-failing)

### Inferences
- Watchboard's ~4% delivery rate (about 1 in 24 slots) is far worse than "delayed during high load". It looks like the platform is coalescing or dropping most scheduled runs for this repo. The project cannot fix that from inside GitHub.
- Off-minute crons cost nothing, so they are still worth applying: move `0,15,30,45` to something like `7,22,37,52`, and `0 14` to `23 13`. But #201738 and the 2026-11-23 report in #185355 (which already used `7,22,37,52`) show off-minute crons do not rescue a throttled repo. Treat this as hygiene, not a fix.
- The 60-day inactivity disable does not affect Watchboard, because bots commit to `main` many times a day.
- Neither GitHub documentation nor staff say `workflow_dispatch` or `repository_dispatch` runs are exempt from the schedule queue. The only evidence is one user's report of ~35 s latency, plus the general behaviour that dispatch events are API-driven and not part of the cron scheduler. Still, dispatched jobs need runners like any other job, so general Actions incidents still delay them.

### Gaps
- GitHub publishes no SLO, per-repo throttling policy or explanation for chronic under-delivery. Whether repo size, the number of scheduled workflows (14 here) or public-repo status affects priority is undocumented.
- The githubstatus.com 2025 figures come from a search-result summary; the individual incident pages were not opened.
- I found no independent measurement study of GitHub cron reliability, only anecdotal threads plus this repo's own data.

## 2. Alternatives: limits, cost and setup

### Takeaway
The cheapest reliable option is to reuse the Cloudflare account Watchboard already has. A Worker Cron Trigger, which can share the existing `*/15` push-worker trigger, calls `POST /repos/{owner}/{repo}/actions/workflows/light-scan.yml/dispatches` with a fine-grained PAT that has only "Actions: write" on this one repo. This costs $0, uses 96 of 5,000 API calls per hour, and needs no new vendor. cron-job.org (free) or Upstash QStash (free tier of 1,000 messages a day and 10 schedules) are viable second triggers for redundancy. Moving the whole light scan into a Worker is feasible later but larger, and probably needs Workers Paid ($5/month) for the subrequest count.

### Cited Findings
**(a) Cloudflare Workers Cron Triggers → GitHub dispatch**
- Free plan: **5 Cron Triggers per account**, **10 ms CPU** per cron invocation, **15 min wall-clock** for cron triggers, **50 subrequests** per invocation, 100,000 requests a day, 128 MB memory. Paid plan: 1,000 cron triggers, a 30 s default CPU limit (5 min max) for intervals under an hour, 10,000 subrequests. — [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/) (modified 2026-11-25)
- "Waiting on network requests (such as `fetch()` calls, KV reads, or database queries) does **not** count toward CPU time." A cron that only makes one or two `fetch()` calls fits comfortably inside the 10 ms free CPU limit. — [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- Cron Triggers run on UTC. Changes "may take several minutes (up to 15 minutes) to propagate" and "Scheduled invocations can be missed until propagation completes". Triggers "will run on underutilized machines". The page makes no other delivery guarantee. — [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- Workers Paid costs a $5/month minimum and includes 10M requests and 30M CPU-ms a month. The pricing example bills a 720-invocation-a-month cron for CPU only, with $0.00 in request charges. — [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) (modified 2026-12-03)
- Watchboard already runs `watchboard-push` (`wrangler.toml`), with `crons = ["*/15 * * * *"]`, a KV binding, and a `scheduled()` handler in `worker/index.ts` that polls RSS for push notifications. Source: repo.
- Workflow dispatch endpoint: `POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches`. The body takes `ref` (required) and `inputs` (≤25 properties). The workflow must declare `on: workflow_dispatch`. The endpoint now **returns 200 with `workflow_run_id`, `run_url`, `html_url`** (not 204), so the Worker can log or store the run it created. — [GitHub REST: workflows](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)
- Fine-grained PAT permissions: workflow dispatch needs **"Actions" repository permission, write**. `POST /repos/{owner}/{repo}/dispatches` (repository_dispatch) needs **"Contents" write**, which is much broader because it also allows pushing code. — [GitHub: permissions for fine-grained PATs](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)
- `light-scan.yml` already declares `workflow_dispatch: {}` and `concurrency: { group: hourly-light-scan, cancel-in-progress: false }`, so overlapping dispatches queue at most one pending run. Source: repo.

**(b) Hosted HTTP cron services**
- **cron-job.org**: "entirely free of charge". Jobs can run up to 60 times an hour. Requests time out after 30 s. POST bodies and arbitrary custom headers are allowed, except User-Agent and Connection. There is no per-account job limit beyond fair use. "We cannot give a promise or a guarantee on punctuality". Jobs failing more than 25 times may be auto-disabled. — [cron-job.org FAQ](https://cron-job.org/en/faq/)
- **Upstash QStash**: the free plan allows 1,000 messages a day and **10 active schedules**, and retries count as messages. Pay-as-you-go costs $1 per 100K messages. — [Upstash QStash pricing](https://upstash.com/pricing/qstash)
- One user in #185355 moved to "an external cron service" calling `workflow_dispatch` and reported ≤35 s latency on every slot. — [GitHub Community #185355](https://github.com/orgs/community/discussions/185355)
- In #201738, commenters suggested external-cron → `workflow_dispatch`/`repository_dispatch`, keeping the in-repo `schedule:` as a fallback. — [GitHub Community #201738](https://github.com/orgs/community/discussions/201738)

**(c) Running the light scan inside a Worker**
- `scripts/hourly-light-scan.ts` (615 lines) depends on Node `fs`, `fast-xml-parser`, `src/lib/keyword-match`, `realtime-sources` (Bluesky and Telegram), `triage-log`, `alerts-file`, GDACS, a tracker loader that reads `trackers/*/tracker.json` from disk, and a gazetteer rebuilt from every tracker's `map-points.json` (~5.4k entries). `src/lib/tracker-feeds.ts` holds about 34 feed URLs. Every run commits `public/_hourly/*` to `main`. Source: repo.
- Free Workers allow 50 subrequests per invocation and Paid allow 10,000. KV allows 1,000 writes a day on Free and 1M a month on Paid. R2's free tier covers 10 GB-month, 1M Class A and 10M Class B operations a month, and egress is free. — [Workers limits](https://developers.cloudflare.com/workers/platform/limits/); [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)

**(d) VPS, self-hosted runner, Fly.io**
- Not researched in depth. No primary sources were fetched for Fly.io Machines scheduling or VPS pricing (see Gaps).

**(e) GitHub API rate limits for dispatch**
- A PAT gets 5,000 requests an hour. `GITHUB_TOKEN` gets 1,000 an hour per repo. Secondary limits: 100 concurrent requests, 900 points a minute for REST (POST = 5 points), and about 80 content-creating requests a minute and 500 an hour. — [GitHub REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
- Dispatch payload limits: `workflow_dispatch` takes ≤25 inputs and ≤65,535 characters. `repository_dispatch` takes an `event_type` ≤100 characters and a `client_payload` of ≤10 top-level properties and ≤65,535 characters. Both require the workflow file on the default branch. — [GitHub Docs: Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)

### Inferences
**Comparison table** (built from the cited limits above; costs as of 2026-12)

| Option | Cost | Interval | Reliability evidence | Setup effort | Notes |
|---|---|---|---|---|---|
| GH `schedule:` (status quo) | $0 | 5 min min | ~4% delivered in this repo | none | documented drop risk |
| CF Worker cron → `workflow_dispatch` | $0 (Free) | 1 min | no SLA; anecdotal ≤35 s for external→dispatch | ~1 h: secret + 30 lines | reuses existing worker and cron slot; 96 API calls a day |
| cron-job.org → `workflow_dispatch` | $0 | 1 min | "no guarantee on punctuality" | 15 min in web UI | PAT stored at a third party; good as a backup trigger |
| Upstash QStash schedule → dispatch | $0 up to 1,000 msgs a day | cron | retries built in (count as messages) | 15 min | 96/day light scan + nightly fits the free tier |
| Light scan inside a Worker, dispatch only on hits | $0 to $5/mo | 1 min | no GH dependency for polling | days (port Node fs, gazetteer, state) | Free 50-subrequest cap is tight for ~34 feeds + Bluesky + Telegram + GDACS + KV; Paid removes it |
| VPS / self-hosted runner / Fly | ~$4-6/mo (unverified) | any | depends on ops | hours + maintenance | a self-hosted runner still waits for GH to deliver the `schedule` event, so it does not fix trigger loss |

- **Recommended path.**
  1. Add the GitHub dispatch to the existing `watchboard-push` scheduled handler, or to a second small worker, which uses another of the 5 free cron slots.
  2. Keep `schedule:` in `light-scan.yml` as a fallback, but move it off minute `:00`.
  3. Use the same mechanism for the nightly: a `0 14 * * *` Worker cron, or a branch on `event.cron`, dispatching `update-data.yml`. Its "resolve" phase already decides eligibility from `lastRun`, so a duplicate trigger from the leftover `schedule:` is harmless if it is idempotent. Verify that idempotence before relying on it.
- **Option (c) is the strategic one**, because 30-50 s of work does not need a 25 s `npm ci` VM plus a git commit every 15 minutes. It also changes the persistence model: KV or R2 instead of git commits, with `state.alerted` dedupe in KV. That is an ADR-level change per the repo's own rules. The light scan has no LLM call, so a Worker port is technically plausible, but the gazetteer (~5.4k entries built from all trackers) would have to be prebuilt at deploy time and loaded from KV or R2.
- Using `repository_dispatch` instead of `workflow_dispatch` is worse here: it needs Contents write on the token.
- Bot traffic stays far below GitHub's rate limits: 96 light-scan dispatches a day plus a few others, against 5,000 an hour.

### Gaps
- No sources were fetched for Fly.io scheduled Machines, EasyCron pricing, Hetzner or other VPS pricing, or QStash header forwarding for an `Authorization` header (QStash forwards custom headers via an `Upstash-Forward-*` prefix in its docs; not verified this session).
- Cloudflare publishes no delivery SLO or missed-invocation rate for Cron Triggers beyond the propagation caveat. I found no independent measurement of CF cron punctuality.
- It is unknown whether the Watchboard Cloudflare account is on Free or Paid. This decides whether option (c) fits within 50 subrequests.
- GitHub does not document that `workflow_dispatch` events bypass the schedule queue. The evidence is anecdotal.

## 3. Is GitHub Pages deploy latency a bottleneck? Cloudflare Pages, or serving fast-changing JSON from a Worker or R2

### Takeaway
Yes. Every deploy run takes about 15 to 20 minutes, and data commits (including `public/_hourly/**`) deliberately do not trigger deploys. So `alerts.json` and the triage log are only as fresh as the last explicit deploy, even after the scan writes them. Serving the fast-changing JSON (`alerts.json`, `gdacs.json`, triage log, latest events) from the existing Worker, backed by KV or R2, decouples breaking-news freshness from the static build. Moving the whole site to Cloudflare Pages is a separate, larger decision.

### Cited Findings
- Recent `deploy.yml` runs took 15 to 20 minutes from creation to completion, for example 2026-12-07 05:17:34 to 05:32:34 and 2026-12-06 23:48 to 2026-12-07 00:08. Source: repo Actions API.
- `deploy.yml` uses `paths-ignore` for `trackers/**`, `public/_hourly/**`, `public/_metrics/**`, `public/_social/**` and `public/_tracker-votes/**`. The reason given is that bursts of pushes twice wedged the deploy concurrency group (#193). Data reaches the site through the scan's explicit trigger-deploy job, the nightly's `workflow_run` and a daily schedule. Source: repo `deploy.yml` comments.
- The live-layer registry points the client at same-origin `/_hourly/alerts.json` and `/_hourly/gdacs.json` (`src/lib/live-layers.ts` lines 193 and 211), which the light scan writes every run. Source: repo.
- GitHub Pages limits: site ≤1 GB, deployment timeout 10 min, soft 100 GB/month bandwidth, soft 10 builds an hour. The builds limit "does not apply if you build and publish your site with a custom GitHub Actions workflow." — [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
- Cloudflare Pages Free plan: 500 builds a month, 1 concurrent build, 20-minute build timeout, **20,000 files per site** (100,000 on paid plans with `PAGES_WRANGLER_MAJOR_VERSION=4`), and 25 MiB per asset. — [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/)
- R2's free tier covers 10 GB-month, 1M Class A and 10M Class B operations a month, with free egress. KV Free allows 100k reads and 1k writes a day. — [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)

### Inferences
- The light scan is meant to run every 15 minutes, but `/_hourly/alerts.json` on the live site updates only when a deploy lands. Fixing the trigger alone does not fix freshness for readers. Two ways to close this:
  - The scan job uploads its JSON to R2 or KV (via the Cloudflare API with a scoped token), and the Worker serves `GET /hourly/alerts.json` with `Cache-Control: max-age=60` and CORS.
  - Under option (c), the Worker writes the JSON itself.

  Either way the client's registry URL changes to the Worker origin, and `connect-src` in `BaseLayout.astro` and `public/_headers` must include it. `live-layers.test.ts` enforces this.
- Cloudflare Pages' 500 builds a month is about 16 a day, too few for a deploy per data change but fine for the current cadence. The 20,000-file Free cap may be a blocker for a 125-tracker Astro site plus the pagefind index. The file count of `dist/` was not measured; check `find dist -type f | wc -l` before considering Pages. GitHub Pages' 10-min timeout covers the Pages *deployment* step only, so the 15-20 min total is mostly build time in Actions, not a Pages limit.
- The cheapest high-impact change is to keep GitHub Pages for the static site and move only the dynamic JSON to the Worker.

### Gaps
- Whether `wrangler pages deploy` uploads only changed files (hash-based, incremental) was not confirmed. The Pages limits page does not say.
- No breakdown of the 15-20 min deploy (build vs pagefind vs upload) was taken from run logs.

## 4. Minimal Cloudflare Worker cron that dispatches a workflow, with security notes

### Takeaway
About 30 lines in the existing `scheduled()` handler. Branch on `event.cron`, POST to the dispatches endpoint with a fine-grained PAT that has only Actions: write on one repo, stored as a Wrangler secret. Log the returned `workflow_run_id` to KV, and alert when dispatch fails. Keep the GitHub `schedule:` as a fallback and the workflow's concurrency group as the dedupe.

### Cited Findings
- Endpoint, the 200 response with `workflow_run_id`, and the `ref`/`inputs` body. — [GitHub REST: workflows](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)
- Required fine-grained permission: Actions (write). — [GitHub fine-grained PAT permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)
- CPU time excludes `fetch()` waits (10 ms Free CPU is enough), and there are 5 cron triggers per Free account. — [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- Trigger changes take up to 15 min to propagate, and invocations can be missed until then. — [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)

### Inferences (design sketch, described rather than full code)
- **wrangler.toml:** `crons = ["*/15 * * * *", "23 13 * * *"]`. The first entry already exists, and the second is for the nightly. Every cron expression on the account counts against the 5 free cron triggers. Add `GH_DISPATCH_TOKEN` with `wrangler secret put GH_DISPATCH_TOKEN`, never in `[vars]` (the file currently has `[vars]` with only `VAPID_SUBJECT`).
- **Handler:** `scheduled(event, env, ctx)` keeps the existing push-RSS work and adds `ctx.waitUntil(dispatch(env, workflowFor(event.cron)))`. The `dispatch` function:
  - POSTs `https://api.github.com/repos/<owner>/<repo>/actions/workflows/<file>.yml/dispatches` with body `{"ref":"main"}`.
  - Sends headers `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28` and a `User-Agent` such as `watchboard-scheduler`. GitHub's REST API requires a User-Agent; that is from general GitHub API documentation and was not re-fetched here.
  - On 200, writes `{at, runId}` to KV under `dispatch:last:<workflow>`.
  - On non-2xx, logs the error and does not retry inside the 15-min window, because the next tick retries.
- **Dedupe/overlap:** rely on `concurrency: hourly-light-scan` (queues one pending run). Optionally, the Worker first GETs `/actions/runs?status=in_progress` and skips if one is running, at 1 point per call.
- **Fallback:** keep `schedule:` in `light-scan.yml`, moved to off-minutes, so a Worker outage degrades to today's behaviour instead of zero runs.
- **Observability:** extend `credential-canary.yml` (daily) to check that `GH_DISPATCH_TOKEN` is still valid and that `dispatch:last:light-scan` is less than 30 min old, via a Worker `/health` route. Alert `TELEGRAM_ALERT_CHAT_ID`, never the public channel, per CLAUDE.md. This matches the repo's "verify the artefact, not the exit code" rule in `docs/silent-failure-patterns.md`.
- **Security notes:**
  1. Use a fine-grained PAT scoped to *only* this repository, with *only* Actions: write (plus the implicit Metadata: read). Avoid a classic PAT, which needs the full `repo` scope.
  2. Actions: write can also cancel or re-run runs and dispatch *any* `workflow_dispatch` workflow in the repo. That includes Claude Code Action workflows that consume the Max-subscription OAuth token. So a leaked token means quota burn and spam runs, not code changes. Mitigations: hard-code the workflow allowlist in the Worker, and expose no HTTP route that triggers a dispatch from request input.
  3. Set the token's expiry, which forces rotation, and put the expiry date in `docs/runbooks/secrets-and-variables.md`.
  4. A GitHub App installation token instead of a PAT is stronger: short-lived, and not tied to a person's account. It needs JWT signing in the Worker, which is more code.
  5. If inputs are ever passed, validate them in the workflow. Never interpolate `${{ inputs.x }}` directly into `run:` shell.
  6. If a third party such as cron-job.org or QStash is used as a backup trigger, it holds the PAT in its job config. Give it a separate token so it can be revoked independently.

### Gaps
- The exact `User-Agent` requirement and response headers were not re-verified this session.
- The Worker's current CPU use per tick (web-push encryption in the existing handler) was not measured. It matters only if the account is on Free (10 ms CPU), where the push work plus extra dispatch logic could approach the limit. Dispatch itself is I/O-bound.
