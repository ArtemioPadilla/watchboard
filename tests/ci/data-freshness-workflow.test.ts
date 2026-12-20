/**
 * data-freshness.yml after the self-healing round (#544): the KPI share alerts
 * only when the healing fails, the series it reads tomorrow is committed every
 * day, alerts go to the private ops chat only, and the issue closes itself.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const src = readFileSync('.github/workflows/data-freshness.yml', 'utf8');
const step = (name: string) => {
  const s = src.split(/\n\s+- name: /).find((x) => x.startsWith(`${name}\n`));
  expect(s, name).toBeDefined();
  return s!;
};
const stepNames = [...src.matchAll(/\n\s+- name: (.*)/g)].map((m) => m[1]);

describe('data-freshness.yml', () => {
  it('writes the trend and the alert text from the check, on main, one run at a time', () => {
    expect(step('Check data freshness')).toContain('scripts/check-data-freshness.ts --alert-out "$RUNNER_TEMP/freshness-alert.txt"');
    expect(src).toMatch(/uses: actions\/checkout@(?:v\d+|[0-9a-f]{40} # v\d+(?:\.\d+)*)\n\s+with:\n\s+ref: main/);
    expect(src).toMatch(/concurrency:\n\s+group: data-freshness\n\s+cancel-in-progress: false/);
    expect(src).toMatch(/^ {2}contents: write/m);
    expect(src).toMatch(/^ {2}issues: write/m);
  });

  it('commits public/_metrics/freshness.json whatever the check decided, with push-state.sh', () => {
    const c = step('Commit the freshness series');
    expect(c).toContain('if: always()');
    expect(c).toContain('f=public/_metrics/freshness.json');
    expect(c).toContain('git add -- "$f"');
    expect(c).not.toMatch(/git add (-A|\.)/);
    expect(c).toContain('bash scripts/ci/push-state.sh data-freshness 5');
    expect(c).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
    expect(stepNames.indexOf('Commit the freshness series')).toBeLessThan(stepNames.indexOf('Alert'));
  });

  it('alerts the private ops chat through ops-alert.sh, at most once a day, and never the public channel', () => {
    const a = step('Alert');
    // always(): a failed push of the series must not swallow the alert.
    expect(a).toContain("if: always() && steps.check.outcome != 'success'");
    expect(a).toContain('NOTIFY: ${{ steps.check.outputs.notify }}');
    // The once-a-day guard comes before anything is sent.
    expect(a.indexOf('if [ "${NOTIFY}" = "false" ]')).toBeLessThan(a.indexOf('bash scripts/ci/ops-alert.sh'));
    expect(a).toContain('bash scripts/ci/ops-alert.sh "$(cat "$ALERT")"');
    expect(a).toContain('gh issue comment "$EXISTING" --body-file /tmp/freshness-comment.md');
    // The public channel id is only there for ops-alert.sh to refuse it.
    expect(src).not.toMatch(/TELEGRAM_CHAT_ID:\s*\$\{\{ secrets\.TELEGRAM_CHANNEL_ID/);
    expect(src).not.toMatch(/chat_id=?\$\{?TELEGRAM_CHANNEL_ID/);
    expect(src).not.toContain('api.telegram.org');
  });

  it('closes the freshness issue when the check says so, with the figures, and tells the ops chat', () => {
    const c = step('Close the freshness issue');
    expect(c).toContain("if: always() && steps.check.outputs.close_issue == 'true'");
    expect(c).toContain('TREND: ${{ steps.check.outputs.trend_line }}');
    expect(c).toMatch(/gh issue comment "\$EXISTING" --body-file \/tmp\/freshness-close\.md\n\s+gh issue close "\$EXISTING"/);
    expect(c).toContain('ops-alert.sh');
  });

  it('passes step outputs to scripts through env only', () => {
    const runs = src.split('\n').filter((l) => /\$\{\{\s*steps\./.test(l));
    for (const l of runs) expect(l, l).toMatch(/^\s+[A-Z_]+: \$\{\{ steps\.|^\s+if: /);
  });
});

describe('the Monday ops summary', () => {
  it('ends with the stale-KPI line from the freshness series, never fatal', () => {
    const m = readFileSync('.github/workflows/metrics-daily.yml', 'utf8');
    expect(m).toContain("npx tsx scripts/check-data-freshness.ts weekly-line || echo 'KPIs viejos: sin resumen (ver el log).'");
  });
});
