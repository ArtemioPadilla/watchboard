/**
 * The site menu is on every page (plan 1.4). BaseLayout mounts it, so the only
 * way to lose it is to ask: the globe fills the screen and carries its own.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('the site menu', () => {
  it('only the 3D globe goes without it', () => {
    const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src/pages', 'src/components'], { encoding: 'utf8' })
      .split('\n').filter((f) => f.endsWith('.astro') && fs.existsSync(f));
    const without = files.filter((f) => /menu=\{false\}/.test(fs.readFileSync(f, 'utf8')));
    expect(without).toEqual(['src/pages/[tracker]/globe.astro']);
  });

  it('no page brings a header of its own besides', () => {
    const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src'], { encoding: 'utf8' })
      .split('\n').filter((f) => /\.(astro|tsx)$/.test(f) && fs.existsSync(f));
    expect(files.filter((f) => /import SiteHeader/.test(fs.readFileSync(f, 'utf8')))).toEqual(['src/layouts/BaseLayout.astro']);
  });
});
