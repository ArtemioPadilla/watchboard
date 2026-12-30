/**
 * CLAUDE.md is read whole by every session, so it stays short; the detail is
 * in docs/guide/. It had grown to 224 KB, 90,000 tokens a session, by
 * 2026-12-30, 57 % of it in the last eleven days.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const text = readFileSync('CLAUDE.md', 'utf8');
const named = [...new Set([...text.matchAll(/docs\/guide\/([a-z-]+\.md)/g)].map((m) => m[1]))].sort();

describe('CLAUDE.md', () => {
  it('fits in 200 lines and 16 KB: write the detail in docs/guide/', () => {
    expect(text.split('\n').length).toBeLessThanOrEqual(200);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(16_000);
  });

  it('says when to read each guide, and names none that is not there', () => {
    expect(named).toEqual(readdirSync('docs/guide').sort());
  });

  it('names only documents that exist', () => {
    const paths = [...text.matchAll(/`((?:docs|tests|src|scripts)\/[\w./-]+\.(?:md|ts|astro))`/g)].map((m) => m[1]);
    expect(paths.filter((p) => !existsSync(p))).toEqual([]);
  });
});
