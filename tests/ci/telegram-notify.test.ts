import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { ownerOf } from '../../scripts/ci/state-branch';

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
    expect(wf()).toMatch(/workflow_run:(?: +#[^\n]*)?\n\s+workflows: \["Hourly Breaking News Scan"[^\]]*\]/);
    // The scan's name must still be what this listens for.
    expect(readFileSync('.github/workflows/hourly-scan.yml', 'utf8')).toMatch(/^name: Hourly Breaking News Scan$/m);
    expect(wf()).toContain("github.event.workflow_run.conclusion == 'failure'");
  });
});

describe('telegram-notify.yml publishes once and fails loudly', () => {
  it('checks out main, never cancels a run that may have posted', () => {
    const checkouts = wf().match(/uses: actions\/checkout@(?:v\d+|[0-9a-f]{40} # v\d+(?:\.\d+)*)(\n\s+with:\n(\s+\w+: [^\n]+\n)+)?/g) ?? [];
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

// 2026-12-15: the SEPARATE Spanish channels are wired, and off until their secrets exist.
describe('Spanish channels wiring', () => {
  const read = (f: string) => readFileSync(`.github/workflows/${f}`, 'utf8');

  it('telegram-notify passes the Spanish channel and commits its own sent log', () => {
    expect(step('Post hourly tracker updates')).toContain('TELEGRAM_CHANNEL_ID_ES: ${{ secrets.TELEGRAM_CHANNEL_ID_ES }}');
    // Its own sent log rides on state/telegram with the English one (ADR-0005).
    expect(ownerOf('telegram-sent-es.json')).toBe('telegram');
    expect(step('Commit sent log')).toContain('public/_hourly/telegram-sent-es.json');
    expect(step('Commit sent log')).toContain('npx tsx scripts/ci/state-branch.ts push telegram');
  });

  it('the hourly act agent is asked for a Spanish sentence only while the Spanish channel exists, in the same call', () => {
    const wf = read('hourly-scan.yml');
    expect(wf).toContain("HAS_ES_CHANNEL: ${{ secrets.TELEGRAM_CHANNEL_ID_ES != '' }}");
    expect(wf).toMatch(/\$\{\{ steps\.es\.outputs\.ask == 'true' && 'When you wrote or updated an event, also return `summaryEs`/);
    const schema = wf.match(/--json-schema '([^']+)'/)![1];
    const parsed = JSON.parse(schema);
    expect(parsed.properties.summaryEs).toEqual({ type: 'string' });
    expect(parsed.required).not.toContain('summaryEs');
    expect(readFileSync('scripts/ci/write-breaking-digest.ts', 'utf8')).toContain('checkSpanishSummary(structured.summaryEs');
  });

  it('light scan, social queue and nightly read the Spanish secrets; the English steps keep the English ones', () => {
    const ls = read('light-scan.yml');
    for (const k of ['TELEGRAM_CHANNEL_ID_ES', 'BLUESKY_HANDLE_ES', 'BLUESKY_PASSWORD_ES']) expect(ls).toContain(`${k}: `);
    const psq = read('post-social-queue.yml');
    expect(psq).toContain('npx tsx scripts/bluesky-post.ts --account es');
    expect(psq).toMatch(/- name: Post due items from queue to Bluesky\n[\s\S]*?run: npx tsx scripts\/bluesky-post\.ts\n/);
    const nightly = read('update-data.yml');
    expect((nightly.match(/SOCIAL_ES_ENABLED: \$\{\{ secrets\.BLUESKY_HANDLE_ES != '' && secrets\.BLUESKY_PASSWORD_ES != '' \}\}/g) ?? []).length).toBe(2);
    // The password itself never reaches the nightly.
    expect(nightly).not.toMatch(/BLUESKY_PASSWORD_ES: \$\{\{/);
  });
});

// 2026-12-15: alert and confirmation together, and the event link once deployed.
describe('telegram-notify.yml replies to alerts and edits in the event link', () => {
  it('also runs when the deploy finishes, so the event link can be edited in', () => {
    expect(wf()).toMatch(/workflows: \["Hourly Breaking News Scan", "Build and Deploy to GitHub Pages"\]/);
    expect(readFileSync('.github/workflows/deploy.yml', 'utf8')).toMatch(/^name: Build and Deploy to GitHub Pages$/m);
    // Neither upstream runs on pull requests (dangerous-triggers review).
    for (const f of ['deploy.yml', 'hourly-scan.yml']) {
      const on = readFileSync(`.github/workflows/${f}`, 'utf8').split(/\njobs:/)[0];
      expect(on, f).not.toMatch(/^\s+pull_request(_target)?:/m);
    }
  });

  it("reads the light scan's state.json for alert ids and never writes or stages it", () => {
    const script = readFileSync('scripts/telegram-channel.ts', 'utf8');
    expect(script).toContain("join(ROOT, 'public', '_hourly', 'state.json')");
    expect(script).toMatch(/loadAlerts/);
    // Only the sent logs, and what the browser alerts read, are written.
    for (const m of script.matchAll(/writeFileSync\(([^,]+),/g)) expect(m[1]).toMatch(/SENT_LOGS|^PUSH_NOTICES$/);
    expect(wf()).not.toMatch(/git add[^\n]*state\.json/);
  });
});
