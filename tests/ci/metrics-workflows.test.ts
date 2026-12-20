import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Review 2026-12, items O-01, O-03, AUD-03 and AI-07: the wiring of the
// metrics scripts into the workflows. Each assertion is something that, if it
// regressed, would leave a step green while its work went nowhere.
const read = (f: string) => readFileSync(f, 'utf8');
const stepsOf = (wf: string) => wf.split(/\n\s+- name: /);
const step = (wf: string, name: string) => {
  const s = stepsOf(wf).find((x) => x.startsWith(`${name}\n`));
  expect(s, name).toBeDefined();
  return s as string;
};
const order = (wf: string, names: string[]) => {
  const idx = names.map((n) => wf.indexOf(`- name: ${n}\n`));
  for (const i of idx) expect(i).toBeGreaterThan(-1);
  expect([...idx].sort((a, b) => a - b)).toEqual(idx);
};

describe('nightly quota guard (AI-07)', () => {
  const wf = read('.github/workflows/update-data.yml');

  it('the matrix is computed from the guard, falling back to the unguarded list', () => {
    expect(wf).toContain('slugs_json: ${{ steps.final.outputs.slugs_json }}');
    expect(wf).toContain('has_trackers: ${{ steps.final.outputs.has_trackers }}');
    order(wf, ['Resolve eligible trackers', 'Quota probe', 'Quota guard', 'Final tracker list', 'Generate sibling brief']);
    const f = step(wf, 'Final tracker list');
    expect(f).toContain('GUARD_OUTCOME: ${{ steps.quota_guard.outcome }}');
    expect(f).toMatch(/if \[ "\$GUARD_OUTCOME" = "success" \]/);
    const g = step(wf, 'Quota guard');
    expect(g).toContain('steps.quota_probe.outputs.execution_file');
    expect(g).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
  });

  it('a session cut off by the plan limit fails before "Stamp update-log" can fake a run', () => {
    order(wf, ['Update data with Claude Code', 'Quota reading', 'Stamp update-log', 'Upload tracker changes']);
    const r = step(wf, 'Quota reading');
    expect(r).toContain('--fail-on-rejected');
    expect(r).not.toMatch(/continue-on-error/);
    expect(step(wf, 'Stamp update-log')).toMatch(/if: success\(\)/);
    // The path is the one claude-code-action writes (base-action/src/execution-file.ts).
    expect(r).toContain('$RUNNER_TEMP/claude-execution-output.json');
  });

  it('the night\'s readings reach public/_metrics/ before the metrics commit', () => {
    order(wf, ['Download quota readings', 'Record quota readings', 'Commit and push metrics']);
    expect(step(wf, 'Record quota readings')).toContain('--state public/_metrics/quota.json');
    expect(step(wf, 'Commit and push metrics')).toContain('git add public/_metrics/');
  });
});

