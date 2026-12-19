import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { measure, report, WARN_BYTES } from './site-size';

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'site-size-'));
  mkdirSync(join(root, 'og', 'iran'), { recursive: true });
  mkdirSync(join(root, 'api', 'v1'), { recursive: true });
  writeFileSync(join(root, 'og', 'iran', 'a.png'), Buffer.alloc(5000));
  writeFileSync(join(root, 'og', 'b.png'), Buffer.alloc(1000));
  writeFileSync(join(root, 'api', 'v1', 't.json'), Buffer.alloc(200));
  writeFileSync(join(root, 'index.html'), Buffer.alloc(10));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('site-size', () => {
  it('sums files per directory one and two levels deep', () => {
    const { total, dirs } = measure(root);
    expect(total).toEqual({ path: '.', bytes: 6210, files: 4 });
    const by = Object.fromEntries(dirs.map((d) => [d.path, d.bytes]));
    expect(by).toEqual({ 'og/': 6000, 'og/iran/': 5000, 'api/': 200, 'api/v1/': 200 });
  });

  it('orders the table by size and warns only from 0.85 GB of artifact', () => {
    const { total, dirs } = measure(root);
    const quiet = report(total, dirs, WARN_BYTES - 1);
    expect(quiet.warning).toBeNull();
    expect(quiet.markdown.indexOf('`og/`')).toBeLessThan(quiet.markdown.indexOf('`api/`'));
    const loud = report(total, dirs, WARN_BYTES);
    expect(loud.warning).toMatch(/^::warning title=Pages artifact near the 1 GB limit::estimated artifact 0\.85 GB/);
    expect(report(total, dirs, null).warning).toBeNull();
  });
});
