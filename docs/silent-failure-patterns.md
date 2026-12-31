# Silent failures in this pipeline

Written 2026-08-20 after a session that found the same defect nine times in
different costumes. It is the dominant failure mode here, and it is worth
naming because the usual signals — green checkmarks, passing builds, valid
schemas — are exactly the signals it defeats.

## The shape

**A step reports success while its work goes nowhere.** Nothing throws. The
workflow is green. The page renders. And the thing you believed was happening
is not happening, sometimes for months.

## The eleven

| what looked fine | what was actually happening |
| --- | --- |
| Metrics committing `[success]` | No data in the commit |
| Nightly updating every section | A hardcoded section list skipped the rest |
| `update-log.json` tracking runs | Never stamped, so eligibility drifted |
| Seed agent finishing cleanly | Wrote nothing, exited 0, said "agents are running in the background" |
| Light-scan committing state | `git add a b c` aborts wholesale if any path is missing — one gitignored file killed the commit since May, so dedup started every run with no memory |
| Weekly audit archives | Pruned from a tracked file into an untracked one the next checkout never saw |
| 225 vitest tests | No workflow ran them |
| `Content-Security-Policy-Report-Only` in a `<meta>` | Ignored by browsers entirely — report-only is header-only, so the site had no policy at all |
| `if (Ion.defaultAccessToken)` guarding terrain | Always truthy; Cesium assigns a demo token at import. The guard never prevented anything |
| `review_window_days` widening the catch-up window | Only raised a ceiling. The window is driven by `daysSinceLastRun`, which any run resets to today — so a catch-up dispatched after a normal night scanned 7 days whatever value was passed |
| A 46-day manifest listing 38 gap days | The agent runs with `--max-turns 30` and the prompt asks 2+ searches per gap. 76+ searches in 30 turns: it covered a prefix and skipped the rest silently |

## The inverse, which is just as expensive

Failure reported over work that *did* happen. The nightly failed on 2026-08-17
and 08-18 with data committed correctly — a tweet-drafting step that runs
*after* the commit had no `continue-on-error`, so it failed the job and opened
alert issues for two successful nights.

That direction trains you to ignore alerts, which is worse than the alert being
wrong.

## Stale literals

A subspecies worth its own row, because it is invisible to every automated
check — a string is a valid string:

- The video narration said **"Track these and 48 more"** aloud in every video, with 112 trackers.
- The homepage description and JSON-LD said **"48+ global events"** to every reader and crawler.
- `PUBLIC_POSTHOG_KEY` had a trailing `.` — 49 characters instead of 48 — so analytics 400'd on every page load since it was set. The build was green and the script tag rendered.

## What actually catches these

Not code review, and not type checking. Three things did:

**Run it and watch the output.** The hook-first video composition looked
correct; rendering one frame showed three unrelated stories filling half the
screen. The light-scan misrouting was invisible until 243 real headlines were
re-scored.

**Measure before and after, on real data.** Claiming an improvement without a
baseline hid a calibration flaw: a tracker with a 0.07 events/day baseline
scored the maximum escalation bonus on two events, outranking a war going from
1.29/day to 3.

**Watch outcomes, not jobs.** Alarms on job status miss all nine of the above.
`check-data-freshness.ts` judges each tracker against its own cadence;
`credential-canary.yml` checks whether credentials still work rather than
whether a workflow ran.

## Traps specific to this repo

- **`[tracker]` directories are invisible to plain git pathspecs.** Git reads
  `[tracker]` as a character class, so `git status -- src/pages/pt/` reports
  nothing even when the file exists and is tracked. Use `:(literal)`.
- **`git add a b c` is all-or-none.** Add paths individually and guard with
  `[ -f "$f" ]`.
- **ReliefWeb returns 403 to plain fetches** and its v1 API is decommissioned
  while v2 requires a registered appname. A browser user-agent on the report
  URL works. Do not conclude a source is unreachable on the first 403.
- **`continue-on-error` plus `|| echo` hides real breakage.** Both are correct
  for genuinely optional steps and dangerous everywhere else. AWS Polly errors
  on unsupported SSML tags, and `<emphasis>` is unsupported on every engine —
  adopting it would have dropped narration from every video silently.
  It then happened anyway, by a different route: the workflow never
  configured AWS credentials, so every Polly call failed with `NoCredentials`
  behind that same `|| echo`, and every video shipped silent for months while
  the run stayed green. `daily-log.json` recorded `narratedFile: null` the
  whole time — the artefact said so, nothing read it. The ElevenLabs
  replacement (`scripts/narrate-elevenlabs.ts`) exits non-zero on any
  failure, the step alerts the private ops chat, and the job's final gate
  goes red.
