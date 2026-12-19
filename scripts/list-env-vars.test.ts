import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanEnvVars, renderMarkdown } from './list-env-vars';

describe('list-env-vars', () => {
  it('finds process.env and import.meta.env reads, dedupes, sorts, skips test files and framework vars', () => {
    const root = mkdtempSync(join(tmpdir(), 'envscan-'));
    mkdirSync(join(root, 'scripts'), { recursive: true });
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'scripts', 'a.ts'), 'const k = process.env.ZETA_KEY; const m = process.env.NODE_ENV; process.env.ALPHA;');
    writeFileSync(join(root, 'src', 'b.astro'), '---\nconst x = import.meta.env.PUBLIC_THING; const y = import.meta.env.BASE_URL;\n---');
    writeFileSync(join(root, 'src', 'c.test.ts'), 'process.env.SHOULD_NOT_APPEAR');
    const uses = scanEnvVars(root);
    expect(uses.map(u => u.name)).toEqual(['ALPHA', 'PUBLIC_THING', 'ZETA_KEY']);
    const md = renderMarkdown(uses);
    expect(md).toContain('| `PUBLIC_THING` | site build |');
    expect(md).toContain('| `ZETA_KEY` | CI scripts |');
    expect(md).not.toContain('NODE_ENV');
  });

  /**
   * Optional build *tuning*, as opposed to configuration the build requires.
   * Each one here must be unset-by-default and leave a complete site when it
   * is: the point of the rule is that someone cloning this repo can run
   * `npm run build` without a list of variables to discover first.
   */
  const OPTIONAL_BUILD_TUNING = new Set([
    // Caps per-event OG images per tracker. Unset builds all 15,583 of them,
    // which is what the deploy and the nightly do; the PR build gate sets 2 to
    // exercise the endpoint without paying 25 minutes for the repetition.
    'OG_EVENT_LIMIT',
    // OG PNGs are palette-encoded with sharp (#660); 1 keeps resvg's truecolor
    // bytes, for comparing or if sharp fails to load somewhere.
    'OG_PNG_TRUECOLOR',
  ]);

  it('the real repo exposes no required variable to the site build beyond analytics and SITE', () => {
    const siteVars = scanEnvVars().filter(u => u.files.some(f => f.startsWith('src/'))).map(u => u.name);
    for (const v of siteVars) {
      expect(
        v === 'SITE' || v.startsWith('PUBLIC_') || OPTIONAL_BUILD_TUNING.has(v),
        `unexpected build-time env var ${v} — if it is optional tuning, add it to OPTIONAL_BUILD_TUNING with the reason`,
      ).toBe(true);
    }
  });
});
