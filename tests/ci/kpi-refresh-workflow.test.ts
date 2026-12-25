/**
 * kpi-refresh.yml (#544): a daily KPI-only re-verification pass. Each
 * assertion is a way the run could go green while its work went nowhere, or
 * write a date that claims a check that did not happen.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { FIGURE_VALUE_MAX } from '../../src/lib/figures';

const src = readFileSync('.github/workflows/kpi-refresh.yml', 'utf8');

/** `run:` bodies (inline or block scalar). Local copy: importing another test file re-runs its suites. */
function runBodies(yaml: string): { line: number; value: string }[] {
  const lines = yaml.split('\n');
  const out: { line: number; value: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(?:-\s+)?run:(?:\s+(.*))?$/);
    if (!m) continue;
    const body: string[] = [];
    const inline = (m[2] ?? '').trim();
    if (inline && !/^[|>]/.test(inline)) body.push(inline);
    let j = i + 1;
    for (; j < lines.length && (lines[j].trim() === '' || lines[j].length - lines[j].trimStart().length > m[1].length); j++) body.push(lines[j]);
    out.push({ line: i + 1, value: body.join('\n') });
  }
  return out;
}
const job = (name: string) => {
  const rest = src.split(`\n  ${name}:\n`)[1];
  expect(rest, `job ${name}`).toBeTruthy();
  const next = rest.search(/\n {2}[a-z][a-z0-9_-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next);
};
/** The agent step's claude_args, allowed_bots and prompt. */
function agentStep() {
  const block = step(job('refresh'), 'Re-verify KPIs with Claude Code');
  const claudeArgs = block.split('claude_args: >-\n')[1].split(/\n\s+prompt: \|\n/)[0];
  return {
    claudeArgs,
    allowedBots: block.match(/allowed_bots: (.*)/)?.[1] ?? '',
    prompt: block.split(/\n\s+prompt: \|\n/)[1],
  };
}
const stepNames = (text: string) => [...text.matchAll(/\n\s+- name: (.*)/g)].map((m) => m[1]);
const step = (text: string, name: string) => {
  const s = text.split(/\n\s+- name: /).find((x) => x.startsWith(`${name}\n`));
  expect(s, name).toBeDefined();
  return s!;
};

describe('kpi-refresh.yml', () => {
  it('runs daily off the nightly (14:00), the video (00:00) and the minute-0 rush', () => {
    const cron = src.match(/- cron: '([^']+)'/)![1];
    const [minute, hour] = cron.split(' ');
    expect(cron.endsWith('* * *')).toBe(true);
    expect(minute).not.toBe('0');
    expect(Number(hour)).toBeGreaterThanOrEqual(7);
    expect(Number(hour)).toBeLessThan(10);
  });

  it('gates on quota headroom (fails closed) before anything spends it', () => {
    const r = job('resolve');
    const names = stepNames(r);
    const order = ['Pick the trackers with the stalest KPIs', 'Quota probe', 'Quota headroom', 'Final tracker list'];
    expect(order.map((n) => names.indexOf(n))).toEqual([...order.map((n) => names.indexOf(n))].sort((a, b) => a - b));
    expect(step(r, 'Quota headroom')).toMatch(/quota\.ts headroom --reading .* --max 0\.70/);
    const gate = step(r, 'Final tracker list');
    expect(gate).toContain('PROCEED: ${{ steps.quota_gate.outputs.proceed }}');
    expect(gate).toMatch(/\[ "\$PROCEED" = "true" \]/);
    expect(src).toContain('slugs_json: ${{ steps.gate.outputs.slugs_json }}');
  });

  it('sizes the run from the trend and trims a raised plan unless the quota has room (self-healing round)', () => {
    const r = job('resolve');
    const pick = step(r, 'Pick the trackers with the stalest KPIs');
    expect(pick).toContain('KPI_REFRESH_TRACKERS: ${{ vars.KPI_REFRESH_TRACKERS }}');
    expect(pick).toContain('KPI_REFRESH_ADAPTIVE: ${{ vars.KPI_REFRESH_ADAPTIVE }}');
    const names = stepNames(r);
    const order = ['Quota headroom', 'Quota room for a raised plan', 'Final tracker list', 'Upload plan'];
    expect(order.map((n) => names.indexOf(n))).toEqual([...order.map((n) => names.indexOf(n))].sort((a, b) => a - b));
    const trim = step(r, 'Quota room for a raised plan');
    expect(trim).toContain("if: steps.quota_gate.outputs.proceed == 'true'");
    expect(trim).toMatch(/kpi-refresh-pick\.ts trim --plan "\$RUNNER_TEMP\/kpi-refresh\/plan\.json"/);
    expect(trim).toContain('--quota-state public/_metrics/quota.json');
    // The matrix and the uploaded plan are the trimmed ones.
    const gate = step(r, 'Final tracker list');
    expect(gate).toContain('SLUGS_JSON: ${{ steps.trim.outputs.slugs_json }}');
    expect(gate).toContain('HAS: ${{ steps.trim.outputs.has_trackers }}');
  });

  it('runs the agent with an explicit tool list, no shell, 40 turns and a structured report', () => {
    const agent = agentStep();
    // One file, by an Edit(path) rule: a bare Write or Edit reaches the whole runner (round 3, N6).
    expect(agent.claudeArgs).toContain('--allowedTools "Read,Edit(/trackers/${{ matrix.slug }}/data/kpis.json),Glob,Grep,WebSearch,WebFetch"');
    expect(agent.claudeArgs).not.toMatch(/dangerously-skip-permissions|Bash/);
    expect(agent.claudeArgs).toMatch(/--max-turns 40\b/);
    expect(agent.claudeArgs).toContain("--json-schema '");
    expect(agent.allowedBots).toContain('github-actions[bot]');
  });

  it('tells the agent the rules the finalize check enforces', () => {
    const p = agentStep().prompt;
    expect(p).toContain('${{ steps.ctx.outputs.brief }}');
    expect(p).toContain('${{ steps.ctx.outputs.tiers }}');
    expect(p).toMatch(/ONLY file you may change is trackers\/\$\{\{ matrix\.slug \}\}\/data\/kpis\.json/);
    expect(p).toMatch(/never its lastUpdated/);
    expect(p).toContain(`at most ${FIGURE_VALUE_MAX} characters`);
    expect(p).toMatch(/Never write a date on a figure you did not confirm/);
    expect(p).toMatch(/UNTRUSTED CONTENT/);
    const ctx = step(job('refresh'), 'Build prompt context');
    expect(ctx).toContain('bash scripts/ci/set-output-file.sh brief /tmp/kpi-brief.txt');
    expect(ctx).toContain('check-source-tiers.ts --print-table > /tmp/tier-table.txt');
  });

  it('passes matrix.slug to scripts through env only', () => {
    expect(runBodies(src).filter((r) => /\$\{\{\s*matrix\./.test(r.value)).map((r) => r.line)).toEqual([]);
  });

  it('collects every agent result, even a failed one, and starts every job from the plan\'s commit', () => {
    const r = job('refresh');
    expect(r).toContain('ref: ${{ needs.resolve.outputs.sha }}');
    expect(step(r, 'Collect the result')).toMatch(/if: always\(\)[\s\S]*kpi-refresh-check\.ts collect --slug "\$SLUG"/);
    expect(step(r, 'Collect the result')).toContain('STRUCTURED_OUTPUT: ${{ steps.refresh.outputs.structured_output }}');
    expect(step(r, 'Collect the result')).toContain('EXECUTION_FILE: ${{ steps.refresh.outputs.execution_file }}');
  });

  it('finalize commits only the files the check wrote, pushes with push-state.sh, then deploys and gates', () => {
    const f = job('finalize');
    expect(f).toMatch(/if: \$\{\{ !cancelled\(\) && needs\.resolve\.result == 'success' && needs\.resolve\.outputs\.has_trackers == 'true' && needs\.refresh\.result != 'skipped' \}\}/);
    expect(stepNames(f).slice(-6)).toEqual(['Check and apply', 'Settle notes', 'Give the same figure to every topic that shows it', 'Commit and push', 'Trigger deploy', 'Gate']);
    const push = step(f, 'Commit and push');
    expect(push).toContain('done < "$RUNNER_TEMP/kpi-files.txt"');
    expect(push).not.toMatch(/git add (-A|\.|trackers)/);
    expect(push).toContain('bash scripts/ci/push-state.sh kpi-refresh 5');
    expect(push).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
    const deploy = step(f, 'Trigger deploy');
    expect(deploy).toContain("if: steps.push.outputs.data == 'true'");
    expect(deploy).toContain('gh workflow run deploy.yml --repo "$REPO" --ref main');
    expect(step(f, 'Gate')).toContain('PROBLEMS: ${{ steps.apply.outputs.problems }}');
  });

  it('updates API-fed KPIs first, with no model, committing only the files the feed wrote or closed figures marked, and resolve still runs if it fails', () => {
    const d = job('data-feeds');
    expect(d).not.toMatch(/claude-code-action|anthropic/);
    expect(stepNames(d)).toEqual(['Checkout', 'Setup Node', 'Install dependencies', 'Update KPIs from public data APIs', 'Read the economic calendars', 'Mark the figures of closed periods', 'Give the same figure to every topic that shows it', 'Link the figures to the pages their topics cite', 'Commit and push', 'Trigger deploy']);
    const push = step(d, 'Commit and push');
    expect(push).toContain('done < "$RUNNER_TEMP/kpi-feed-files.txt"');
    expect(push).not.toMatch(/git add (-A|\.|trackers)/);
    expect(push).toContain('bash scripts/ci/push-state.sh kpi-data-feeds 5');
    expect(step(d, 'Trigger deploy')).toContain("if: steps.push.outputs.data == 'true'");
    const r = job('resolve');
    expect(r).toContain('needs: data-feeds');
    expect(r).toContain('if: ${{ !cancelled() }}');
  });

  it('never writes the files the nightly owns', () => {
    for (const r of runBodies(src)) expect(r.value).not.toMatch(/update-log\.json|meta\.json|digests\.json/);
  });

  it('declares the permissions its steps need', () => {
    // No id-token: the agent step passes the job token (github_token).
    expect(src).not.toMatch(/id-token: write/);
    expect(src).toMatch(/^ {2}actions: write$/m);
    expect(src).toMatch(/^ {2}contents: write$/m);
  });
});
