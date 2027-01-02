# Runbook — secrets and repo variables

Every credential the GitHub Actions workflows read, what breaks without it,
and what is configured today.

Generated against the repo on **2026-10-14** by grepping `secrets.*` and
`vars.*` out of `.github/workflows/*.yml` and comparing with `gh secret list`
/ `gh variable list`. The *names* are listed here; values live only in
GitHub. Re-check with:

```bash
gh secret list                 # names only — values are never readable
gh variable list               # names AND values (variables are not secret)
```

**Re-checked 2026-12-19** (security audit, step 12a). `gh secret list` and
`gh variable list` could not be read from the audit session, so every status
changed that day was verified from what the secret *does*, live, and the
evidence is written next to it: a masked `***` for the name in a run log
(the value is non-empty), a Worker route answering as configured, or a
metrics file holding data only that credential can fetch.

**Variables re-checked 2026-12-20** from run logs, since that session could
not read `gh variable list` either: see "Variables" below for what the logs
show and what only the owner's `gh variable list` can settle.

`docs/self-hosting.md` is the companion table: it is generated from
`process.env.*` reads in the code and gated in CI by
`scripts/list-env-vars.ts --check`. **That file is for someone running their
own copy. This file is for operating *this* repo's automation.**

---

## Where to set them

*Settings → Secrets and variables → Actions*, then the **Secrets** or
**Variables** tab. Or from the CLI:

```bash
gh secret set NAME               # prompts, nothing echoed to the terminal
gh variable set NAME --body value
```

**Secrets** are write-only and masked in logs. **Variables** are plain text,
visible in logs and to anyone who can read the repo — so a variable is for a
switch or an id, never for a token.

---

## Secrets

