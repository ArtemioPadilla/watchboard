// Round-2 pipelines audit, N5: daily-video, post-social-queue and
// weekly-digest ran on a push to any branch that touched their file and
// shared the `main-commits` concurrency group with main's state commits, so
// a Dependabot push could cancel a run pending on main. Every workflow in
// that group with a push trigger filters it to main.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';

const WF = resolve(__dirname, '../../.github/workflows');

describe('main-commits workflows run on pushes to main only', () => {
  const files = readdirSync(WF).filter((f) => /\.ya?ml$/.test(f));
  const inGroup = files
    .map((f) => ({ f, y: parse(readFileSync(join(WF, f), 'utf8')) as Record<string, any> }))
    .filter(({ y }) => y?.concurrency?.group === 'main-commits' && y?.on?.push);

  it('finds the three of them', () => {
    expect(inGroup.map((x) => x.f).sort()).toEqual(expect.arrayContaining(['daily-video.yml', 'post-social-queue.yml', 'weekly-digest.yml']));
  });

  it.each(inGroup.map((x) => [x.f, x.y]))('%s', (_f, y) => {
    expect(y.on.push.branches).toEqual(['main']);
  });
});
