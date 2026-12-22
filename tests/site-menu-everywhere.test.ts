/**
 * The site menu is on every page (plan 1.4). BaseLayout mounts it, so the only
 * way to lose it is to ask: these five fill the screen and carry their own.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('the site menu', () => {
  it('only the home page and the 3D globe go without it', () => {
    const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src/pages', 'src/components'], { encoding: 'utf8' })
      .split('\n').filter((f) => f.endsWith('.astro') && fs.existsSync(f));
    const without = files.filter((f) => /menu=\{false\}/.test(fs.readFileSync(f, 'utf8')));
    expect(without.sort()).toEqual([
      'src/pages/[tracker]/globe.astro', 'src/pages/es/index.astro', 'src/pages/fr/index.astro', 'src/pages/index.astro', 'src/pages/pt/index.astro',
    ]);
  });

  it('no page brings a header of its own besides', () => {
    const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src'], { encoding: 'utf8' })
      .split('\n').filter((f) => /\.(astro|tsx)$/.test(f) && fs.existsSync(f));
    expect(files.filter((f) => /import SiteHeader/.test(fs.readFileSync(f, 'utf8')))).toEqual(['src/layouts/BaseLayout.astro']);
  });
});