- **An AI step that asks for permission in a job nobody watches.** The
  nightly's "Generate social queue via Claude" step ran `claude-code-action`
  with no `claude_args`, so Write was denied by default. Every night from
  April to September Claude drafted the tweet queue, was refused the write,
  answered "please approve the write when prompted" — to no one — and the
  action reported `success`. The next step found no file, printed "No raw
  queue file found — skipping" and exited 0. The only daily artefact was a
  `permission_denials` array in a 100 KB log. Grep an unattended agent's log
  for `permission_denied`, grant it the exact tools it needs, and make the
  consumer of its artefact treat absence as an alert, not a skip.
- **`actions/checkout` pins `github.sha`, not the branch tip.** A second job
  that runs after a first job pushed to `main` starts N commits behind. If it
  also modifies one of those files, `pull --rebase --autostash` conflicts on
  every attempt. The progress video's post record failed to land this way
  daily from April to September; the fix is `ref: main` on the dependent job.
- **A *pending* job in a concurrency group is cancelled when another job
  queues behind it in the same group — regardless of `cancel-in-progress:
  false`.** That setting only protects a job that is already *running*; a
  third run queuing behind a second one still cancels the second before it
  ever starts. A cancelled pending job is not a failure: `needs.<job>.result`
  is `cancelled`, `failure()` is false, so `notify-failure` (which gates on
  `if: failure()`) stays silent and the run simply never happened. This
  affects every workflow with a `main-commits`-style shared group — the fix
  isn't in the group, it's remembering that "queued, not cancelled-in-place"
  is still a silent gap.
- **Cron times here are wishes, not schedules.** Since late August 2026
  GitHub starts this repo's scheduled runs four to seven hours late and drops
  most of them: the 15-minute light scan runs about five times a day, the
  14:00 nightly starts between 17:40 and 20:30, and the `:30` crons are just
  as late as the `:00` ones, so moving minutes does not help. Anything that
  assumes "the nightly ran at 14:00" is wrong by hours; the social queue's
  publish times are now set from the moment it is written
  (`scripts/reslot-social-queue.ts`). Count runs per day, not whether a run
  is green.
  It is not a constant either: from 11 to 19 December 2026 the nightly
  started at 14:07–14:14 and from 13 December the daily video at 00:14–00:22,
  after starting 10–17 hours late on 8–10 December. Nothing in the repo
  changed those crons, so do not write "hours late" or "on time" into a doc
  as a fact; read the run list (`gh run list --workflow update-data.yml
  --event schedule`). The light scan no longer depends on it: the Worker
  dispatches it every 15 minutes and the GitHub schedule is an hourly
  fallback.
- **"0/1 platforms posted" on a green step.** The daily video uploaded to
  Bluesky on 2026-09-29, then the post call died with `fetch failed`. No
  retry, `posted: {}` in the record, job green. `post-video-social.ts` now
  retries with an rkey chosen up front (checking whether the earlier attempt
  landed before posting again) and exits 2 when an enabled platform is
  missing; the workflow alerts the private ops chat and the final gate goes red.
- **`null != '0'` is false in a workflow expression.** A skipped step has no
  outputs, an absent output is null, and GitHub compares null with a string
  as numbers: `steps.x.outputs.remaining != '0'` becomes `0 != 0`. #666 made
  the heavy scan's prefilter step skippable (decision-model gate closed) and
  left the AI triage on `… && steps.decider-prefilter.outputs.remaining !=
  '0'`: from 2026-12-19 21:46 until #680 merged that night, every heavy
  scan skipped the triage, stayed green and advanced its state past 72
  candidates nobody had triaged. #680 compares `format('{0}', steps.x.outputs.y) != '0'` (null becomes `''`) and
  added "Fail when candidates went untriaged": candidates with no action
  plan fail the job, so the state does not move and the watchdog sees red.
  Any `if:` on the output of a step that can be skipped needs `format()`,
  and any step that may legitimately do nothing needs a later one that
  checks the artefact it should have left.
