import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

// P-12 (review 2026-12): telegram-notify.yml ran green 74 times from 9 Aug
// without sending anything, because its only input, today-updates.json, was
// written only by the disabled X steps of hourly-scan.yml (hourly-post.ts).
const wf = () => readFileSync('.github/workflows/telegram-notify.yml', 'utf8');
const steps = () => wf().split(/\n\s+- name: /);
const step = (name: string) => {
  const s = steps().find((x) => x.startsWith(`${name}\n`));
  expect(s, name).toBeDefined();
  return s as string;
};

describe('telegram-notify.yml reads what the hourly pipeline actually commits', () => {
  it('no longer depends on the dead today-updates.json manifest', () => {
    const code = wf().split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    expect(code).not.toContain('today-updates.json');
    const script = readFileSync('scripts/telegram-channel.ts', 'utf8') + readFileSync('scripts/lib/telegram-updates.ts', 'utf8');
    expect(script).not.toMatch(/PATHS\.manifest|loadManifest/);
    expect(readFileSync('scripts/lib/telegram-updates.ts', 'utf8')).toContain("'hourly-scan'");
  });

  it('the X-only writer of that manifest is gone', () => {
    expect(existsSync('scripts/hourly-post.ts')).toBe(false);
  });

  it('runs after every hourly scan that may have committed, including a failed one', () => {
    expect(wf()).toMatch(/workflow_run:(?: +#[^\n]*)?\n\s+workflows: \["Hourly Breaking News Scan"\]/);
    // The scan's name must still be what this listens for.
    expect(readFileSync('.github/workflows/hourly-scan.yml', 'utf8')).toMatch(/^name: Hourly Breaking News Scan$/m);
    expect(wf()).toContain("github.event.workflow_run.conclusion == 'failure'");
  });
});

describe('telegram-notify.yml publishes once and fails loudly', () => {
  it('checks out main, never cancels a run that may have posted', () => {
    const checkouts = wf().match(/uses: actions\/checkout@v\d+(\n\s+with:\n(\s+\w+: [^\n]+\n)+)?/g) ?? [];
    expect(checkouts.length).toBeGreaterThan(0);
    for (const c of checkouts) expect(c).toMatch(/ref: main/);
    expect(wf()).toMatch(/concurrency:\s*\n\s*group: [^\n]+\n\s*cancel-in-progress: false/);
  });

  it('posts to the public channel with the private ops chat available for failure alerts', () => {
    const s = step('Post hourly tracker updates');
    expect(s).toContain('npx tsx scripts/telegram-channel.ts');
    expect(s).toContain('TELEGRAM_CHANNEL_ID: ${{ secrets.TELEGRAM_CHANNEL_ID }}');
    expect(s).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
    expect(s).toMatch(/\n\s+id: send\n/);
    expect(s).toMatch(/\n\s+continue-on-error: true\n/);
    expect(readFileSync('scripts/telegram-channel.ts', 'utf8')).toContain('scripts/ci/ops-alert.sh');
  });

  it('always pushes the sent log to state/telegram (ADR-0005), after pulling it before the post', () => {
    const s = step('Commit sent log');
    expect(s).toMatch(/\n\s+if: always\(\) && steps\.state\.outcome == 'success'\n/);
    expect(s).toContain('npx tsx scripts/ci/state-branch.ts push telegram');
    expect(s).not.toMatch(/\bgit (add|commit)\b/);
    const all = steps();
    const pull = all.findIndex((x) => x.startsWith('Pull sent log\n'));
    expect(pull).toBeGreaterThanOrEqual(0);
    expect(pull).toBeLessThan(all.findIndex((x) => x.startsWith('Post hourly tracker updates\n')));
    expect(all[pull]).toMatch(/run: npx tsx scripts\/ci\/state-branch\.ts pull telegram$/m);
    expect(all[pull]).not.toContain('--optional');
    expect(s).toContain('TELEGRAM_ALERT_CHAT_ID: ${{ secrets.TELEGRAM_ALERT_CHAT_ID }}');
    expect(s).not.toMatch(/git pull --rebase origin main && git push/);
  });

  it('turns the job red after a failed post, once the sent log is committed', () => {
    const all = steps();
    const commit = all.findIndex((s) => s.startsWith('Commit sent log\n'));
    const gate = all.findIndex((s) => s.startsWith('Fail job if a post failed\n'));
    expect(gate).toBeGreaterThan(commit);
    expect(all[gate]).toContain("steps.send.outcome == 'failure'");
    expect(all[gate]).toMatch(/exit 1/);
  });
});
