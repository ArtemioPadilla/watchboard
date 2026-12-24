// Round-3 pipelines audit (2026-12-20), N1 and N8.
//
// N1: GitHub emits no `workflow_run` for a run started with GITHUB_TOKEN. The
// light scan dispatches the heavy scan with it, and the heavy scan, seed/init
// and translate dispatch deploy.yml with it, so telegram-notify.yml ("after
// every heavy scan and every deploy") ran after none of them: 25 of 26
// bot-dispatched heavy scans and 21 of 21 dispatched deploys since 2026-12-17.
// Both upstreams now dispatch it themselves.
//
// N8: an act job that wrote nothing still commits its metrics run file as
// "chore(hourly): update …", and trigger-deploy matched on the message.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';

const wf = (name: string) => parse(readFileSync(resolve(__dirname, '../../.github/workflows', name), 'utf8')) as Record<string, any>;
const stepOf = (job: any, name: string) => job.steps.find((s: { name?: string }) => s.name === name);

const hourly = wf('hourly-scan.yml');
const deploy = wf('deploy.yml');
const notify = wf('telegram-notify.yml');
const selfHeal = wf('self-heal.yml');

describe('telegram-notify is dispatched by its upstreams (N1)', () => {
  it('the heavy scan dispatches it whenever the act matrix ran, whatever the deploy step did', () => {
    const job = hourly.jobs['trigger-deploy'];
    expect(job.if).toBe("${{ !cancelled() && needs.act.result != 'skipped' }}");
    const step = stepOf(job, 'Dispatch the Telegram channel run');
    expect(step.if).toBe('${{ !cancelled() }}');
    expect(step.run).toBe('gh workflow run telegram-notify.yml --repo "$REPO" --ref main');
    expect(step['continue-on-error']).toBeUndefined();
    expect(step.env).toMatchObject({ GH_TOKEN: '${{ secrets.GITHUB_TOKEN }}', REPO: '${{ github.repository }}' });
    // Permissions are per job since the round-3 security fix (N5).
    expect(job.permissions?.actions).toBe('write');
    // After the deploy decision, so a failed deploy dispatch does not hide it (if: !cancelled()).
    const names = job.steps.map((s: { name?: string }) => s.name);
    expect(names.indexOf('Dispatch the Telegram channel run')).toBeGreaterThan(names.indexOf('Trigger deploy if breaking news was published'));
  });

  it('a successful deploy dispatches it, with actions: write on that job only', () => {
    const job = deploy.jobs['notify-telegram'];
    expect(job.needs).toBe('deploy');
    expect(job.if).toBe("${{ !cancelled() && needs.deploy.result == 'success' }}");
    expect(job.permissions).toEqual({ actions: 'write' });
    expect(job.steps).toHaveLength(1);
    expect(job.steps[0].run).toBe('gh workflow run telegram-notify.yml --repo "$REPO" --ref main');
    expect(deploy.permissions.actions).toBeUndefined();
    for (const [name, j] of Object.entries<any>(deploy.jobs)) if (name !== 'notify-telegram') expect(j.permissions?.actions, name).not.toBe('write');
  });

  it('a dispatch and a workflow_run for the same upstream cannot double-post', () => {
    // What protects it: the runs are serialised and never cancelled, and
    // each one pulls the sent log (state/telegram) before it posts.
    expect(notify.on.workflow_dispatch).toBeDefined();
    expect(notify.concurrency).toEqual({ group: 'telegram-notify', 'cancel-in-progress': false });
    const names: string[] = notify.jobs.notify.steps.map((s: { name?: string }) => s.name ?? '');
    expect(names.indexOf('Pull sent log')).toBeGreaterThan(-1);
    expect(names.indexOf('Pull sent log')).toBeLessThan(names.indexOf('Post hourly tracker updates'));
    expect(stepOf(notify.jobs.notify, 'Pull sent log').run).toContain('state-branch.ts pull telegram');
    // The job's `if` lets a dispatch through (it only filters workflow_run conclusions).
    expect(notify.jobs.notify.if).toContain("github.event_name != 'workflow_run'");
  });

  it('a failed heavy scan wakes the self-heal watchdog itself', () => {
    const step = stepOf(hourly.jobs['notify-failure'], 'Wake the self-heal watchdog');
    expect(step.run).toBe('gh workflow run self-heal.yml --repo "$REPO" --ref main');
    expect(step['continue-on-error']).toBe(true);
    const names = hourly.jobs['notify-failure'].steps.map((s: { name?: string }) => s.name);
    expect(names.at(-1)).toBe('Wake the self-heal watchdog');
    // The target accepts a dispatch with no input and runs for real on it.
    expect(selfHeal.on.workflow_dispatch.inputs.dry_run.default).toBe(false);
    expect(selfHeal.jobs.watch.if).toContain("github.event_name != 'workflow_run'");
  });
});