- **A text-union merge does not conflict, it duplicates.** Resolving a
  conflict by keeping both sides line by line always "works": git is
  satisfied and nothing is red. In prose it leaves two versions of the same
  sentence, and the reader cannot tell which is current: `CLAUDE.md` on
  `main` carried five bullets twice on 2026-12-20, each pair one merge old —
  drafts "only the heavy scan creates" beside "come from the story-queue
  board", "New trackers are drafts" beside "New trackers go to the story
  queue", two quota-guard bullets, two event-permalink bullets, and two
  2,300-character alert bullets of which one had the Google News rule. In
  YAML the same resolution repeats a mapping key (it happened in `test.yml`
  and `video-formats.yml` on PR branches that week, caught before merging:
  none of the 44 workflows on `main` had one on 2026-12-20), in code it
  broke `mcp/lib.test.ts`, and in JSON data it yields a file that parses
  and is wrong. After merging `main` into a branch, read the diff of
  every conflicted file; update a PR by rebasing its own commits and stop on
  a conflict; never union JSON data (take `main`'s file and re-run the
  deterministic fixers). `sort CLAUDE.md | uniq -d` should print nothing but
  code fences.
- **claude-code-action refuses a bot actor, and `continue-on-error` hides
  it.** A workflow that another workflow dispatches with `GITHUB_TOKEN` runs
  as `github-actions[bot]`, and the action refuses any non-human actor unless
  the step sets `allowed_bots`. The heavy scan's triage died that way on
  every light-scan dispatch (2026-12-08/09, #560). Then `update-data.yml`
  (dispatched by `approve-tracker.yml` and the freezer thaw) and
  `init-tracker.yml` (dispatched from the story-queue board) did the same
  behind `continue-on-error`: the Serbia tracker's first update after its
  approval and three drafts ticked on the board on 2026-12-16 never ran, on
  green jobs (#622). Every `claude-code-action` step carries `allowed_bots:
  "github-actions[bot]"` now, and `tests/ci/bot-dispatch-allowed-bots.test.ts`
  finds every dispatch target in workflows and scripts and requires it.
- **One timestamp, two writers: the heavy scan's `lastRun` kept trackers out
  of the nightly.** The hourly act job stamps `update-log.json` `lastRun` on
  every breaking update, and the nightly's resolve skipped a tracker whose
  `lastRun` was under a day old. The busier the tracker, the surer the skip:
  `iran-conflict` had no nightly — no KPI pass, no hero rewrite — from
  2026-11-24 until #684 merged on 2026-12-19, and 26 of 69 trackers fell
  into the KPI rotation's "recently updated" skip the same way. Every run
  was green and the tracker's `lastUpdated` looked fresh, because the
  breaking updates were real. #684 gave the nightly its own clock (`lastNightlyRun`, derived
  by `scripts/lib/nightly-clock.ts` from the nightly metrics runs where the
  field is missing) and made the KPI rotation read `sections.kpis.lastRun`.
  A field that says "last run" needs to say *whose*; when two pipelines
  write one freshness field, the slower one starves.
- **An error classified by a broad match is filed under the wrong cause.**
  From 2026-12-18 11:17 UTC X answered every post with `403 Forbidden: Your
  monthly spend cap has been reached`. `isPermanentXError()` in
  `scripts/post-social-queue.ts` matches any 403 whose text says
  "forbidden", so each run recorded its best entry as `droppedOn.x:
  "permanent X API error (duplicate content or account restricted)"`, never
  to be retried, and a later run did the same to the next one
  (`uap-disclosure`, `european-union`, `gaza-war` by 2026-12-19). The job stayed green, nothing
  reached the ops chat, and `public/_social/budget.json` kept saying $0.90
  of the month's $1 remained — it counts what the script spent, not what X
  bills. Found by reading a run log (round-3 audit), with the last X post
  dated 2026-12-18 07:20. An account-wide refusal must not be recorded
  against the entry that happened to be first in line: name the error from
  the provider's problem type, pause the platform, alert once.

## Fixing one layer can move the failure rather than remove it

The last two rows above are one story, and the second was caused by fixing the
first.

The Berlin Pride attack of 25 July 2026 was missing from `germany`. Widening
the review window was correct — the manifest went from 7 days to 46, and found
38 gaps. The event still did not land, because widening the window enlarged the
manifest without enlarging the turn budget that consumes it.

Correct arithmetic on the layer being fixed, unchanged outcome. The only thing
that showed it was re-checking the artefact after the fix instead of the fix
itself.

**When a fix does not produce the result, suspect the next layer down before
concluding the fix worked.**

## An alert on every run is not a signal

From 2026-12-15 18:00 to 12-18 02:45 every heavy scan failed at "Commit
state" with the same line, `could not read Password` (claude-code-action had
revoked the token git used, #646). `notify-failure` alerted the ops chat on
each of the 32 runs. Nobody read them as one outage, and no breaking update
reached a tracker for 2.5 days. Per-run alerts train the reader to skim, the
same way the false alarms above do.

`self-heal.yml` (`scripts/self-heal/watchdog.ts`) joins them up: it announces
a failing workflow once, with its error, when it starts failing (two failures
for the heavy scan, one for a daily workflow), re-runs a failure only when the
failing step's own last lines look transient (an auth error worded "network
or auth" is not), dispatches an allow-listed workflow whose schedule stopped
or whose output stalled, and after three identical failures over at least
90 minutes starts one Claude session that proposes a fix as a PR or an issue.
Replayed on the real history of 2026-12-12 → 12-19 it announced the outage at
18:46 and asked for the repair at 20:02 on the first day. It also watches
outputs, not just jobs: no breaking-update commit in 24 h while the light
scan queued candidates, a ≥ 0.85 candidate no heavy triage saw in 6 h, two
green nightlies that committed nothing, no video post record for 48 h, data
committed but not deployed.

## A trigger that never fires (round 3, 2026-12-20)

`telegram-notify.yml` and `self-heal.yml` start on `workflow_run` of the heavy
scan and the deploy. GitHub emits no `workflow_run` event for a run that was
started with `GITHUB_TOKEN`, and since the light scan dispatches the heavy
scan (#547) and the heavy scan dispatches the deploy, that is nearly every
run: the Telegram channel got its updates only after the six-hourly schedule
fallback or a person's dispatch, and a failed bot-dispatched heavy scan did
not wake the watchdog. Nothing was red. Each workflow now dispatches the next
one explicitly (#689, `tests/ci/bot-dispatch-notify.test.ts`).

**A workflow chained by `workflow_run` runs only after runs a person, a
schedule or a PAT started. Count the downstream runs, not the upstream ones.**

## A permission wider than its name (round 3)

`--allowedTools "Read,Write,Edit"` reads as "may edit the files of this job".
It means "may write any path the runner user can", which included
`$RUNNER_TEMP`, where the confinement checker keeps the copy of itself it
runs after the agent. The confinement check stayed green because it compares
the checkout. Agents now get one `Edit(<path>)` rule each (#690).

## A page that renders for the test and not for the reader (round 3)

On desktop, every dashboard section taller than about 9,500 px (humanitarian,
economic and political on `/iran-conflict/`) stayed at `opacity: 0` for
everyone: the reveal asked for 8 % of the section inside an 800 px viewport.
The e2e suite checked that the sections exist, axe does not flag an invisible
region, and the phone layout does not use the animation. The test added with
the fix (#691) scrolls to each section and waits for it; its first version
swept the page in steps and failed on the runner with the fix in place, since
the observer only samples when the browser paints.

**"The element exists" is not "the reader can see it". Assert visibility at
the viewport a desktop reader has.**

## The rule

Verify the artefact, not the exit code. Re-read the file, count the entries,
load the page, render the frame. A green step is a claim, not evidence.

### A night that did nothing, recorded as a success (26 and 27 Dec 2026)

The weekly quota was spent: 43 sessions ended at once, no file changed, and the untouched files passed validation, so the run went down as `success` and the status page said that all was well. Looking at the validation alone cannot tell "nothing broke" from "nothing happened": `nothingDone` (`scripts/metrics/metrics-index.ts`) reads how much was searched and written.

### One artifact, no folder (31 Dec 2026)

`actions/download-artifact` with `pattern:` puts each artifact in a folder of its name when two or more match, and the files straight in `path` when only one does. "Apply tracker changes" looped over `/tmp/artifacts/tracker-*`, found nothing, and every update dispatched for a single topic ended green with its session's work thrown away: the first update of each new topic among them. `scripts/ci/download-artifacts.sh` always makes the folder, and files that match no topic now fail the job.
