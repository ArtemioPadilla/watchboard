import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkEntry, hasPrimaryCompanion, run, scanAll, strictFailures } from '../scripts/check-source-tiers';

/**
 * The tier scale is this project's core promise — Tier 1 official/primary,
 * Tier 2 major outlet. A Wikipedia citation carrying tier 1 misrepresents
 * exactly the thing readers are asked to trust, and Zod cannot catch it
 * because `tier` is a valid number either way.
 */
describe('hasPrimaryCompanion', () => {
  it('accepts a compound citation where something real is named', () => {
    // The tier reflects UNAMA; Wikipedia is a convenience link.
    expect(hasPrimaryCompanion('UNAMA Quarterly Report May 2026 / Pakistan ISPR / Wikipedia')).toBe(true);
  });

  it('rejects a citation that is only a tertiary source', () => {
    expect(hasPrimaryCompanion('Wikipedia — 2026 Flores earthquake')).toBe(false);
    expect(hasPrimaryCompanion('Wikipedia')).toBe(false);
  });
});

describe('checkEntry', () => {
  it('flags Wikipedia at tier 1', () => {
    const f = checkEntry({ id: 'x', tier: 1, source: 'Wikipedia' }, 'demo', 'casualties.json');
    expect(f).not.toBeNull();
    expect(f!.hasCompanion).toBe(false);
  });

  it('ignores Wikipedia at tier 3, which is where it belongs', () => {
    expect(checkEntry({ id: 'x', tier: 3, source: 'Wikipedia' }, 'demo', 'f.json')).toBeNull();
  });

  it('ignores a genuine primary source', () => {
    expect(checkEntry({ id: 'x', tier: 1, source: 'UN OCHA Situation Report #33' }, 'demo', 'f.json')).toBeNull();
  });

  it('flags social platforms too, not just Wikipedia', () => {
    expect(checkEntry({ id: 'x', tier: 2, source: 'a reddit thread' }, 'demo', 'f.json')).not.toBeNull();
    expect(checkEntry({ id: 'x', tier: 2, source: 'posted on x.com' }, 'demo', 'f.json')).not.toBeNull();
  });

  it('does not throw on entries with no source at all', () => {
    expect(checkEntry({ id: 'x', tier: 1 }, 'demo', 'f.json')).toBeNull();
  });
});

describe('the repo itself', () => {
  // The invariant the flat-file check has held since it shipped. Events and
  // timeline eras are not under it yet: the extended scan finds 1,000+
  // aggregator sources at tier 1-2 there, which is review item E4-04's data
  // fix, not something a test can wish away.
  it('has no flat-file tier 1-2 entry sourced ONLY to a tertiary source', () => {
    const bare = scanAll().filter((f) => f.scope === 'flat' && !f.hasCompanion);
    const detail = bare.map((f) => `${f.tracker}/${f.file}:${f.id} — ${f.source}`).join('\n');
    expect(bare, `entries claiming tier 1-2 on a tertiary source alone:\n${detail}`).toEqual([]);
  });
});

/**
 * Review item E4-03: the scan used to read only flat section files, so the
 * 1,000+ aggregator sources in `data/events/*.json` and in the eras of
 * `timeline.json` were invisible to it (8 findings reported).
 */
describe('scanAll over events and timeline eras', () => {
  let dir: string;
  const write = (rel: string, data: unknown) => {
    const p = join(dir, rel);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, JSON.stringify(data));
  };
  const gnTier2 = { name: 'Google News', tier: 2, url: 'https://news.google.com/rss/articles/CBMi1' };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tiers-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('reads daily partitions source by source', () => {
    write('demo/data/events/2026-12-01.json', [
      { id: 'a', sources: [gnTier2, { name: 'Reuters', tier: 2, url: 'https://www.reuters.com/x' }] },
    ]);
    const f = scanAll(dir);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ tracker: 'demo', file: 'events/2026-12-01.json', id: 'a', scope: 'events', kind: 'aggregator', severity: 'error' });
  });

  it('reads events nested in timeline.json eras', () => {
    write('demo/data/timeline.json', [{ era: 'Now', events: [{ id: 'b', sources: [{ name: 'Le Monde', tier: 1, url: 'https://www.lemonde.fr/x/article/2026/10/13/y' }] }] }]);
    expect(scanAll(dir)).toMatchObject([{ id: 'b', scope: 'timeline', kind: 'major-outlet', severity: 'error' }]);
  });

  it('--strict fails on a "Google News" tier 2 test event and passes once it is tier 4', () => {
    write('demo/data/events/2026-12-01.json', [{ id: 'a', sources: [gnTier2] }]);
    const log: string[] = [];
    expect(run(['--strict', '--dir', dir], undefined, (s) => log.push(s))).toBe(1);
    expect(log.join('\n')).toContain('demo/events/2026-12-01.json  a  tier=2  [error]');
    expect(run([], dir, () => {})).toBe(0); // report-only without --strict

    write('demo/data/events/2026-12-01.json', [{ id: 'a', sources: [{ ...gnTier2, tier: 4 }] }]);
    expect(run(['--strict', '--dir', dir], undefined, () => {})).toBe(0);
  });

  it('does not fail --strict on an allowlist gap (unlisted domain at tier 1)', () => {
    write('demo/data/events/2026-12-01.json', [{ id: 'a', sources: [{ name: 'Rubin', tier: 1, url: 'https://www.rubin.community/t/x' }] }]);
    const f = scanAll(dir);
    expect(f).toMatchObject([{ severity: 'warning', kind: 'unknown' }]);
    expect(strictFailures(f)).toEqual([]);
  });

  it('exits 2 when pointed at a directory that does not exist, instead of reporting a clean corpus', () => {
    expect(run(['--dir', join(dir, 'nope')], undefined, () => {})).toBe(2);
  });

  it('--print-table prints the prompt text of the fixed table', () => {
    const log: string[] = [];
    expect(run(['--print-table'], dir, (s) => log.push(s))).toBe(0);
    expect(log.join('\n')).toContain('news.google.com');
  });
});
