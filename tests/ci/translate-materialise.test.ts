import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// The daily write-back from the translation memory (scripts/translate/).
// Since #591 a locale file is served only while it translates today's English,
// and meta/kpis/digests move daily while translate-data.yml runs weekly: this
// workflow keeps them current without spending quota.
const ROOT = resolve(import.meta.dirname, '../..');
const wf = (f: string) => readFileSync(join(ROOT, '.github/workflows', f), 'utf8');
const y = wf('translate-materialise.yml');

describe('translate-materialise.yml', () => {
  it('never calls a model', () => {
    expect(y).not.toMatch(/claude-code-action/);
    expect(y).not.toMatch(/CLAUDE_CODE_OAUTH_TOKEN/);
  });

  it('runs daily, before the 19:30 deploy safety net', () => {
    const crons = [...y.matchAll(/- cron: '([^']+)'/g)].map((m) => m[1]);
    expect(crons).toEqual(['5 19 * * *']);
  });

  it('writes back, validates with --also and commits each locale before the next', () => {
    const loop = y.slice(y.indexOf('for LOCALE in es fr pt; do'), y.indexOf('done\n'));
    expect(loop).toBeTruthy();
    const at = (s: string) => loop.indexOf(s);
    expect(at('cli.ts materialise')).toBeGreaterThan(0);
    expect(at('translation-run.ts validate')).toBeGreaterThan(at('cli.ts materialise'));
    expect(loop).toContain('--also "$RUNNER_TEMP/written-$LOCALE.txt"');
    expect(at('git commit')).toBeGreaterThan(at('translation-run.ts validate'));
    expect(loop).toContain('git add -- "i18n/memory/${LOCALE}.json"');
  });

  it('pushes with push-state.sh and alerts the private ops chat on failure', () => {
    expect(y).toContain('bash scripts/ci/push-state.sh "translation write-back" 5');
    const alert = y.split(/\n\s+- name: /).find((s) => s.includes('bash scripts/ci/ops-alert.sh'))!;
    expect(alert).toMatch(/if: failure\(\)/);
    expect(alert).toContain('TELEGRAM_ALERT_CHAT_ID');
    expect(alert).toContain('TELEGRAM_CHANNEL_ID');
  });

  it('shares a concurrency group with translate-data.yml', () => {
    const group = /concurrency:\n\s+group: (\S+)/;
    expect(y.match(group)?.[1]).toBe('translate-tracker-data');
    expect(wf('translate-data.yml').match(group)?.[1]).toBe('translate-tracker-data');
  });
});
