// Every third-party action is pinned to a commit SHA (security audit
// 2026-12-19, step 12a; zizmor `unpinned-uses`). A tag can be moved to other
// code after review; a SHA cannot. scripts/ci/pin-actions.ts writes the
// `@<sha> # <tag>` form and Dependabot (.github/dependabot.yml) keeps it
// current. Local actions (`./…`) and `docker://` images are exempt.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');

function yamlFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...yamlFiles(p));
    else if (/\.ya?ml$/.test(name)) out.push(p);
  }
  return out;
}

describe('GitHub Actions references', () => {
  const files = [...yamlFiles(path.join(ROOT, '.github/workflows')), ...yamlFiles(path.join(ROOT, '.github/actions'))];
  const refs = files.flatMap((f) =>
    readFileSync(f, 'utf8').split('\n')
      .map((line, i) => ({ f: path.relative(ROOT, f), line: i + 1, m: line.match(/^\s*-?\s*uses:\s*['"]?([^\s'"#]+)/) }))
      .filter((r) => r.m)
      .map((r) => ({ where: `${r.f}:${r.line}`, ref: r.m![1] })),
  );

  it('finds the references (a scanner that finds nothing would pass everything)', () => {
    expect(refs.length).toBeGreaterThan(100);
  });

  it('pins every third-party action to a full commit SHA', () => {
    const unpinned = refs
      .filter(({ ref }) => !ref.startsWith('./') && !ref.startsWith('docker://'))
      .filter(({ ref }) => !/@[0-9a-f]{40}$/.test(ref))
      .map(({ where, ref }) => `${where} ${ref} (run: npx tsx scripts/ci/pin-actions.ts --apply)`);
    expect(unpinned).toEqual([]);
  });
});