| secret | status | without it | workflows |
| --- | --- | --- | --- |
| `CLAUDE_CODE_OAUTH_TOKEN` | **set** | every AI workflow dies. This is the Max-subscription OAuth token, which is why there are no per-token API costs | batch-init-trackers, credential-canary, hourly-scan, init-tracker, seed-tracker, tracker-lifecycle, translate-data, update-data, video-formats |
| `CLAUDE_FALLBACK_OAUTH_TOKEN` | **optional** | nothing changes: when the subscription's limit runs out, the AI jobs wait for the reset. With it, the nightly's most pressing topics and the heavy scan go on with another Max account's token. See "When the Claude plan runs out" below | hourly-scan, light-scan, update-data |
| `TELEGRAM_BOT_TOKEN` | **set** | no alerts and no channel posts | 10 workflows |
| `TELEGRAM_ALERT_CHAT_ID` | **set** | infra alerts go nowhere — failures become silent | 9 workflows |
| `TELEGRAM_CHANNEL_ID` | **set** | no public channel posts | 6 workflows |
| `BLUESKY_HANDLE` / `BLUESKY_PASSWORD` | **set** | no Bluesky posts; the daily video loses its only always-on destination, and light-scan alerts go to Telegram only | credential-canary, daily-video, light-scan, post-social-queue, video-formats |
| `X_API_KEY` / `X_API_SECRET` / `X_ACCESS_TOKEN` / `X_ACCESS_TOKEN_SECRET` | **set** | no X posts | post-social-queue, weekly-digest, x-api-check |
| `ELEVENLABS_API_KEY` | **set** | the legacy briefs (breaking and progress, only with `VIDEO_FORMAT=legacy`) ship **silent** with a `::warning::`, and the job turns red at the end. The new formats (`video-formats.yml`) never use it: their voice is Kokoro on the runner | daily-video |
| `PUBLIC_POSTHOG_KEY` | **set** | no analytics, and no CSP-violation reporting (it is the sink — see `src/lib/csp-report.ts`) | credential-canary, deploy |
| `META_PAGE_ACCESS_TOKEN` | **MISSING** | Instagram Reels and Facebook stay no-op. Needs `META_IG_USER_ID` / `META_FB_PAGE_ID` as variables too | daily-video |
| `LINKEDIN_ACCESS_TOKEN` / `LINKEDIN_ORG_ID` | **MISSING**, and that is correct | nothing: no code reads them. Their only reader, `scripts/post-social.ts`, ran in no workflow and was deleted (review 2026-12, H-01); `weekly-digest.yml` mentions them only in a commented-out step | none |
| `NEWSLETTER_SECRET` | **MISSING**, and that is correct | nothing: no workflow reads it (the relaunched newsletter uses `RESEND_API_KEY` instead) (the Worker's unsubscribe link still accepts it as a fallback signing secret) | none |
| `RESEND_API_KEY` | **set** (verified 2026-12-19: `newsletter.yml` run 49479871576 of 2026-12-15 logs `RESEND_API_KEY: ***`) | `newsletter.yml` warns and sends nothing; the step summary still lists the issues that would go out. Same key as the Worker secret of the same name | newsletter |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `AI_PROVIDER` | **MISSING**, and that is correct | only the legacy `backfill` path reads these (the token that covers for the plan is `CLAUDE_FALLBACK_OAUTH_TOKEN`, above). The nightly pipeline runs on OAuth. Setting these would start billing per token for no benefit | backfill |
| `ALERTS_SECRET` | **set** (verified 2026-12-19: light-scan run 50519149113 logs `ALERTS_SECRET: ***` in "Publish alerts.json", and `GET push.watchboard.dev/alerts` answered 200 with `Last-Modified` 17:46:17 UTC, that run's POST) | the light scan does not publish `alerts.json` to `push.watchboard.dev/alerts`; its "Publish alerts.json" step warns and the site keeps the static copy, which only changes on a deploy (~200 min late). Must equal the Worker secret of the same name — see "`ALERTS_SECRET`" below | light-scan |
| `TRAFFIC_TOKEN` | **set** (verified 2026-12-19: `public/_metrics/github-traffic.json` updated 2026-12-19T05:45Z with daily views from 2026-11-30, which only `/traffic` returns) | GitHub's 14-day traffic (views, clones, referrers) is not archived and is lost after two weeks. The workflow `GITHUB_TOKEN` cannot read `/traffic`: it needs a fine-grained PAT on this repo only with **Administration: read** | metrics-daily |
| `POSTHOG_PERSONAL_API_KEY` | **set** (verified 2026-12-19: `public/_metrics/audience.json` has `visitors` 71, 88 and 11 for 17–19 Dec, read from PostHog's query API) | `audience.json` has no site visitors and `utmClicks` in `public/_social/history.json` stays a constant 0 that is not a measurement. A PostHog personal API key with `query:read`; needs the `POSTHOG_PROJECT_ID` variable too. Not the public `PUBLIC_POSTHOG_KEY` | metrics-daily |
| `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET` / `YOUTUBE_REFRESH_TOKEN` | **MISSING** | YouTube Shorts stays disabled; the adapter logs why and the video posts normally everywhere else | daily-video (after #325) |
| `TELEGRAM_CHANNEL_ID_ES` | **set** (verified 2026-12-24: `telegram-sent-es.json` on `state/telegram` records a send at 21:39 UTC that day) | without it, nothing in Spanish goes to Telegram: tracker updates, Spanish-headline light-scan alerts and the Spanish video cut stay off with a `::warning::`. Spanish-headline alerts are then not posted anywhere (they never go to the English channel) | telegram-notify, light-scan, daily-video, video-formats, hourly-scan (asks the act agent for the Spanish sentence only when set), credential-canary |
| `BLUESKY_HANDLE_ES` / `BLUESKY_PASSWORD_ES` | **set** (verified 2026-12-24: `public/_social/history.json` has a `bluesky_es` post at 22:00 UTC that day) | without them, no Spanish Bluesky posts: the nightly drafts no Spanish queue entries, the Spanish poster step warns and touches nothing, Spanish alerts and the Spanish video skip Bluesky | update-data (only as a yes/no), post-social-queue, light-scan, daily-video, credential-canary |

### Cloudflare — the Worker deploy (no longer dormant)

`CLOUDFLARE_API_TOKEN` sat **set but read by zero workflows** from April to
December 2026. Since review 2026-12 (C-03) it is read by
`.github/workflows/deploy-worker.yml`, which deploys `worker/**` +
`wrangler.toml` to `push.watchboard.dev` on every push to `main` that touches
them. It needs a partner, set by December 2026:

| secret | status | without it | workflows |
| --- | --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | **set** (verify it still has the permissions below) | the Worker is not deployed; the job warns and the step summary says "Worker deploy skipped". `kv-newsletter-audit` (manual) warns and reads nothing | deploy-worker, kv-newsletter-audit |
| `CLOUDFLARE_ACCOUNT_ID` | **set** (verified 2026-12-19: `deploy-worker.yml` run 49476620640 of 2026-12-15 logs `CLOUDFLARE_ACCOUNT_ID: ***` and "Uploaded watchboard-push") | same — both are required, a partial pair deploys nothing | deploy-worker, kv-newsletter-audit |

The token needs the **"Edit Cloudflare Workers"** template permissions
(Workers Scripts: Edit, Workers KV Storage: Edit, Workers Routes: Edit on the
`watchboard.dev` zone, Account Settings: Read). The account id is on the
Workers overview page in the Cloudflare dashboard.

**The first CI deploy replaces whatever was deployed by hand.** Nothing in the
repo records what is live today, so before setting `CLOUDFLARE_ACCOUNT_ID`,
compare the dashboard's current script with `worker/` if that matters to you.
Secrets set with `wrangler secret put` survive a deploy; `[vars]` in
`wrangler.toml` overwrite dashboard vars of the same name.

After a deploy the workflow checks the edge, not the exit code: `POST /cron`
without a secret must answer **401** and `GET /health` must return the
scheduler status, or the job turns red.

### The one rule that is not a preference

`TELEGRAM_ALERT_CHAT_ID` is the **private ops chat**. `TELEGRAM_CHANNEL_ID`
is the **public content channel with outside subscribers**.

Infra alerts — failures, stale data, credential problems — go to
`TELEGRAM_ALERT_CHAT_ID`. **Never** to `TELEGRAM_CHANNEL_ID`. Sending a
stack trace to the public channel is not a cosmetic mistake; it tells
subscribers, and anyone they forward it to, exactly which part of the
pipeline is broken.

---

## When the Claude plan runs out

Every AI job runs on the Max subscription (`CLAUDE_CODE_OAUTH_TOKEN`). On
2026-12-25 its seven-day window ran out 59 hours before the reset, and nothing
could update until then. `CLAUDE_FALLBACK_OAUTH_TOKEN` lets two jobs go on
with a second Max account's token:

- **Nightly**: up to `CLAUDE_FALLBACK_NIGHTLY_MAX` topics (6).
- **Heavy scan**: its triage and the first `CLAUDE_FALLBACK_SCAN_MAX` updates
  (3), only for a candidate ≥ 0.85 and at most every 6 hours. The scheduled
  run never uses the other token; a manual run does.

A session always tries the primary subscription first. The other token is
used only when that session reported that the plan's limit cut it off, never
after a crash or a turn limit (`scripts/ci/claude-fallback.ts`). The night
shrinks to those topics only when the weekly window is the one that rejected
the probe. A five-hour cutoff resets within hours, so it does not. Translations,
videos, the social writer, the KPI rotation, self-heal and the rest never use
it: they wait.

The second account must be a different Max subscription, with its own weekly
window. Another `claude setup-token` from the same account spends the same
quota and would be cut off the same way. The nightly keeps the primary
account's quota reading, so a healthy second session does not make the
pipeline think the first plan recovered.

**To turn it on** (the owner does this; the token never goes in a chat, an
issue or a commit):

1. Sign in to the other Max account and run `claude setup-token`.
2. In this repository: Settings, Secrets and variables, Actions, New
   repository secret, name `CLAUDE_FALLBACK_OAUTH_TOKEN`.

**To turn it off**, delete the secret. The ops chat says so when the nightly
starts on the other account, and each run's summary lists the sessions that
used it.

## Worker secrets (`push.watchboard.dev`)

These live on the Cloudflare Worker, not in GitHub. Set them from a checkout
with `npx wrangler secret put NAME` (prompts, nothing echoed), list names with
`npx wrangler secret list`. **Never** put them under `[vars]` in
`wrangler.toml` — that file is public and `[vars]` are plain text.

| secret | status | without it |
| --- | --- | --- |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | set (by hand, before this runbook) | no web push |
| `GITHUB_DISPATCH_TOKEN` | set 2026-12-15 (no expiration — **rotate it to one with an expiry**, see below; verified 2026-12-19: `/health` shows `light-scan.yml` dispatched 17:45:14 UTC, `ok: true`, status 204) | the external scheduler logs a warning every 15 min and dispatches nothing: the light scan falls back to GitHub's own schedule, which ran 3–4 of 96 slots a day in December 2026 |
| `CRON_SECRET` | **MISSING** (optional) | `POST /cron` answers 401 to everyone. The cron trigger still polls RSS every 15 min on its own; the route is only for a manual poll |
| `ALERTS_SECRET` | **set** (verified 2026-12-19: `GET /alerts` 200, stored 17:46:17 UTC by that light scan) | `POST /alerts` answers 503, nothing new is stored, and `GET /alerts` answers 404 (or 503 once its last copy is 2 h old), so the site falls back to the static `alerts.json` |
| `RESEND_API_KEY` | **set** (verified 2026-12-19: `GET /newsletter/status` answers `"configured":true`) | `POST /newsletter/subscribe` answers 503 before reading the body, `GET /newsletter/status` says `configured: false`, and the `/newsletter/` form stays "coming soon" |

### `GITHUB_DISPATCH_TOKEN` — the external scheduler (decision D1)

GitHub drops most `schedule:` runs for this repo, so the Worker's 15-minute
cron trigger calls `workflow_dispatch` instead (`worker/handlers/dispatch.ts`):

| workflow | Worker slot (UTC) | GitHub `schedule:` kept as fallback |
| --- | --- | --- |
| `light-scan.yml` | :00 :15 :30 :45 | `7 * * * *` (hourly fallback); its `guard` job skips a schedule run when a dispatched run was created in the last 15 min |
| `post-social-queue.yml` | 08:00 13:00 18:00 22:00 | unchanged; a second run in the slot finds nothing due (per-platform `postedTo`, `ref: main`, `main-commits` concurrency) |

`hourly-scan.yml` and `update-data.yml` are **not** dispatched yet: they check
out the event SHA, so a late GitHub schedule run queued behind a dispatched one
would redo the work from stale state and spend the Claude quota twice. Each
needs the same guard as `light-scan.yml` first. The list is hard-coded in the
Worker; no HTTP route can trigger a dispatch.

**What the token may do.** A fine-grained PAT, **only this repository**, with
**only `Actions: Read and write`** (Metadata: read is added automatically).
That permission can dispatch, cancel and re-run *any* workflow here, including
the Claude Code Action ones that draw on the Max quota — so a leaked token
means quota burn and spam runs, not code changes. Never a classic PAT (it
needs the whole `repo` scope). If a third-party cron is ever added as a second
trigger, give it its own token so either can be revoked alone.

**Create or recreate it.** The current token (2026-12-15) has **no
expiration**. Recommendation of the 2026-12-19 security audit: replace it
with one that expires (GitHub offers up to a year for fine-grained tokens;
90 days is what `wrangler.toml` documents) and put the expiry in the table
below, so a leaked copy stops working on its own. The delivery canary
already alerts the ops chat within 3 h of the token expiring, so an expiry
cannot fail silently. Until then, review it once a year: it must still have
only *Actions: Read and write* on this repository. Revoke it and create a new
one as below if it may have leaked.

1. GitHub → *Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token*.
   Resource owner `ArtemioPadilla`; *Repository access → Only select
   repositories → watchboard*; *Repository permissions → Actions → Read and
   write*; nothing else.
2. From a checkout: `npx wrangler secret put GITHUB_DISPATCH_TOKEN` and paste
   it. Takes effect on the next tick, no deploy needed.
3. Verify the artefact, not the command: after the next quarter hour,

   ```bash
   curl -s https://push.watchboard.dev/health | jq .dispatch
   # configured: true, and light-scan.yml with ok: true, status 200 or 204,
   # and an `at` later than the rotation
   gh run list --workflow=light-scan.yml --event=workflow_dispatch --limit 3
   ```

4. Delete the old token on GitHub.
5. Write the new creation date here.

| token | created | expires | review |
| --- | --- | --- | --- |
| `GITHUB_DISPATCH_TOKEN` | 2026-12-15 (fine-grained, this repo only, Actions: Read and write) | never | yearly: still only *Actions: Read and write* on this repo; revoke and recreate if it may have leaked |

**How you find out it stopped working.** An expired or revoked token makes
GitHub answer 401; the Worker logs `[dispatch] light-scan.yml failed: HTTP 401`
and records `ok: false` in KV, which `GET /health` shows. Every light-scan run
that then has to run from the GitHub schedule prints a
`::warning::No workflow_dispatch run …` annotation. The credential canary's
`delivery` job (every 3 h, `scripts/metrics/delivery-canary.ts`, check
`scheduler`) reads `/health` and alerts the private ops chat
(`TELEGRAM_ALERT_CHAT_ID`, never the public channel) when
`dispatch.workflows["light-scan.yml"]` is missing, has `ok: false`, or its
`at` is older than 30 minutes (`SCHEDULER_MAX_AGE_MIN`), or when `/health`
does not answer. The same check by hand:

```bash
last=$(curl -s --max-time 15 https://push.watchboard.dev/health \
  | jq -r '.dispatch.workflows["light-scan.yml"] | select(.ok) | .at // empty')
# broken when $last is empty or older than 30 minutes
gh workflow run credential-canary.yml -f break_check=scheduler   # proves the alert fires
```

### `CRON_SECRET`

`POST /cron` runs a full RSS poll and push fan-out. It used to be open to
anyone; it now requires `Authorization: Bearer <CRON_SECRET>` and answers 401
otherwise — including while the secret is unset, which is the intended state
unless you want to trigger a poll by hand:

```bash
npx wrangler secret put CRON_SECRET
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://push.watchboard.dev/cron
```

### Readers' reports (`/report/`, `/es/reportar/`)

`POST push.watchboard.dev/report` keeps each report in KV for 30 days at most
(`report:new:*`). The `delivery` job of `credential-canary.yml` collects them every 3 h
with `ALERTS_SECRET` (`scripts/ci/forward-reports.ts`), sends each one to the private ops
chat and deletes it. To get them at once, set two **Worker** secrets, optional:
`npx wrangler secret put TELEGRAM_BOT_TOKEN` and `TELEGRAM_ALERT_CHAT_ID`; then nothing is
stored. With neither these nor `ALERTS_SECRET` the form says it cannot take the report.
`/.well-known/security.txt` also names GitHub's private advisories, which have to be on:
repository Settings, Security, "Private vulnerability reporting".

### `ALERTS_SECRET` — live alerts without a redeploy (P-08)

The `alerts.json` the light scan writes every 15 min (to `state/light-scan`
since ADR-0005, not `main`) only reaches the static site with the next
deploy: 200 min late at the median. Now `light-scan.yml` POSTs the file to
the Worker right after the state push (`scripts/ci/publish-alerts.ts`), the Worker stores it
in KV (`PUSH_SUBSCRIPTIONS`, key `alerts:latest`, ~96 writes a day) and serves
it at `GET https://push.watchboard.dev/alerts` (ETag, 60 s cache, CORS for
`https://watchboard.dev` only). `useAlerts.ts` reads that first and falls back
to the static `/_hourly/alerts.json`.

It is a shared secret, not a Cloudflare API token, on purpose: the only
Cloudflare token the repo has can deploy the Worker and edit every KV
namespace, and the light scan runs `npm ci` and parses outside feeds 96 times
a day. `ALERTS_SECRET` can replace that one document, after the Worker has
checked its shape and size, and nothing else. Set the **same value** in both
places:

```bash
openssl rand -hex 32                     # generate once, paste in both prompts
npx wrangler secret put ALERTS_SECRET    # the Worker
gh secret set ALERTS_SECRET              # the repo (read by light-scan.yml)
```

Order does not matter, but until both exist the step says which side is
missing: no repo secret = `::warning::` and a no-op; repo secret but no Worker
secret = the Worker answers 503 and the step fails; different values = 401 and
the step fails. The Worker must also run the code with the `/alerts` route
(deployed by `deploy-worker.yml`, which needs `CLOUDFLARE_ACCOUNT_ID`); before
that the step fails with a 404 hint. Check it by hand:

```bash
curl -sI https://push.watchboard.dev/alerts   # 200 + ETag once the first scan has posted
```

### Newsletter (relaunch with double opt-in)

The newsletter was retired in #409 (it stored addresses and never sent
anything). It is back, built per docs/proposals/newsletter.md, at zero cost on
**Resend's free tier** (checked 2026-12-14: 3,000 transactional emails a month
and 100 a day for the confirmations; marketing up to 1,000 contacts, 3
segments, no send cap). The list lives at Resend; Watchboard keeps an address
only while its confirmation is pending (≤ 48 h, KV prefix `nl-pending:`).
The `newsletter:` keys of the old form are never read or written by the new
code and are never emailed.

Why Resend and not Kit (the proposal's first pick): Kit cannot send our
confirmation email and its API documents no double opt-in, so double opt-in
would hang on a form setting in Kit's dashboard that nothing in the repo can
check. Resend sends the confirmation the Worker writes, keeps the confirmed
list, and gives every broadcast a one-click unsubscribe
(`{{{RESEND_UNSUBSCRIBE_URL}}}`) and a per-topic preference page.

Until all of this is done, everything is a no-op with a warning: the form
says "coming soon", `POST /newsletter/subscribe` answers 503, and
`newsletter.yml` sends nothing.

1. Create a free account at resend.com and **verify the sending domain**
   `watchboard.dev` (Domains → Add; add the SPF/DKIM records in Cloudflare
   DNS, and a DMARC record if there is none). Leave open and click tracking
   **off** — the privacy notice says links carry campaign-level utm only.
2. Create an API key with **Full access** (sending, contacts and broadcasts).
3. Store it in both places:

   ```bash
   npx wrangler secret put RESEND_API_KEY   # the Worker (double opt-in)
   gh secret set RESEND_API_KEY             # the repo (newsletter.yml)
   ```

4. Set the postal address for the footer (CAN-SPAM; a PO box works):
   `gh variable set NEWSLETTER_POSTAL_ADDRESS --body "…"`.
5. Create the segments and topics once:
   `gh workflow run newsletter.yml -f mode=setup` (names are in
   `src/lib/newsletter.ts`; the Worker and the sender look them up by name).
6. Check the privacy notice (`/privacy/`, `/es/privacidad/`) — it names
   `admin@watchboard.dev` as the contact for data requests — and the Worker
   deploy (`deploy-worker.yml`, needs `CLOUDFLARE_ACCOUNT_ID`).
7. Subscribe yourself on `/newsletter/`, confirm, then
   `gh workflow run newsletter.yml -f mode=draft` and read the drafts in
   Resend. Scheduled runs (Sundays 18:17 UTC) keep creating drafts until you
   set `NEWSLETTER_SEND_MODE=send`.
8. Delete the old `newsletter:` KV keys on the date you choose (proposal,
   step 5); `kv-newsletter-audit.yml` counts them first. As of 2026-12-19
   that workflow has **never run** and the keys are still there. In order:
   1. `gh workflow run kv-newsletter-audit.yml` — read-only, prints only
      counts (keys, `subscribedAt` range, fields, per month), never an
      address or a key name; read its step summary.
   2. Decide the date (privacy notice: those addresses were collected with
      no notice and never emailed; they are never added to Resend).
   3. Delete them from a checkout with your own Cloudflare login, not from
      CI (no workflow has a delete step, on purpose):
      `npx wrangler kv key list --binding PUSH_SUBSCRIPTIONS --prefix newsletter: --remote`
      then `npx wrangler kv bulk delete keys.json --binding PUSH_SUBSCRIPTIONS --remote`
      (`keys.json`: a JSON array of those key names; delete the file afterwards).
   4. Re-run the audit: it must report 0 keys.

```bash
curl -s https://push.watchboard.dev/newsletter/status   # {"configured":true,…} once the Worker has the key
```

---

## Variables

**Which variables are set has to come from `gh variable list`, run by the
owner.** The Actions-variables API answers 403 to the cloud sessions that
maintain this file, and what this paragraph said until 2026-12-20 was wrong:
it listed nineteen names as "returned by the security audit's `gh variable
list`" on 2026-12-19, while the top of this file says that audit could not
read the list. The nineteen were the `vars.*` names in the workflows (the 22
they read on 2026-12-20 minus the three newest, `KPI_REFRESH_ADAPTIVE`,
`NIGHTLY_MAX_TRACKERS` and `PULSE_MAX_PER_NIGHT`) — a list of what is *read*,
not of what is *set*. `CLAUDE.md` named five on the same day, with no source
either.

```bash
gh variable list --repo ArtemioPadilla/watchboard   # the only complete answer
```

What a session can check is a run log. A step that passes a variable through
`env:` prints the value it received (variables are not masked), and an unset
one prints empty. Read that way — a snapshot of each run, not of today:

| variable | in the run log | run |
| --- | --- | --- |
| `X_POSTING_ENABLED` | `true` | post-social-queue 50546891237, 2026-12-19 |
| `X_AUTO_MODE` | `rules` | same run |
| `TRACKER_DRAFTS_PER_WEEK` | `5` | tracker-lifecycle 50475479652, 2026-12-19 |
| `LIGHT_SCAN_MAX_AGE_MIN` | `30` | credential-canary 50558233335 (delivery job), 2026-12-20 |
| `POSTHOG_PROJECT_ID` | a numeric id | metrics-daily 50450538005, 2026-12-19 |
| `NEWSLETTER_POSTAL_ADDRESS` | has a value | newsletter 49479871576, 2026-12-15 |
| `POSTHOG_API_HOST` | empty | metrics-daily 50450538005, 2026-12-19 |
| `KPI_REFRESH_TRACKERS` | empty | kpi-refresh 50465491876, 2026-12-19 |
| `VIDEO_FORMAT` | empty | video-formats 50564148134, 2026-12-20 |
| `VIDEO_CUT`, `META_IG_USER_ID`, `META_FB_PAGE_ID`, `ELEVENLABS_VOICE_EN`, `ELEVENLABS_VOICE_ES` | empty | daily-video 50558282397, 2026-12-20 |
| `NEWSLETTER_FROM`, `NEWSLETTER_SEND_MODE` | empty | newsletter 49479871576, 2026-12-15 |

No log shows the other six. `CLAUDE_MODEL` is expanded inside `claude_args`,
where `--model claude-sonnet-5-6` reads the same whether it is the default or
the variable; `DECIDER_PREFILTER` and `ENABLE_FRESHNESS_CHECK` are read only
in `if:` expressions; `KPI_REFRESH_ADAPTIVE`, `NIGHTLY_MAX_TRACKERS` and
`PULSE_MAX_PER_NIGHT` reached their workflows on 2026-12-19, after the runs
above. To re-check one: `gh run view <id> --log | grep '<NAME>:'` on a recent
run of the workflow in the last column of the table below.

A variable that is not set falls back to its default, which is why some
features look broken when they are simply switched off.

| variable | default when unset | set it to | workflow |
| --- | --- | --- | --- |
| `X_POSTING_ENABLED` | X posting off, and nothing announced in the ops chat | `true` turns the X poster on (human approvals only, unless `X_AUTO_MODE=rules`). Read `true` on 15 Dec 2026. See "X" below | post-social-queue, update-data (notifier) |
| `X_AUTO_MODE` | **X posts only what a human approved in `/social/`** | `rules` once the preview reads well: X posts the rules judge's approvals itself — digest, data_viz, contested, cross_tracker, never breaking; English, text only, no repeats; ≤ 3 a day, 3 h apart; within budget. See "X" below | post-social-queue |
| `X_ALLOW_AUTO_APPROVED` | — | **retired, delete it.** Ignored (with a warning) since `X_AUTO_MODE` replaced it | — |
| `DECIDER_PREFILTER` | the heavy scan's decision-model prefilter runs whenever there are ≥ 3 candidates; its own gate (`src/lib/decider-gate.ts`) decides whether it may drop anything (closed = it only lists what it would drop) | `off` skips the prefilter steps entirely (kill switch; any other value = on). Read in `hourly-scan.yml` ("Count candidates for the decision model") | hourly-scan |
| `CLAUDE_MODEL` | `claude-sonnet-5-6` (`DEFAULT_CLAUDE_MODEL` in `scripts/lib/model.ts`, which a test holds every workflow to) | nothing, normally. Set it to move every agent to another model without a commit: all 12 workflows with a `claude-code-action` step pass `--model ${{ vars.CLAUDE_MODEL \|\| '<default>' }}` (the nightly's "Generate social queue via Claude" step is the one that does not yet, `MODEL_PENDING` in `tests/ci/agent-workflows.test.ts`) | batch-init-trackers, credential-canary, hourly-scan, init-tracker, kpi-refresh, seed-tracker, self-heal, self-review, tracker-lifecycle, translate-data, update-data, video-formats |
| `CLAUDE_FALLBACK_NIGHTLY_MAX` | **6**: with `CLAUDE_FALLBACK_OAUTH_TOKEN` set and the plan spent, a night updates at most 6 topics with the other account, shortest cadence first (`scripts/lib/claude-fallback-limits.ts`) | a whole number; `0` keeps the nightly off the other account | update-data |
| `CLAUDE_FALLBACK_SCAN_MAX` | **3**: the same for the updates of one heavy scan | a whole number; `0` keeps the updates off the other account (its triage still uses it) | hourly-scan |
| `PULSE_MAX_PER_NIGHT` | **8**: the activity pulse pulls at most 8 trackers a night forward of their cadence (`scripts/self-heal/pulse.ts`; the quota guard still applies to them) | an integer 0–50. `0` turns the pulls off (cadences still adapt and prompts still get the headlines); anything else that is not an integer falls back to 8 with a `::warning::` | update-data |
| `NIGHTLY_MAX_TRACKERS` | **45**: the nightly takes at most 45 trackers by cadence (whole intervals overdue first, then the busiest in 7 days, then the longest since a nightly, `scripts/lib/nightly-order.ts`; the rest stay due for the next night). The pulse's pulls come on top | a positive integer; anything else falls back to 45 | update-data |
| `SAVINGS_MODE` | **on** (`SAVINGS_MODE_DEFAULT` in `scripts/ci/savings-mode.ts`): the nightly takes at most 16 trackers by cadence and 2 from the pulse, each nightly session is asked to stay within 14 searches and 16 pages, and the light scan starts the heavy scan at most 6 times a day (2 per 6 h; 3 h apart with a candidate ≥ 0.85, 5 h without) | `off` brings back the full limits (45, 8, no ceiling, 14 a day). `NIGHTLY_MAX_TRACKERS` and `PULSE_MAX_PER_NIGHT` still win when set | light-scan, hourly-scan, update-data |
| `META_IG_USER_ID` | Instagram adapter disabled | your Instagram professional account id | daily-video |
| `META_FB_PAGE_ID` | Facebook adapter disabled | your Facebook Page id | daily-video |
| `ELEVENLABS_VOICE_EN` / `ELEVENLABS_VOICE_ES` | ElevenLabs default voices | a voice id, only if you dislike the defaults | daily-video |
| `ENABLE_FRESHNESS_CHECK` | freshness check off | `true` to turn it on | hourly-scan |
| `YOUTUBE_PRIVACY_STATUS` | `private` | `public`, once you have watched a few land as private | daily-video (after #325) |
| `POSTHOG_PROJECT_ID` | no PostHog numbers in `audience.json` | the numeric project id from PostHog's project settings | metrics-daily |
| `POSTHOG_API_HOST` | `https://us.posthog.com` | `https://eu.posthog.com` only if the project lives in the EU cloud | metrics-daily |
| `LIGHT_SCAN_MAX_AGE_MIN` | `60` — the delivery canary alerts when the last light scan is older | `30` while the Worker scheduler (#416) dispatches the light scan every 15 min, as it does since 2026-12-15 (the canary run of 2026-12-20 read `30`). Back to `60` if the Worker is down for long: GitHub's own schedule is only the hourly fallback now (`7 * * * *`, every 15 min until 2026-12-19) and starts late | credential-canary (delivery job) |
| `VIDEO_CUT` | **alternates a week each** (decision V1, 9 Dec 2026): odd ISO weeks the daily brief — 23s, logo intro, three trackers, outro; even ISO weeks the hook-first cut — 18s, opens on a real headline at ~1s, on-screen CTA. Both carry 15.0s of news; the difference is 8.0s of bookend against 3.0s (#243). Each day's cut is recorded as `cut` in `video/state/daily-log.json` | nothing while comparing. `hook` or `daily` pins one cut and stops the alternation. Legacy breaking brief only (it runs only with `VIDEO_FORMAT=legacy`) — the progress brief has no hook variant | daily-video |
| `VIDEO_FORMAT` | **the new formats publish** (`video-formats.yml`: the brief daily, its good-news edition when there are two new stories, the deep dive Mon/Wed/Fri; Kokoro voice, no ElevenLabs) and the legacy briefs (`daily-video.yml`) do not run. See `docs/proposals/video-formats.md` | `legacy` to roll back: the legacy breaking and progress briefs publish again and `video-formats.yml` only renders artifacts | video-formats, daily-video |
| `TRACKER_DRAFTS_PER_WEEK` | **`0`: the story queue proposes no draft tracker** (owner decision "none for now", docs/proposals/trackers-scout-raiz.md) | a small integer such as `1`. The board issue "Cola de trackers (historias ausentes)" then offers that many "crear borrador" boxes a week, and only while `public/_metrics/quota.json` reads under 70 % (a fresh reading, at most 72 h old). Folding stories into existing trackers needs no budget | tracker-lifecycle (queue job) |
| `KPI_REFRESH_TRACKERS` | **floor 8**: the KPI rotation re-verifies at least 8 trackers a day (up to 10 KPIs each, one 40-turn session per tracker, only with Max-window headroom under 70 %) and grows by itself — +4 at most every 3 days, cap 20 — while the stale-KPI share is not on course to drop under 50 % within 21 days, back down once it is; a plan above the floor runs only with the quota probe `ok` and the nightly's last reading under the warning band (`scripts/kpi-refresh-trend.ts`, self-healing round 2026-12-19) | an integer from 1 to 20, used as the **floor** (the rotation never runs fewer); anything else falls back to 8 with a warning. Leave it unset | kpi-refresh |
| `KPI_REFRESH_ADAPTIVE` | on: the rotation size follows the trend (see `KPI_REFRESH_TRACKERS`) | `off` pins the size to `KPI_REFRESH_TRACKERS` (or 8) — the switch to undo the self-heal without a commit | kpi-refresh |
| `NEWSLETTER_POSTAL_ADDRESS` | **no newsletter is sent** (warning, exit 0): CAN-SPAM requires a postal address in every issue | a postal address or PO box, as it should appear in the footer | newsletter |
| `NEWSLETTER_FROM` | `Watchboard <newsletter@watchboard.dev>` | another sender on a domain verified in Resend (set the Worker `[vars]` entry of the same name too) | newsletter |
| `NEWSLETTER_SEND_MODE` | scheduled runs create **drafts** you send from the Resend dashboard | `send`, after reviewing the first few weeks of drafts | newsletter |

---

## X

X (@watchboard_dev) was suspended in April 2026 for "inauthentic behavior"
after a run of high-volume automated "BREAKING:" posts. From October it was
allowed to post only what a human approved in `/social/`; nobody approved
anything (75 proposals announced, none approved), so it posted nothing. Since
December 2026 it can post **by rules, without a human**, behind one switch.

### The switches

| variable | what it does |
| --- | --- |
| `X_POSTING_ENABLED` | Master switch. Anything but `true` = the X step of `post-social-queue.yml` does not run (and the script refuses to post if run by hand), and `notify-social-proposals.ts` announces nothing. Docs said `false` from 9 Dec 2026 (decision D2); on 15 Dec 2026 it read `true`. Check its value under Settings → Secrets and variables → Actions → Variables |
| `X_AUTO_MODE` | `rules` = X also posts what the rules judge approved, under the X rules below. Unset or `off` = X posts only entries a human approved in `/social/`. Any other value is treated as off, with a warning |
| `X_ALLOW_AUTO_APPROVED` | **Retired.** It let every auto-approved entry through in arrival order with none of the rules below. Ignored, with a warning in the run log while it is still set; delete it |

### What X posts with `X_AUTO_MODE=rules`

`scripts/post-social-queue.ts` (rules in `scripts/lib/x-rules.ts`, numbers in
`social-config.json` → `x`), on every hourly run of `post-social-queue.yml`,
after the Bluesky steps:

- **Only entries the rules judge approved** (`PUBLISH` at or above
  `judge.autoApproveThreshold`, `approval` `auto` or `rules`) and that
  Bluesky has not dropped.
- **Types:** `digest`, `data_viz`, `contested`, `cross_tracker`. Never
  `breaking` (fast-moving single-source news is what got the account
  flagged) and never a `thread` (threads are self-replies), whatever the
  config says. `stale_data` and `escalation` are not on the list. Light-scan
  alerts never reach X: they are not queue entries, and the X poster reads
  only the queue.
- **English only.** No mentions, no replies, no "BREAKING:"-style opener, no
  hashtags in the text; the post carries `x.hashtag` (none by default: X's
  spam rules name the misuse of popular hashtags, the topic tags we used
  — #Gaza, #Ukraine — are exactly those, and #Watchboard brings no reach).
- **No repeats:** never the same text as an X post of the last 30 days; no
  near-duplicate (60 % of the same words) of the same tracker's X posts of
  the last 7 days, no figure that contradicts or merely repeats them
  (`findInconsistency`); one X post per tracker per day; one `contested` a
  day.
- **Text only, never a media upload.** The link — the event page when the
  entry has one, else the tracker page, with `utm_source=x` — is the post's
  last line, so X draws the card under it from the page's `og:image`; the
  post is billed as text ($0.01; an image post is $0.02). At most 280
  characters with the link counted as 23 (t.co) and emoji as 2. A long text loses whole sentences from the end,
  never part of one; if its first sentence does not fit, it is not posted.
  The AI label line is added when it fits.
- **Pace:** at most **3 X posts per UTC day**, at least **3 h apart**, one
  per run. When several are eligible, the best-ranked goes first: judge
  score (40), mean source tier of the tracker's last 7 days of events (25),
  tracker activity index (25), freshness of the slot (10). The rest wait for
  a later run, up to the 26 h catch-up window.
- **Budget:** never more than `budget.json` → `remaining`; each post is
  charged on the day it goes out. 3 a day × 31 days × $0.01 = $0.93 of the
  $1.00 monthly target.

A **human approval in `/social/`** (`approval: 'manual'`) still posts to X
with the switch on or off: it skips the type, language and judge rules (you
decided), goes ahead of the rule approvals, and is still held to the pace,
the budget, text only and the exact-duplicate check. Approvals older than the
26 h catch-up window are reported as warnings, not posted.

### Preview before turning it on

Read-only; posts nothing (Bluesky included), writes nothing, needs no X
secret:

```bash
gh workflow run post-social-queue.yml -f x_preview=true   # output in the run's step summary
npx tsx scripts/post-social-queue.ts --dry-run --mode rules   # the same, locally
```

It prints what X would post at this run and at every remaining hourly run
today (07:13–23:13 UTC), the exact text of each post, and for every other
candidate why it was skipped or would wait (type, duplicate, daily cap,
spacing, budget…). `--mode off` previews the human-approvals-only path.

### Turning it on

1. On X, signed in as @watchboard_dev: **Settings and privacy → Your
   account → Account information → Automation** → mark the account as
   automated and set the managing account to the owner's personal X
   account. X then shows the "Automated" label on the profile, which is
   what its automation rules ask of a bot account.
2. Keep the profile bio saying the account posts automatically (for
   example "Automated posts from watchboard.dev, AI-written from cited
   sources").
3. In the [X developer portal](https://developer.x.com/), check that the
   app behind `X_API_KEY` is listed under the project, has Read and Write
   permission, and that pay-per-use credits are available (about $1 a
   month at this pace). Then `gh workflow run x-api-check.yml -f
   mode=verify` (read-only).
4. Run the preview above and read the posts it would make.
5. Set the repository variable `X_AUTO_MODE` to `rules` (and
   `X_POSTING_ENABLED` to `true` if it is not). Delete
   `X_ALLOW_AUTO_APPROVED` if it exists.

The first post goes out at the next hourly run with an eligible entry.
Every post is in `public/_social/history.json` (`platform: 'x'`), the
queue entry's `postedTo.x`, and `budget.json`.

### Rolling back

- **Stop the rules, keep human approvals:** set `X_AUTO_MODE` to `off` (or
  delete it). Takes effect at the next run.
- **Stop X entirely:** set `X_POSTING_ENABLED` to `false`. The queue is
  still written and judged every night as history
  (`npx tsx scripts/social-proposal-history.ts`, `--from <date>`, `--json`).
- A post already published is deleted on X by hand; nothing re-posts it
  (its entry carries `postedTo.x`).

### Reviewing the proposal history

```bash
npx tsx scripts/social-proposal-history.ts                    # all queue files, one row per month + total
npx tsx scripts/social-proposal-history.ts --from 2026-12-09  # since a given day
npx tsx scripts/social-proposal-history.ts --json             # the same numbers as JSON
```

Per month it counts entries by status, judge verdict, type and language,
plus human-approved entries, entries judged PUBLISH and approved, and what
actually went to X and to Bluesky. A REVIEW entry's `judge.comment` says
which figure was not found in the tracker data.

### Announcements in the ops chat

While `X_POSTING_ENABLED=true`, `scripts/notify-social-proposals.ts`
announces each entry still waiting for a human in the **private ops chat**
(`TELEGRAM_ALERT_CHAT_ID`, never the public channel), with a link to
`/social/`, once (`public/_social/notified-proposals.json`). With
`X_AUTO_MODE=rules`, entries the X rules will post anyway may still be
announced; approving one only moves it ahead in X's order.

---

## What to configure, in priority order

1. **`X_AUTO_MODE=rules`** — X then posts by rules, ≤ 3 a day. First the
   X-side steps and the preview in "X" → "Turning it on".
2. **`META_PAGE_ACCESS_TOKEN`** (secret) with **`META_IG_USER_ID`** (variable)
   turns on Instagram; with **`META_FB_PAGE_ID`** (variable), the Facebook
   Page. Either works without the other. The posts are in English.

   Read in Meta's documentation on 30 Dec 2026: the Instagram account must be
   professional (business or creator) and connected to a Facebook Page; an app
   that serves only an account you manage needs Standard Access, so no App
   Review; the permissions are `instagram_basic`, `instagram_content_publish`,
   `pages_read_engagement` and `pages_show_list` (`pages_manage_posts` too for
   the Facebook Page). Use the long-lived **Page** token, which has no
   expiration date: a user token stops working after about 60 days.
   Not settled by those pages: whether the app must be in Live mode for the
   public to see the posts, and whether Meta follows the redirect of a GitHub
   release URL. The first post answers both.

   After setting them, run the **Video Destinations Check** workflow
   (manual dispatch, read-only). It reports which destinations are
   configured and, for the configured ones, whether the credentials
   actually work — a token introspection for Meta, a refresh-token
   exchange plus one channel read for YouTube. Nothing is published.
   Without it, the first signal that a token is wrong is a nightly that
   went green having posted nothing.
3. **`YOUTUBE_CLIENT_ID`**, **`YOUTUBE_CLIENT_SECRET`**,
   **`YOUTUBE_REFRESH_TOKEN`** (secrets) — the last manual destination.
   An API key is **not** enough: uploading writes to a channel, so it needs
   an OAuth refresh token.

   **How to get them.** In the [Google Cloud console](https://console.cloud.google.com/):

   1. Create (or pick) a project, then **APIs & Services → Library → YouTube
      Data API v3 → Enable**.
   2. **OAuth consent screen**: External, fill the app name and your email.
      Add yourself under **Test users** — while the app is in Testing it
      issues refresh tokens only to listed testers, and a token minted here
      otherwise expires in seven days.
   3. **Credentials → Create credentials → OAuth client ID → Web application**,
      with `http://localhost:8787/callback` as an authorised redirect URI.
      That gives you the client id and secret.
   4. Mint the refresh token — this repo runs the fiddly part for you:

      ```bash
      npx tsx scripts/youtube-oauth.ts --client-id <id> --client-secret <secret>
      ```

      It serves the redirect URI, prints a consent URL to open **signed in as
      the account that owns the channel**, catches the code, exchanges it and
      prints the refresh token once. Nothing is written to disk and nothing
      goes anywhere but Google.

   5. Set all three and verify without publishing anything:

      ```bash
      gh secret set YOUTUBE_CLIENT_ID
      gh secret set YOUTUBE_CLIENT_SECRET
      gh secret set YOUTUBE_REFRESH_TOKEN
      gh workflow run video-destinations-check.yml
      ```

   Optional: the `YOUTUBE_PRIVACY_STATUS` variable defaults to `private`.
   Leave it there until you have watched a few land, then set `public`.
4. **`GITHUB_DISPATCH_TOKEN`** (Worker secret, see "Worker secrets" above) —
   done 2026-12-15 (no expiration; the delivery canary watches it; rotate it
   to one with an expiry). **`CLOUDFLARE_ACCOUNT_ID`** is set too:
   `deploy-worker.yml` deploys the Worker on every push to `main` touching
   `worker/**`. `CLOUDFLARE_API_TOKEN` is in use — do not revoke it.

---

## Decisions that were waiting here (closed 2026-12-24)

- **Cloudflare Pages:** not doing. Measured on 19 Oct 2026 from Mexico City,
  GitHub Pages answers in 30 ms warm and 95-120 ms cold, and already gzips
  (739 KB of homepage go out as 168 KB). `CLOUDFLARE_API_TOKEN` stays: the
  Worker deploy uses it.
- **Translation quota:** solved. `translate-data.yml` runs on a schedule again,
  one language a day behind a quota probe, from a translation memory.
- **Android app:** not doing for now; ADR-0003 is withdrawn, so no Play Console
  account, signing key or app identifier is needed.
- **Instagram, Facebook and YouTube:** not for now. The code stays and turns on
  by itself with the credentials above; `video-destinations-check.yml` verifies
  them read-only, publishing nothing.

---

## Canales en español

Decisión del dueño (2026-12-15): canales en español **aparte** de los
ingleses. Telegram @watchboard_dev y Bluesky @watchboard.bsky.social siguen
solo en inglés (decisión del 2026-12-14: su audiencia llegó por el inglés);
el español va a un canal de Telegram y una cuenta de Bluesky propios. **Los tres
secretos existen y los dos canales publican** (comprobado el 2026-12-24); sin
ellos, el código no hace nada (solo un `::warning::`):

| secreto | qué es |
| --- | --- |
| `TELEGRAM_CHANNEL_ID_ES` | id del canal de Telegram en español; el mismo bot de `TELEGRAM_BOT_TOKEN` debe ser administrador |
| `BLUESKY_HANDLE_ES` | handle de la cuenta de Bluesky en español (p. ej. `watchboard-es.bsky.social`) |
| `BLUESKY_PASSWORD_ES` | una **app password** de esa cuenta, nunca la contraseña de la cuenta |

Qué publica cada canal (lógica en
`scripts/lib/spanish-channels.ts`):

- **Actualizaciones de trackers** (Telegram ES, `telegram-notify.yml`): el
  agente del hourly escribe, en la misma llamada, una oración en español
  (`summaryEs` en el digest; solo se le pide si existe
  `TELEGRAM_CHANNEL_ID_ES`). Se descarta si no se lee como español o trae una
  cifra que el resumen en inglés no tiene. Mismo formato que el canal inglés,
  etiquetas en español, KPI solo de una traducción servida, enlace a la página
  del evento (marcada "en inglés") o a `/es/<tracker>/`. Mismas reglas: 3
  por corrida y la misma nota mínima de relevancia. Registro propio:
  `telegram-sent-es.json` (rama `state/telegram`).
- **Alertas del light scan** (Telegram ES y Bluesky ES): solo las de titular
  en español ("Alerta automática, sin verificar · medio (tier N) · fuente").
  Tope de 6 por día y enfriamiento de 12 h contados por canal de idioma. Sin
  los secretos, esas alertas no se publican en ningún lado (nunca en el canal
  inglés).
- **Cola social** (Bluesky ES, `post-social-queue.yml`): el nightly pide
  versiones en español de hasta 4 entradas al día, primero trackers de
  Latinoamérica (`social-config.json` → `spanish`), con las mismas reglas del
  juez; separación de 45 min y un `contested` al día por cuenta.
- **Video diario** (Telegram ES y Bluesky ES, `daily-video.yml`): el corte
  narrado en español (ElevenLabs `--lang es`) solo se produce si hay un canal
  en español, y solo con trackers que tengan titular en español vigente.

### Configurarlo, paso a paso (ya hecho; para repetirlo o cambiar de cuenta)

1. **Canal de Telegram.** En Telegram: *Nuevo canal* → nombre (p. ej.
   "Watchboard en español") → público, con usuario (p. ej.
   `@watchboard_es`).
2. **El bot como administrador.** En el canal: *Administradores* → *Agregar
   administrador* → busca el bot de Watchboard (el mismo de
   `TELEGRAM_BOT_TOKEN`) → con permiso **Publicar mensajes**.
3. **El id del canal.** Si el canal es público, sirve el usuario con arroba:
   `@watchboard_es`. Para el id numérico: publica cualquier mensaje en el
   canal y luego
   ```bash
   curl -s "https://api.telegram.org/bot<TOKEN>/getUpdates" | jq '.result[].channel_post.chat | {id, title}'
   ```
   El id es un número negativo que empieza con `-100`. No debe ser el de
   `TELEGRAM_CHANNEL_ID` ni el de `TELEGRAM_ALERT_CHAT_ID`: el código se
   niega a publicar si coinciden.
4. **Cuenta de Bluesky.** Crea la cuenta en bsky.app (handle propio, p. ej.
   `watchboard-es.bsky.social`; no puede ser el de `BLUESKY_HANDLE`).
5. **App password.** En Bluesky: *Configuración* → *Privacidad y seguridad*
   → *Contraseñas de app* → *Agregar* (sin acceso a mensajes directos).
   Cópiala; solo se muestra una vez.
6. **Los secretos:**
   ```bash
   gh secret set TELEGRAM_CHANNEL_ID_ES --body "@watchboard_es"     # o el id -100…
   gh secret set BLUESKY_HANDLE_ES --body "watchboard-es.bsky.social"
   gh secret set BLUESKY_PASSWORD_ES                                 # pega la app password cuando la pida
   ```
   Se pueden crear por separado: cada canal funciona solo.

### Verificarlo sin publicar nada

```bash
gh workflow run credential-canary.yml   # paso "Check Spanish channels": getMe + getChatMember + login, sin enviar nada
```

El paso queda verde con un `::warning::` mientras no haya secretos, y rojo si
el bot no es administrador que puede publicar, si la app password no entra o
si un id en español coincide con uno inglés. En local, con las variables en
el entorno: `npx tsx scripts/check-spanish-channels.ts`. Y para ver qué
publicaría la cuenta de Bluesky en español sin publicar:
`npx tsx scripts/bluesky-post.ts --account es --dry-run`.

---

## Verifying

`.github/workflows/credential-canary.yml` runs daily and checks Telegram,
Bluesky, Claude OAuth and PostHog are alive, alerting the private ops chat.
It exists because a revoked token took seven workflows down for two weeks
without anyone noticing.

Its `delivery` job also watches the Worker's `GITHUB_DISPATCH_TOKEN` through
`/health` (see "How you find out it stopped working" above). It does **not**
cover X, Meta, YouTube, LinkedIn or the newsletter. For X:

```bash
gh workflow run x-api-check.yml -f mode=verify     # read-only, one GET /2/users/me
```

`post-test` publishes a real tweet. It verifies auth first so a write is
never spent discovering the account is suspended, but it is still a real
post — manual dispatch only, never scheduled.

After changing anything, confirm from the run logs that the workflow saw it.
A missing secret is an empty string, not an error: the step often goes green
having done nothing. See `docs/silent-failure-patterns.md`.
