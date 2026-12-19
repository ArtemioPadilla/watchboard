// Round-2 pipelines audit, N6: translate-data.yml published translations
// that reached the site only with the next nightly or the 19:30 safety net
// (a GITHUB_TOKEN push starts no workflow; deploy.yml ignores trackers/**).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';

const y = parse(readFileSync(resolve(__dirname, '../../.github/workflows/translate-data.yml'), 'utf8')) as Record<string, any>;
const job = y.jobs.translate;
const names: string[] = job.steps.map((s: { name?: string }) => s.name ?? '');
const step = job.steps[names.indexOf('Trigger deploy')];

describe('translate-data.yml dispatches deploy.yml after publishing', () => {
  it('runs right after the push, gated on it, with actions: write on the job', () => {
    expect(names.indexOf('Trigger deploy')).toBe(names.indexOf('Commit and push') + 1);
    expect(step.if).toBe("steps.push.outputs.pushed == 'true'");
    expect(step['continue-on-error']).toBeUndefined();
    expect(job.permissions).toMatchObject({ actions: 'write', contents: 'write', 'id-token': 'write' });
    expect(step.env).toMatchObject({ GH_TOKEN: '${{ secrets.GITHUB_TOKEN }}', PUBLISHED: "${{ steps.validate.outputs.published || '0' }}" });
  });

  it('dispatches only when trackers were published', () => {
    const run = (published: string) => {
      const r = spawnSync('bash', ['-ec', `gh() { echo "gh $*"; }\n${step.run}`], { encoding: 'utf8', env: { ...process.env, PUBLISHED: published, REPO: 'o/r' } });
      expect(r.status).toBe(0);
      return r.stdout;
    };
    expect(run('0')).not.toContain('gh workflow run');
    expect(run('3')).toContain('gh workflow run deploy.yml --repo o/r --ref main');
  });
});
