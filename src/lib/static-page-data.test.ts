import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  loadVideoArchive,
  loadVoteTally,
  readRepoJson,
  VIDEO_DAILY_LOG_PATH,
  VIDEO_TRACKER_HISTORY_PATH,
  VOTE_TALLY_PATH,
} from './static-page-data';

const REPO_ROOT = resolve(__dirname, '../..');

function write(root: string, rel: string, data: unknown | string) {
  const abs = join(root, rel);
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, typeof data === 'string' ? data : JSON.stringify(data));
}

describe('static page data — the committed files (V-02)', () => {
  // The bug this guards: /videos/ shipped "No archive entries yet" while
  // daily-log.json held 165 entries, because the page resolved the file
  // relative to its compiled chunk and swallowed the read error.
  it('/videos/ loader returns every daily-log.json entry when the file has entries', () => {
    const logPath = join(REPO_ROOT, VIDEO_DAILY_LOG_PATH);
    expect(existsSync(logPath)).toBe(true);
    const log = JSON.parse(readFileSync(logPath, 'utf8')) as Array<{ date: string }>;
    expect(log.length).toBeGreaterThan(0);

    const entries = loadVideoArchive(REPO_ROOT);
    expect(entries.length).toBeGreaterThanOrEqual(log.length);
    const dates = new Set(entries.map((e) => e.date));
    for (const e of log) expect(dates.has(e.date)).toBe(true);
  });

  it('/videos/ loader defaults to the project root (process.cwd() during astro build)', () => {
    expect(process.cwd()).toBe(REPO_ROOT);
    expect(loadVideoArchive()).toEqual(loadVideoArchive(REPO_ROOT));
  });

  it('/vote/ loader reads the committed tally.json', () => {
    const raw = JSON.parse(readFileSync(join(REPO_ROOT, VOTE_TALLY_PATH), 'utf8'));
    const tally = loadVoteTally(REPO_ROOT);
    expect(tally.lastUpdated).toBe(raw.lastUpdated);
    expect(tally.candidates).toEqual(raw.candidates);
  });
});

describe('static page data — fixtures', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'wb-page-data-')); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it('a tally with 3 votes reaches the page data (T-c)', () => {
    write(root, VOTE_TALLY_PATH, {
      lastUpdated: '2026-12-01T00:00:00.000Z',
      totalVotes: 3,
      threshold: 10,
      candidates: [{ slug: 'ecuador', votes: 3, voters: ['a', 'b', 'c'] }],
    });
    const tally = loadVoteTally(root);
    expect(tally.totalVotes).toBe(3);
    expect(new Map(tally.candidates.map((c) => [c.slug, c.votes])).get('ecuador')).toBe(3);
  });

  it('merges daily-log entries with slug-only history dates, newest first', () => {
    write(root, VIDEO_DAILY_LOG_PATH, [
      { date: '2026-12-02', mode: 'breaking', items: [{ slug: 'ukraine-war', name: 'Ukraine War' }] },
      { date: '2026-12-03', mode: 'breaking', items: [] },
    ]);
    write(root, VIDEO_TRACKER_HISTORY_PATH, {
      version: 1,
      entries: { 'ukraine-war': ['2026-12-02', '2026-11-20'], 'iran-conflict': ['2026-11-20'] },
    });
    const entries = loadVideoArchive(root);
    expect(entries.map((e) => e.date)).toEqual(['2026-12-03', '2026-12-02', '2026-11-20']);
    const legacy = entries[2];
    expect(legacy.items.map((i) => i.slug).sort()).toEqual(['iran-conflict', 'ukraine-war']);
    expect(legacy.note).toMatch(/legacy/);
  });

  it('missing files are an empty state, not an error', () => {
    expect(loadVideoArchive(root)).toEqual([]);
    expect(loadVoteTally(root)).toEqual({ lastUpdated: '', totalVotes: 0, candidates: [] });
    expect(readRepoJson('nope.json', root)).toBeUndefined();
  });

  it('a file that exists but does not parse fails loudly instead of rendering empty', () => {
    write(root, VIDEO_DAILY_LOG_PATH, '[{"date": "2026-12-01", ');
    expect(() => loadVideoArchive(root)).toThrow(/daily-log\.json exists but is not valid JSON/);
    write(root, VOTE_TALLY_PATH, '{');
    expect(() => loadVoteTally(root)).toThrow(/tally\.json exists but is not valid JSON/);
  });

  it('a daily-log that is not an array fails loudly', () => {
    write(root, VIDEO_DAILY_LOG_PATH, { entries: [] });
    expect(() => loadVideoArchive(root)).toThrow(/must be a JSON array/);
  });
});

describe('pages do not resolve data files relative to their module', () => {
  // In the static build page frontmatter runs from a compiled chunk under
  // dist/, so a path built from import.meta.url points into dist/.
  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(astro|ts|tsx)$/.test(name) && !name.endsWith('.test.ts')) out.push(p);
    }
    return out;
  }

  it('no file under src/pages derives a filesystem path from import.meta.url', () => {
    const offenders = walk(join(REPO_ROOT, 'src/pages')).filter((f) => {
      const src = readFileSync(f, 'utf8');
      return /fileURLToPath\(\s*import\.meta\.url/.test(src) || /new URL\([^)]*import\.meta\.url/.test(src);
    });
    expect(offenders.map((f) => f.slice(REPO_ROOT.length + 1))).toEqual([]);
  });

  it('/videos/ and /vote/ read through the shared loaders', () => {
    expect(readFileSync(join(REPO_ROOT, 'src/components/static/VideosPage.astro'), 'utf8')).toMatch(/loadVideoArchive\(\)/);
    expect(readFileSync(join(REPO_ROOT, 'src/pages/vote.astro'), 'utf8')).toMatch(/loadVoteTally\(\)/);
  });
});