describe('delivery canary (O-03)', () => {
  const wf = read('.github/workflows/credential-canary.yml');

  it('runs every few hours, the Claude credential check stays daily', () => {
    expect(wf).toMatch(/cron: '0 6 \* \* \*'/);
    expect(wf).toMatch(/cron: '23 \*\/3 \* \* \*'/);
    // A Worker dispatch (scheduler_slot) counts as the cron it stands in for.
    expect(wf).toContain("(github.event.schedule || inputs.scheduler_slot || '0 6 * * *') == '0 6 * * *'");
  });

  it('alerts the private ops chat only, and the dry-run input reaches --break', () => {
    const s = step(wf, 'Check delivery');
    expect(s).toContain('npx tsx scripts/metrics/delivery-canary.ts --alert --break "$BREAK_CHECK"');
    expect(s).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
    expect(s).not.toMatch(/TELEGRAM_CHAT_ID: \$\{\{ secrets\.TELEGRAM_CHANNEL_ID/);
    expect(s).not.toMatch(/continue-on-error/);
    expect(read('scripts/metrics/delivery-canary.ts')).toContain("scripts/ci/ops-alert.sh");
    // The light-scan limit is 60 until the Worker scheduler (#416) lands.
    expect(s).toContain("LIGHT_SCAN_MAX_AGE_MIN: ${{ vars.LIGHT_SCAN_MAX_AGE_MIN || '60' }}");
  });

  // 2026-12-15: the Worker scheduler (GITHUB_DISPATCH_TOKEN) is watched by the delivery job.
  it('the delivery job checks the scheduler, and its dry-run can break it', () => {
    const canary = read('scripts/metrics/delivery-canary.ts');
    expect(canary).toContain("'https://push.watchboard.dev/health'");
    expect(canary).toContain("workflows?.['light-scan.yml']");
    expect(canary).toMatch(/schedulerMaxAgeMin: 30/);
    expect(wf).toMatch(/options: \[none, light-scan, telegram, deploy, artifact, scheduler\]/);
    // The delivery job is the one running every 3 h, and it alerts only the ops chat.
    expect(step(wf, 'Check delivery')).toContain('--alert');
  });

  it('the canary reads the quota of its own Claude session', () => {
    expect(step(wf, 'Check Claude quota')).toContain('steps.claude.outputs.execution_file');
  });
});

describe('daily metrics (O-01, AUD-03)', () => {
  const wf = read('.github/workflows/metrics-daily.yml');

  it('runs every collector and commits what they wrote, one path at a time', () => {
    order(wf, ['Archive GitHub traffic', 'Audience series', 'Fill utmClicks from PostHog', 'Latency ledger', 'Commit metrics']);
    const c = step(wf, 'Commit metrics');
    for (const f of ['latency.json', 'audience.json', 'github-traffic.json']) expect(c).toContain(`public/_metrics/${f}`);
    expect(c).toMatch(/\[ -f "\$f" \] && git add -- "\$f"/);
    expect(c).toContain('scripts/ci/push-state.sh metrics-daily');
  });

  it('GitHub traffic uses its own token: GITHUB_TOKEN cannot read /traffic', () => {
    expect(step(wf, 'Archive GitHub traffic')).toContain('TRAFFIC_TOKEN: ${{ secrets.TRAFFIC_TOKEN }}');
  });

  it('has history for git log -S and permission to read and dispatch deploy runs', () => {
    expect(wf).toContain('--shallow-since');
    expect(wf).toMatch(/actions: write/);
  });
  it('dispatches deploy.yml after a metrics commit, so /metrics/ shows the day (the site serves the deployed copy)', () => {
    order(wf, ['Commit metrics', 'Deploy so /metrics/ shows today\'s numbers', 'Weekly social summary']);
    expect(step(wf, 'Commit metrics')).toContain('echo "committed=true" >> "$GITHUB_OUTPUT"');
    const deploy = step(wf, "Deploy so /metrics/ shows today's numbers");
    expect(deploy).toContain("steps.commit.outputs.committed == 'true'");
    expect(deploy).toContain('gh workflow run deploy.yml');
  });
  it('measures social engagement after audience.json exists and commits it', () => {
    order(wf, ['Audience series', 'Social engagement by kind of post', 'Commit metrics', 'Weekly social summary', 'Fail if a configured collector failed']);
    expect(step(wf, 'Social engagement by kind of post')).toContain('scripts/metrics/social-engagement.ts collect');
    expect(step(wf, 'Commit metrics')).toContain('public/_metrics/social-engagement.json');
    expect(step(wf, 'Fail if a configured collector failed')).toContain('engagement:${{ steps.engagement.outcome }}');
  });

  it('breaks down website traffic after audience, commits it and gates on it', () => {
    order(wf, ['Audience series', 'Website traffic breakdown', 'Commit metrics', 'Weekly social summary', 'Fail if a configured collector failed']);
    const s = step(wf, 'Website traffic breakdown');
    expect(s).toContain('scripts/metrics/traffic.ts collect');
    expect(s).toContain('continue-on-error: true');
    expect(s).toContain('POSTHOG_PERSONAL_API_KEY: ${{ secrets.POSTHOG_PERSONAL_API_KEY }}');
    expect(step(wf, 'Commit metrics')).toContain('public/_metrics/traffic.json');
    expect(step(wf, 'Fail if a configured collector failed')).toContain('webtraffic:${{ steps.webtraffic.outcome }}');
    // Traffic lines ride in the Monday note to the private chat; a failure there never blocks it.
    expect(step(wf, 'Weekly social summary')).toMatch(/traffic\.ts summary\)" \|\| web=/);
  });

  it('measures the homepage photos, commits images.json and gates on it', () => {
    order(wf, ['Homepage photos', 'Commit metrics', 'Fail if a configured collector failed']);
    const s = step(wf, 'Homepage photos');
    expect(s).toContain('scripts/metrics/images.ts');
    expect(s).toContain('continue-on-error: true');
    expect(step(wf, 'Commit metrics')).toContain('public/_metrics/images.json');
    expect(step(wf, 'Fail if a configured collector failed')).toContain('images:${{ steps.images.outcome }}');
  });

  it('sends the weekly summary on Mondays to the private ops chat only', () => {
    const s = step(wf, 'Weekly social summary');
    expect(s).toMatch(/date -u \+%u\)" != "1"/);
    expect(s).toContain('bash scripts/ci/ops-alert.sh "$summary"');
    expect(s).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
    // The public channel id is there only for ops-alert.sh's guard; nothing posts to it.
    expect(s).not.toMatch(/chat_id=\$\{?TELEGRAM_CHANNEL_ID/);
    expect(s).not.toContain('sendMessage');
    // The dispatch input reaches the script through env, never inline.
    expect(s).toContain('FORCE_SUMMARY: ${{ inputs.weekly_summary }}');
    expect(s.split('run: |')[1]).not.toContain('${{');
  });
});
