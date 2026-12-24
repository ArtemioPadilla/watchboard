import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { entryScripts, PAGE_KINDS, staticImports, weigh } from './page-weight';

const HTML = `<script type="module" src="/_astro/page.js"></script><script src="https://cdn.test/x.js"></script><script>inline()</script>
<astro-island component-url="/_astro/Map.js" renderer-url="/_astro/client.js" client="visible"></astro-island>
<astro-island component-url="/_astro/Alerts.js" renderer-url="/_astro/client.js" client="idle"></astro-island>`;

describe('page-weight', () => {
  it('counts what runs by itself, not the map that waits to be seen', () => {
    expect(entryScripts(HTML)).toEqual(['/_astro/page.js', '/_astro/Alerts.js', '/_astro/client.js']);
  });

  it('follows static imports only', () => {
    expect(staticImports('import{a}from"./a.js";import"./b.js";const c=()=>import("./c.js");export*from"/_astro/d.js"', '/_astro/x.js'))
      .toEqual(['/_astro/a.js', '/_astro/b.js', '/_astro/d.js']);
  });

  it('weighs each file once and names the ones that are not there', async () => {
    const files: Record<string, string> = { '/_astro/page.js': 'import"./shared.js"', '/_astro/Alerts.js': 'import"./shared.js"', '/_astro/shared.js': 'x'.repeat(5000) };
    const reads: string[] = [];
    const w = await weigh(HTML, async (p) => { reads.push(p); return files[p] ? Buffer.from(files[p]) : null; });
    expect(w.missing).toEqual(['/_astro/client.js']);
    expect(reads.filter((p) => p === '/_astro/shared.js')).toHaveLength(1);
    expect(w.js).toBeGreaterThan(50);
  });

  it('every kind has its limits, and the build check runs it', () => {
    for (const k of PAGE_KINDS) { expect(k.htmlKb, k.kind).toBeGreaterThan(0); expect(k.jsKb, k.kind).toBeGreaterThan(0); }
    expect(readFileSync('.github/workflows/build-check.yml', 'utf8')).toContain('scripts/ci/page-weight.ts dist');
  });
});
