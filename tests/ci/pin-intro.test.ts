import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// 2026-12-15: the pinned intro is posted by hand, dry run first, never to the ops chat.
const wf = readFileSync('.github/workflows/pin-intro.yml', 'utf8');

describe('pin-intro.yml', () => {
  it('is manual only, with a dry run by default', () => {
    const on = wf.split(/\njobs:/)[0];
    expect(on).toMatch(/on:\n\s+workflow_dispatch:/);
    expect(on).not.toMatch(/^\s+(schedule|push|pull_request|workflow_run):/m);
    expect(wf).toMatch(/dry_run:\n(\s+[^\n]+\n)*?\s+default: true\n(\s+[^\n]+\n)*?\s+type: boolean/);
  });

  it('passes the input through env and posts only when dry_run is false', () => {
    expect(wf).toContain('DRY_RUN: ${{ inputs.dry_run }}');
    expect(wf).toContain('if [ "$DRY_RUN" = "false" ]; then');
    expect(wf).toContain('npx tsx scripts/pin-intro.ts --dry-run');
    for (const run of wf.split('run: |').slice(1)) expect(run.split(/\n      - /)[0]).not.toContain('${{');
  });

  it('sets the description of the group only when asked to, and never by default', () => {
    expect(wf).toMatch(/what:\n(\s+[^\n]+\n)*?\s+default: intro\n/);
    expect(wf).toContain("if: inputs.what == 'description'");
    expect(wf).toContain('npx tsx scripts/channel-description.ts --dry-run');
  });

  it('gets the public channels; the ops chat id only to refuse it', () => {
    for (const k of ['TELEGRAM_CHANNEL_ID', 'TELEGRAM_CHANNEL_ID_ES', 'BLUESKY_HANDLE', 'BLUESKY_PASSWORD', 'BLUESKY_HANDLE_ES', 'BLUESKY_PASSWORD_ES']) {
      expect(wf).toContain(`${k}: \${{ secrets.${k} }}`);
    }
    // Never mapped onto a destination variable.
    expect(wf).not.toMatch(/TELEGRAM_CHANNEL_ID(_ES)?: \$\{\{ secrets\.TELEGRAM_ALERT_CHAT_ID/);
    expect(readFileSync('scripts/lib/intro-posts.ts', 'utf8')).toContain('equals TELEGRAM_ALERT_CHAT_ID');
  });
});
