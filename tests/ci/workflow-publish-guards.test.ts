import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { expandAliases } from '../helpers/workflow-text';

const wf = (name: string) => readFileSync(`.github/workflows/${name}`, 'utf8');

describe('daily-video state pushes', () => {
  it('push through push-state.sh (autostash), never a bare pull --rebase loop', () => {
    const src = wf('daily-video.yml');
    expect(src).not.toMatch(/git pull --rebase origin main && git push/);
    expect((src.match(/bash scripts\/ci\/push-state\.sh/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});

// Task 6: the daily video's Telegram post is idempotent (recorded in the same
// video-post-<date>.json as Bluesky) and is recorded before the state push.
describe('daily-video Telegram post', () => {
  const jobs = () => {
    const src = wf('daily-video.yml');
    const progressAt = src.indexOf('\n  video-progress:\n');
    expect(progressAt).toBeGreaterThan(0);
    return { video: src.slice(0, progressAt), progress: src.slice(progressAt) };
  };

  it('daily-video.yml never posts to Telegram with a bare curl', () => {
    const src = wf('daily-video.yml');
    expect(src).not.toMatch(/api\.telegram\.org\/bot[^\n]*\/sendVideo/);
    // One English post per job, plus the Spanish channel's (--channel es) per job.
    expect((src.match(/npx tsx scripts\/telegram-video-post\.ts /g) ?? []).length).toBe(4);
    const spanish = src.split('\n').filter((l) => l.includes('--channel es'));
    expect(spanish).toHaveLength(2);
  });

  for (const job of ['video', 'progress'] as const) {
    it(`${job} job posts to Telegram before committing the post record, with the record path`, () => {
      const steps = jobs()[job].split(/\n\s+- name: /);
      const tgIdx = steps.findIndex(s => s.includes('scripts/telegram-video-post.ts'));
      const commitIdx = steps.findIndex(s => s.startsWith('Commit social post record\n'));
      expect(tgIdx).toBeGreaterThan(0);
      expect(commitIdx).toBeGreaterThan(tgIdx);
      const tg = steps[tgIdx];
      expect(tg).toMatch(/\n\s+id: telegram\n/);
      expect(tg).toMatch(/\n\s+continue-on-error: true\n/);
      const rec = job === 'video' ? 'video-post-\\$\\{DATE\\}\\.json' : 'video-post-progress-\\$\\{DATE\\}\\.json';
      expect(tg).toMatch(new RegExp(`--record "public/_social/${rec}"`));
      // ops-alert.sh needs the private chat id for an unknown outcome.
      expect(tg).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
      expect(steps[commitIdx]).toContain('DO NOT re-run');
    });

    it(`${job} job fails loudly: push failure says DO NOT RE-RUN, a Telegram rejection says a re-run is safe`, () => {
      const gate = jobs()[job].split(/\n\s+- name: /).find(s => s.startsWith('Fail job if a state commit/push failed\n'));
      expect(gate).toBeDefined();
      expect(gate).toContain('::error::DO NOT RE-RUN — the video is already public.');
      expect(gate).toMatch(/if \[ "\$\{\{ steps\.telegram\.outcome \}\}" = "failure" \]; then/);
      expect(gate).toContain('a re-run is safe');
    });

    it(`${job} job's Telegram step exposes its exit code as steps.telegram.outputs.rc`, () => {
      const tg = jobs()[job].split(/\n\s+- name: /).find(s => s.includes('scripts/telegram-video-post.ts'))!;
      expect(tg).toMatch(/--caption-file [^\n]+ \|\| rc=\$\?\n/);
      expect(tg).toContain('echo "rc=$rc" >> "$GITHUB_OUTPUT"');
      expect(tg).toMatch(/\n\s+exit \$rc(\n|$)/);
    });

    // Runs the gate's shell with the step outcomes substituted in.
    describe(`${job} job gate advice`, () => {
      const commitIds = job === 'video' ? ['commit_social', 'commit_video_state'] : ['commit_progress_social'];
      const runGate = (o: { telegram: string; rc: string; commit: string }) => {
        const gate = jobs()[job].split(/\n\s+- name: /).find(s => s.startsWith('Fail job if a state commit/push failed\n'))!;
        const body = gate.slice(gate.indexOf('run: |\n') + 'run: |\n'.length);
        const script = body.split('\n').map(l => l.replace(/^ {10}/, '')).join('\n')
          .replace(/\$\{\{ steps\.(\w+)\.(outcome|outputs\.rc) \}\}/g, (_m, id: string, what: string) => {
            if (id === 'telegram') return what === 'outcome' ? o.telegram : o.rc;
            if (commitIds.includes(id)) return o.commit;
            return 'success';
          });
        // The exit code reaches the script as $TELEGRAM_RC (S-03).
        const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, TELEGRAM_RC: o.rc } });
        return { code: r.status, out: r.stdout };
      };
      const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

      it('says a re-run is safe only for a rejection with the record on main', () => {
        const r = runGate({ telegram: 'failure', rc: '1', commit: 'success' });
        expect(r.code).toBe(1);
        expect(r.out).toContain('a re-run is safe');
        expect(r.out).not.toContain('DO NOT RE-RUN');
      });
      it('a rejection plus a failed record push: one DO NOT RE-RUN, never "re-run is safe"', () => {
        const r = runGate({ telegram: 'failure', rc: '1', commit: 'failure' });
        expect(r.code).toBe(1);
        expect(r.out).not.toContain('a re-run is safe');
        expect(count(r.out, /DO NOT RE-RUN/g)).toBe(1);
      });
      it('a non-rejection failure (crash after send, exit 2) says DO NOT RE-RUN even with the record pushed', () => {
        for (const rc of ['2', '']) {
          const r = runGate({ telegram: 'failure', rc, commit: 'success' });
          expect(r.code).toBe(1);
          expect(r.out).not.toContain('a re-run is safe');
          expect(count(r.out, /DO NOT RE-RUN/g)).toBe(1);
        }
      });
      it('all green passes silently', () => {
        const r = runGate({ telegram: 'success', rc: '0', commit: 'success' });
        expect(r.code).toBe(0);
        expect(r.out).toBe('');
      });
    });
  }
});

describe('hourly-scan push', () => {
  it('pushes through hourly-push.sh, never an inline pull --rebase loop', () => {
    const src = wf('hourly-scan.yml');
    const step = src.split(/\n\s+- name: /).find(s => s.startsWith('Commit and push\n'));
    expect(step, 'act job "Commit and push" step').toBeDefined();
    expect(step).toMatch(/bash scripts\/ci\/hourly-push\.sh "\$TRACKER"/);
    expect(step).not.toMatch(/git pull --rebase/);
  });
});

// Task 4 (light-scan and post-social-queue halves) and Task 6 (daily-video).
// telegram-notify.yml is held on owner question Q6.
describe('workflows that publish to public channels', () => {
  for (const name of ['light-scan.yml', 'post-social-queue.yml', 'daily-video.yml']) {
    it(`${name} checks out the live branch tip, not the run's original SHA (a re-run reuses GITHUB_SHA)`, () => {
      const checkouts = wf(name).match(/uses: actions\/checkout@(?:v\d+|[0-9a-f]{40} # v\d+(?:\.\d+)*)(\n\s+with:\n(\s+\w+: [^\n]+\n)+)?/g) ?? [];
      expect(checkouts.length).toBeGreaterThan(0);
      for (const c of checkouts) expect(c).toMatch(/ref: main/);
    });
    it(`${name} never cancels a run in progress (it may already have published)`, () => {
      expect(wf(name)).toMatch(/concurrency:\s*\n\s*group: [^\n]+\n\s*cancel-in-progress: false/);
    });
    it(`${name} pushes its state through scripts/ci/push-state.sh (state-branch.ts for the scan state, ADR-0005)`, () => {
      expect(wf(name)).toContain(name === 'light-scan.yml' ? 'npx tsx scripts/ci/state-branch.ts push light-scan' : 'bash scripts/ci/push-state.sh');
      expect(wf(name)).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
      expect(wf(name)).not.toMatch(/git pull --rebase origin main && git push/);
    });
  }

  it('light-scan.yml commits state even when the scan step fails, and guards alerts.json only after a successful scan', () => {
    const steps = wf('light-scan.yml').split(/\n\s+- name: /);
    const scan = steps.find(s => s.startsWith('Run light scan\n'));
    const commit = steps.find(s => s.startsWith('Commit pending-candidates'));
    expect(scan, '"Run light scan" step').toBeDefined();
    expect(commit, 'commit step').toBeDefined();
    expect(scan).toMatch(/\n\s+id: scan\n/);
    expect(scan).toMatch(/\n\s+timeout-minutes: 4\n/);
    // The commit step needs room after a slow scan: state-branch.ts's backoff
    // alone is 30-38 s over 5 attempts, plus setup, pull and push.
    // The scan job only: the guard job before it has its own, shorter timeout.
    const job = wf('light-scan.yml').split('\n  scan:\n')[1].split('\n  notify-failure:\n')[0];
    const jobTimeout = Number(job.match(/\n    timeout-minutes: (\d+)\n/)?.[1]);
    const scanTimeout = Number(scan!.match(/\n\s+timeout-minutes: (\d+)\n/)?.[1]);
    expect(jobTimeout).toBeGreaterThanOrEqual(scanTimeout + 3);
    // always(), except after a failed state pull (no lease, nothing scanned).
    expect(commit).toMatch(/\n\s+if: always\(\) && steps\.state\.outcome == 'success'\n/);
    // alerts.json is checked only after a successful scan, and only after the push.
    expect(commit).toMatch(/if \[ "\$SCAN_OUTCOME" = "success" \]; then\n\s+checks=\([^)]*--changed alerts\.json\)\n\s+fi\n/);
  });

  it('post-social-queue.yml commits its queue/history even when a poster step fails', () => {
    const step = wf('post-social-queue.yml').split(/\n\s+- name: /).find(s => s.startsWith('Commit and push\n'));
    expect(step, '"Commit and push" step').toBeDefined();
    expect(step).toMatch(/\n\s+if: always\(\)\n/);
    expect(step).toContain('bash scripts/ci/push-state.sh social-queue 5');
    expect(step).toContain('TELEGRAM_CHANNEL_ID: ${{ secrets.TELEGRAM_CHANNEL_ID }}');
  });

  it('hourly-scan.yml does not use the rejected --no-edit flag', () => {
    expect(wf('hourly-scan.yml')).not.toContain('rebase --continue --no-edit');
  });
});

// Task N1-nightly: run 36217453805 (2026-09-26) lost the night to a rebase
// conflict with hourly-scan commits on the same trackers. Both finalize pushes
// go through push-state.sh with the structural resolver, the build gate still
// runs before the data commit, and a failure alerts only the private chat.
describe('update-data.yml finalize pushes', () => {
  const steps = () => wf('update-data.yml').split(/\n\s+- name: /);
  const step = (name: string) => {
    const s = steps().find(x => x.startsWith(`${name}\n`));
    expect(s, name).toBeDefined();
    return s as string;
  };

  it('never uses the bare pull --rebase / rebase --abort loop', () => {
    const src = wf('update-data.yml');
    expect(src).not.toMatch(/git pull --rebase origin main && git push/);
    expect(src).not.toMatch(/git rebase --abort/);
  });

  for (const [name, label] of [['Commit and push data', 'nightly-data'], ['Commit and push metrics', 'nightly-metrics']] as const) {
    it(`${name} resolves conflicts for every tracker and alerts privately`, () => {
      const s = step(name);
      expect(s).toContain(`bash scripts/ci/push-state.sh ${label} 5 --resolve --all-trackers`);
      expect(s).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
      // TELEGRAM_CHANNEL_ID is passed only for push-state's equality guard.
      expect(s).toContain('TELEGRAM_CHANNEL_ID: ${{ secrets.TELEGRAM_CHANNEL_ID }}');
      expect(s).toContain('PUSH_STATE_HINT:');
    });
  }

  it('the metrics push never drags a failed data commit along, nor stray tracker files', () => {
    expect(step('Commit and push data')).toMatch(/\n\s+id: push_data\n/);
    const m = step('Commit and push metrics');
    expect(m).toMatch(/steps\.push_data\.outcome \}\}" = "failure"[^]*git reset -q --soft HEAD~1/);
    expect(m.indexOf('git reset -q --soft HEAD~1')).toBeLessThan(m.indexOf('git commit -m "chore(metrics)'));
    expect(m).toMatch(/::notice::Discarding [^\n]+\n\s+git checkout -- trackers\/\n\s+git clean -fdq -- trackers\//);
  });

  it('keeps the build gate before the data commit', () => {
    const all = steps();
    const gate = all.findIndex(s => s.startsWith('Build gate (catch runtime errors Zod misses)\n'));
    const commit = all.findIndex(s => s.startsWith('Commit and push data\n'));
    expect(gate).toBeGreaterThan(0);
    expect(commit).toBeGreaterThan(gate);
    expect(all[commit]).toContain("steps.build_check.outputs.build_ok == 'true'");
  });
});

// claude-code-action used to exchange an OIDC token for the Claude GitHub
// app's installation token, which needs `id-token: write` (self-review.yml
// once shipped without it and went green having done nothing). That token has
// the app's permissions, not the job's, so `permissions: contents: read` did
// not limit what the session held (security audit round 2, N2). Every agent
// step now passes `github_token: ${{ github.token }}`: no exchange, a token
// scoped by the job, and no reason left for `id-token: write` anywhere but the
// Pages deploy (tests/ci/agent-confinement.test.ts checks each step).
describe('claude-code-action workflows use the job token, not an OIDC exchange', () => {
  const dir = '.github/workflows';
  const all = readdirSync(dir).filter(f => f.endsWith('.yml'));
  const agentWorkflows = all.filter(f => readFileSync(`${dir}/${f}`, 'utf8').includes('anthropics/claude-code-action'));

  it('finds the agent workflows at all (a rename must not empty this suite)', () => {
    expect(agentWorkflows.length).toBeGreaterThanOrEqual(8);
  });

  for (const file of agentWorkflows) {
    it(`${file} passes github_token to every agent step`, () => {
      const text = expandAliases(readFileSync(`${dir}/${file}`, 'utf8'));
      const uses = text.match(/uses: anthropics\/claude-code-action@/g)?.length ?? 0;
      const tokens = text.match(/^\s+github_token: \$\{\{ github\.token \}\}$/gm)?.length ?? 0;
      expect(tokens).toBe(uses);
    });
  }

  it('only the Pages deploy asks for id-token: write', () => {
    const askers = all.filter(f => /^\s+id-token: write$/m.test(readFileSync(`${dir}/${f}`, 'utf8')));
    expect(askers).toEqual(['deploy.yml']);
  });
});

// The 60-day scout closure (and its "|| true" on `gh issue close`) is gone:
// Scout hands its output to the story queue, and the queue job is what keeps
// the backlog bounded. Its own silent-failure guard is that the daily pass
// always stamps the state, so an unchanged file means it never wrote.
describe('tracker-lifecycle: Scout feeds the story queue, which is the only writer', () => {
  const src = () => wf('tracker-lifecycle.yml');
  const job = (name: string) => {
    const s = src();
    const start = s.indexOf(`\n  ${name}:\n`);
    expect(start).toBeGreaterThan(0);
    const rest = s.slice(start + 1);
    const end = rest.slice(1).search(/\n  [a-z]+:\n/);
    return end === -1 ? rest : rest.slice(0, end + 1);
  };

  it('Scout opens no issues and closes none any more', () => {
    const scout = job('scout');
    expect(scout).not.toMatch(/gh issue (create|close|comment)/);
    expect(scout).toContain('scout-output.json');
  });

  it('the queue job runs the script and commits its state, red when the daily pass wrote nothing', () => {
    const q = job('queue');
    expect(q).toContain('npx tsx scripts/story-queue.ts run');
    expect(q).toContain('npx tsx scripts/story-queue.ts board');
    expect(q).toMatch(/git add scripts\/state\/story-queue\.json/);
    expect(q).toMatch(/unchanged after the daily pass"\n\s+exit 1/);
    expect(q).toContain('bash scripts/ci/push-state.sh story-queue-state');
    expect(q).not.toContain('prune-candidates'); // the slice stops at the next job
  });

  it('the edited board body reaches the script only through env (S-03)', () => {
    const q = job('queue');
    expect(q).toMatch(/ISSUE_BODY: \$\{\{ github\.event\.issue\.body \}\}/);
    expect(q).not.toMatch(/run: [^\n]*\$\{\{ github\.event\.issue/);
    expect(q).not.toMatch(/\n\s+(printf|echo|npx)[^\n]*\$\{\{ github\.event/);
  });

  it('only the queue job writes scripts/state/story-queue.json', () => {
    const writers = readdirSync('.github/workflows').filter((f) => /story-queue\.json/.test(wf(f)) && /git add[^\n]*story-queue\.json/.test(wf(f)));
    expect(writers).toEqual(['tracker-lifecycle.yml']);
  });
});

// The daily brief's voice. Two defects lived here: the public Telegram channel
// was sent the silent cut while Bluesky and Meta got the voiced one, and the
// narration was written to a remembered ~30 s against a 23.06 s render, so the
// voice lagged the slides and `amix duration=first` cut its closing line.
describe('daily-video narration reaches every destination, and fits the picture', () => {
  const jobsOf = () => {
    const src = wf('daily-video.yml');
    const progressAt = src.indexOf('\n  video-progress:\n');
    expect(progressAt).toBeGreaterThan(0);
    return { video: src.slice(0, progressAt), progress: src.slice(progressAt) };
  };
  const stepWith = (job: string, needle: string) =>
    job.split(/\n\s+- name: /).find((s) => s.includes(needle))!;
  const mixScript = () => readFileSync('video/mix-narration.sh', 'utf8');

  for (const job of ['video', 'progress'] as const) {
    it(`${job} job sends Telegram the narrated cut when there is one`, () => {
      const tg = stepWith(jobsOf()[job], 'scripts/telegram-video-post.ts');
      expect(tg).toMatch(/NARRATED=/);
      expect(tg).toMatch(/\[ -f "\$NARRATED" \]/);
    });

    it(`${job} job writes the script to the measured render, not a remembered duration`, () => {
      const narrate = stepWith(jobsOf()[job], 'narrate-elevenlabs.ts --mode');
      expect(narrate).toMatch(/ffprobe .*format=duration/s);
      expect((narrate.match(/--video-seconds/g) ?? []).length).toBeGreaterThanOrEqual(1);
      // English always, Spanish only with a Spanish channel (ES_ON), both
      // fitted to the picture.
      const invocations = narrate.split('\n').filter((l) => l.includes('narrate-elevenlabs.ts --mode'));
      expect(invocations).toHaveLength(2);
      expect(invocations[0]).toContain('--lang en');
      expect(invocations[1]).toContain('--lang es');
      for (const line of invocations) expect(line).toContain('$FIT');
    });

    it(`${job} job starts the voice where the script says, not at frame 0`, () => {
      const narrate = stepWith(jobsOf()[job], 'narrate-elevenlabs.ts --mode');
      // The lead-in is the script's to decide (leadInForCut mirrors
      // selectCut): the hook cut never applies to the progress brief, and a
      // `[ "$VIDEO_CUT" = hook ]` line copied into both jobs got that wrong.
      expect(narrate).toContain('VIDEO_CUT:');
      expect(narrate).not.toMatch(/LEAD=\d/);
      const merge = stepWith(jobsOf()[job], 'bash video/mix-narration.sh');
      expect(merge).toMatch(/\.delay-ms/);
      expect(merge).toMatch(/mix-narration\.sh "\$VIDEO" "\$NARR" "\$DELAY" "\$OUT"/);
      expect(mixScript()).toMatch(/adelay=delays=\$\{DELAY\}ms:all=1/);
      // A missing or junk sidecar must mean "no delay", never an ffmpeg error.
      expect(merge).toMatch(/\|\|\s*echo 0/);
      expect(merge).toMatch(/\*\[!0-9\]\*\) DELAY=0/);
    });

    it(`${job} job verifies the mix produced audio, and the gate reads its outcome`, () => {
      const j = jobsOf()[job];
      const merge = stepWith(j, 'bash video/mix-narration.sh');
      // The script's failure must reach the step's exit status.
      expect(merge).toMatch(/mix-narration\.sh [^\n]*\|\| rc=1/);
      expect(merge).toMatch(/exit \$rc/);
      expect(mixScript()).toMatch(/ffprobe .*select_streams a:0/s);
      expect(mixScript()).toMatch(/::error::/);
      const id = job === 'video' ? 'merge' : 'merge_progress';
      expect(merge).toContain(`id: ${id}`);
      expect(j).toContain(`steps.${id}.outcome`);
    });
  }
});

// A scheduled workflow that fails in private fails for as long as nobody
// looks. translate-data.yml did: its 14 April 2026 run died on the Claude Max
// rate limit and three locales went six months without an update.
describe('workflows that can stop without anyone noticing', () => {
  it('translate-data.yml alerts the ops chat when it fails', () => {
    const src = wf('translate-data.yml');
    // The invocation, not the prose: the comment above the step names the
    // script too, and that comment belongs to the previous step's chunk.
    const alerts = src.split(/\n\s+- name: /).filter((s) => s.includes('bash scripts/ci/ops-alert.sh'));
    const step = alerts.find((s) => /if: failure\(\)/.test(s));
    expect(step, 'translate-data.yml has no failure alert').toBeTruthy();
    // The private ops chat, never the public channel — ops-alert.sh refuses
    // when the two ids are equal, and it needs both to make that comparison.
    for (const a of alerts) {
      expect(a).toContain('TELEGRAM_ALERT_CHAT_ID');
      expect(a).toContain('TELEGRAM_CHANNEL_ID');
    }
    // Front strings (meta, kpis) rejected run after run are reported too,
    // not retried in silence (scripts/translate/front-failures.ts).
    expect(alerts.some((a) => a.includes('steps.apply.outputs.front_alerts'))).toBe(true);
  });

  it('kpi-refresh.yml alerts the ops chat when any job fails', () => {
    const src = wf('kpi-refresh.yml');
    const job = src.split('\n  notify-failure:\n')[1];
    expect(job, 'kpi-refresh.yml has no notify-failure job').toBeTruthy();
    expect(job).toMatch(/needs: \[data-feeds, resolve, refresh, finalize\]\n(\s+#.*\n)*\s+if: failure\(\) \|\| contains\(needs\.\*\.result, 'cancelled'\)/);
    expect(job).toContain('bash scripts/ci/ops-alert.sh');
    expect(job).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
    expect(job).toContain('TELEGRAM_CHANNEL_ID: ${{ secrets.TELEGRAM_CHANNEL_ID }}');
  });
});

// Owner decision V1 (2026-12-09, #243): the breaking brief alternates
// WatchboardDaily and WatchboardDaily-Hook a week each. The cut is resolved
// once and handed, concrete, to the render, the narration (whose lead-in
// depends on it) and the daily log; reading vars.VIDEO_CUT in any of those
// would let them disagree on a hook week.
describe('daily-video.yml cut alternation', () => {
  const video = () => {
    const src = wf('daily-video.yml');
    return src.slice(0, src.indexOf('\n  video-progress:\n'));
  };
  const steps = () => video().split(/\n\s+- name: /);
  const step = (name: string) => steps().find((s) => s.startsWith(name))!;

  it('resolves the cut before the render, from the variable', () => {
    const names = steps().map((s) => s.split('\n')[0]);
    expect(names.indexOf('Choose the cut')).toBeGreaterThan(0);
    expect(names.indexOf('Choose the cut')).toBeLessThan(names.indexOf('Render video'));
    expect(step('Choose the cut')).toMatch(/\n\s+id: cut\n/);
    expect(step('Choose the cut')).toContain('VIDEO_CUT: ${{ vars.VIDEO_CUT }}');
    expect(step('Choose the cut')).toContain('npx tsx src/resolve-cut.ts');
  });

  it('renders, narrates and logs the resolved cut, never the raw variable', () => {
    expect(step('Render video')).toContain('VIDEO_CUT: ${{ steps.cut.outputs.cut }}');
    expect(step('Generate narration with ElevenLabs')).toContain('VIDEO_CUT: ${{ steps.cut.outputs.cut }}');
    const log = step('Append to daily-log.json');
    expect(log).toContain('CUT: ${{ steps.cut.outputs.cut }}');
    expect(log).toContain('video/src/daily-log.ts');
    expect(log).toMatch(/--cut "\$CUT"/);
    expect(video().match(/vars\.VIDEO_CUT/g)).toHaveLength(1);
  });
});

// Every scheduled cron must name a locale. The failure this guards against is
// not a crash: an unmapped cron that defaulted to `es` would translate Spanish
// again and leave fr or pt frozen, with every page still rendering.
describe('translate-data.yml schedule', () => {
  const src = () => wf('translate-data.yml');

  it('runs weekly, not daily, and not off the nightly', () => {
    const crons = [...src().matchAll(/- cron: '([^']+)'/g)].map((m) => m[1]);
    expect(crons.length).toBeGreaterThan(0);
    for (const c of crons) {
      const [, , , , dow] = c.split(' ');
      expect(dow, `${c} runs every day — that is what exhausted the quota`).not.toBe('*');
    }
    // The nightly owns 14:00; the hourly scan owns 00:00/06:00/12:00/18:00.
    for (const c of crons) expect(c.split(' ')[1]).toBe('22');
    expect(src()).not.toMatch(/workflow_run:/);
  });

  it('maps every cron it declares to a locale', () => {
    const crons = [...src().matchAll(/- cron: '([^']+)'/g)].map((m) => m[1]);
    const resolve = src().split(/\n\s+- name: /).find((s) => s.startsWith('Resolve target trackers'))!;
    for (const c of crons) {
      expect(resolve, `cron '${c}' has no locale branch`).toContain(`'${c}') LOCALE=`);
    }
    // And an unmapped one is an error, not a silent Spanish run.
    expect(resolve).toMatch(/::error::cron .* has no locale mapping/);
  });

  // Owner decision TR (2026-12-09): one extra Spanish run a week, only when a
  // quota probe shows headroom. Without the gate it would be a second weekly
  // Spanish run spending quota whatever the Max window says.
  it('runs an extra Spanish translation on Wednesday, gated on quota headroom', () => {
    const y = src();
    expect(y).toContain("- cron: '0 22 * * 3'");
    const resolve = y.split(/\n\s+- name: /).find((s) => s.startsWith('Resolve target trackers'))!;
    expect(resolve).toContain("'0 22 * * 3') LOCALE=es; OPTIONAL=true; MODE=extra ;;");
    // The small daily Spanish runs (wave 2) are optional too, tiers 1-3 only.
    expect(y).toContain("- cron: '0 22 * * 1,5,6'");
    expect(resolve).toContain("'0 22 * * 1,5,6') LOCALE=es; OPTIONAL=true; MODE=small ;;");
    expect(y).toMatch(/--max-chars 36000 --batches 1 --per-batch 5 --max-tier 3/);
    // The weekly runs are not optional.
    for (const c of ['0 22 * * 0', '0 22 * * 2', '0 22 * * 4']) {
      expect(resolve).toMatch(new RegExp(`'${c.replace(/\*/g, '\\*')}'\\) LOCALE=[a-z]{2} ;;`));
    }
    expect(resolve).toMatch(/echo "optional=\$OPTIONAL" >> "\$GITHUB_OUTPUT"/);

    const steps = y.split(/\n\s+- name: /);
    const idx = (name: string) => steps.findIndex((s) => s.startsWith(name));
    const probe = steps[idx('Quota probe')];
    const gate = steps[idx('Quota headroom')];
    expect(probe, 'no quota probe step').toBeTruthy();
    expect(gate, 'no quota headroom step').toBeTruthy();
    expect(probe).toMatch(/if: steps\.resolve\.outputs\.optional == 'true'/);
    expect(probe).toContain('continue-on-error: true');
    expect(gate).toMatch(/if: steps\.resolve\.outputs\.optional == 'true'/);
    expect(gate).toContain('scripts/metrics/quota.ts headroom');
    expect(gate).toContain('--max 0.70');
    expect(gate).not.toContain('continue-on-error');
    // The gate runs before the plan, and the plan (hence the translation)
    // stops when the gate says no.
    expect(idx('Quota headroom')).toBeLessThan(idx('Plan pending translations'));
    expect(steps[idx('Plan pending translations')]).toContain("steps.quota_gate.outputs.proceed != 'false'");
    // Validation is untouched: same plan → validate → gate chain.
    expect(steps[idx('Validate per tracker and record hashes')]).toContain('translation-run.ts validate');
  });

  it('covers every locale that has translated data in the repo', () => {
    const { readdirSync, existsSync } = require('node:fs') as typeof import('node:fs');
    const locales = new Set<string>();
    for (const slug of readdirSync('trackers')) {
      if (!existsSync(`trackers/${slug}`)) continue;
      for (const e of readdirSync(`trackers/${slug}`, { withFileTypes: true })) {
        if (e.isDirectory() && e.name.startsWith('data-')) locales.add(e.name.slice(5));
      }
    }
    const resolve = src().split(/\n\s+- name: /).find((s) => s.startsWith('Resolve target trackers'))!;
    for (const loc of locales) {
      expect(resolve, `${loc} has translated data but no cron keeps it current`).toContain(`LOCALE=${loc}`);
    }
  });
});
