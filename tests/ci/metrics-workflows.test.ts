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
    expect(wf).toContain("if: github.event_name != 'schedule' || github.event.schedule == '0 6 * * *'");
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

  it('has history for git log -S and permission to read deploy runs', () => {
    expect(wf).toContain('--shallow-since');
    expect(wf).toMatch(/actions: read/);
  });
});