describe('the heavy scan deploys only when an hourly commit of the run changed trackers/ (N8)', () => {
  const step = stepOf(hourly.jobs['trigger-deploy'], 'Trigger deploy if breaking news was published');

  // A fake `gh`: run start, commits since then (sha<TAB>message), files per sha.
  const run = (o: { started?: string | null; commits?: Array<[string, string]> | null; files?: Record<string, string[] | null> }) => {
    const fake = `
gh() {
  case "$1 $2" in
    "api repos/o/r/actions/runs/77") ${o.started === null ? 'return 1' : `echo "${o.started ?? '2026-12-20T01:00:00Z'}"`} ;;
    "api repos/o/r/commits?sha=main&since="*)
      ${o.commits === null ? 'return 1' : ''}
      echo "LIST $2" >&2
      printf '%s' "$COMMITS" | while IFS=$'\\t' read -r sha msg; do
        if printf '%s' "$msg" | grep -qE '^(chore|feat)\\(hourly\\):'; then echo "$sha"; fi
      done ;;
    "api repos/o/r/commits/"*)
      sha="\${2##*/}"
      f="FILES_$sha"
      [ "\${!f}" = "FAIL" ] && return 1
      printf '%s\\n' "\${!f}" | tr ' ' '\\n' ;;
    "workflow run") echo "DISPATCH $*" ;;
    *) echo "unexpected gh $*" >&2; return 1 ;;
  esac
}
`;
    const env: Record<string, string> = { PATH: process.env.PATH!, REPO: 'o/r', RUN_ID: '77' };
    env.COMMITS = (o.commits ?? []).map(([sha, msg]) => `${sha}\t${msg}\n`).join('');
    for (const [sha, files] of Object.entries(o.files ?? {})) env[`FILES_${sha}`] = files === null ? 'FAIL' : files.join(' ');
    const r = spawnSync('bash', ['-ec', `${fake}\n${step.run}`], { encoding: 'utf8', env });
    expect(r.status, r.stderr).toBe(0);
    return { out: r.stdout, err: r.stderr, deployed: r.stdout.includes('DISPATCH workflow run deploy.yml --repo o/r --ref main') };
  };

  it('passes the repository and run id through env, never into the script', () => {
    expect(step.run).not.toContain('${{');
    expect(step.env).toMatchObject({ REPO: '${{ github.repository }}', RUN_ID: '${{ github.run_id }}' });
  });

  it('a skipped act job (only its metrics run file committed) starts no deploy', () => {
    const r = run({
      commits: [['aaa111', 'chore(hourly): update turkey 2026-12-20T01:10:00Z']],
      files: { aaa111: ['public/_metrics/runs/2026-12-20T01-10-00Z-turkey.json'] },
    });
    expect(r.deployed).toBe(false);
    expect(r.out).toContain('changed trackers/ (1 checked) — skipping deploy trigger');
    // Only commits since this run started are read.
    expect(r.err).toContain('since=2026-12-20T01:00:00Z');
  });

  it('an hourly commit that changed tracker data deploys', () => {
    const r = run({
      commits: [
        ['aaa111', 'chore(hourly): update turkey 2026-12-20T01:10:00Z'],
        ['bbb222', 'chore(hourly): update france 2026-12-20T01:11:00Z'],
      ],
      files: {
        aaa111: ['public/_metrics/runs/2026-12-20T01-10-00Z-turkey.json'],
        bbb222: ['public/_metrics/runs/2026-12-20T01-11-00Z-france.json', 'trackers/france/data/events/2026-12-19.json', 'trackers/france/data/digests.json'],
      },
    });
    expect(r.deployed).toBe(true);
    expect(r.out).toContain('Hourly commit bbb222 changed tracker data');
  });

  it('commits of other workflows, and no commits at all, start no deploy', () => {
    expect(run({ commits: [['ccc333', 'chore(social): post queue 2026-12-20T01:13:00Z']], files: { ccc333: ['trackers/x/data/meta.json'] } }).deployed).toBe(false);
    expect(run({ commits: [] }).deployed).toBe(false);
  });

  it('fails open: an API error deploys rather than leaving data undeployed', () => {
    expect(run({ started: null }).deployed).toBe(true);
    expect(run({ commits: null }).deployed).toBe(true);
    const r = run({ commits: [['ddd444', 'chore(hourly): update peru 2026-12-20T01:10:00Z']], files: { ddd444: null } });
    expect(r.deployed).toBe(true);
    expect(r.out).toContain('::warning::Could not read the files of ddd444');
  });
});
