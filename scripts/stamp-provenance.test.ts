import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/stamp-provenance.ts');
const TSX = resolve('node_modules/.bin/tsx');
const OLD = { method: 'llm', model: 'claude', generatedAt: '2026-12-22T14:14:37Z', pipeline: 'update-data' };
let dir: string;
const file = () => join(dir, 'trackers/x/data/meta.json');
const write = (meta: object) => writeFileSync(file(), JSON.stringify(meta, null, 2));
const stamp = () => {
  execFileSync(TSX, [SCRIPT, '--trackers', 'x', '--pipeline', 'hourly-scan'], { cwd: dir });
  return JSON.parse(readFileSync(file(), 'utf8')).provenance as { generatedAt?: string; pipeline: string };
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stamp-'));
  mkdirSync(join(dir, 'trackers/x/data'), { recursive: true });
  write({ heroHeadline: 'Before', heroSubtitle: 'Dec 22: one thing.', provenance: OLD });
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, stdio: 'ignore' });
  git('init'); git('add', '.'); git('commit', '-m', 'x');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('the date of the AI label', () => {
  it('moves when the summary was rewritten and its record was not', () => {
    write({ heroHeadline: 'Before', heroSubtitle: 'Dec 24: another.', provenance: OLD });
    const p = stamp();
    expect(p.pipeline).toBe('hourly-scan');
    expect(Date.parse(p.generatedAt!)).toBeGreaterThan(Date.parse(OLD.generatedAt));
  });

  it('stays when the text did, and when the run wrote its own', () => {
    write({ heroHeadline: 'Before', heroSubtitle: 'Dec 22: one thing.', provenance: OLD, lastUpdated: 'x' });
    expect(stamp()).toEqual(OLD);
    const own = { ...OLD, generatedAt: '2026-12-24T01:00:00Z' };
    write({ heroHeadline: 'After', heroSubtitle: 'Dec 24.', provenance: own });
    expect(stamp()).toEqual(own);
  });
});
