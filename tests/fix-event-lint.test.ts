import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fixAll,
  fixedYear,
  isQuietDigest,
  planDigests,
  planEventFile,
  repeatedQuietDigests,
  strayEventFiles,
} from '../scripts/fix-event-lint';
import { strayEventFileIssues } from '../scripts/validate-tracker-data';

const ctx = { tracker: 't', file: 'events/2026-12-06.json', partition: '2026-12-06' };

describe('fixedYear', () => {
  it('turns a bare year or month-year that agrees with the partition into the partition day', () => {
    expect(fixedYear('2026', '2026-12-06')).toBe('Dec 6, 2026');
    expect(fixedYear('Dec 2026', '2026-12-06')).toBe('Dec 6, 2026');
    expect(fixedYear('December 2026', '2026-12-06')).toBe('Dec 6, 2026');
  });
  it('leaves precise or disagreeing years alone', () => {
    expect(fixedYear('Dec 5, 2026', '2026-12-06')).toBeNull();
    expect(fixedYear('2025', '2026-12-06')).toBeNull();
    expect(fixedYear('Nov 2026', '2026-12-06')).toBeNull();
    expect(fixedYear(2026, '2026-12-06')).toBeNull();
  });
});

describe('planEventFile', () => {
  const ev = {
    id: 'eisenkot-ready-to-form-government-dec-6',
    year: '2026',
    title: 'Eisenkot says he is ready to form a government',
    sources: [{ name: 'Times of Israel', tier: 2, url: 'https://www.timesofisrael.com/eisenkot-ready/' }],
    media: [
      { type: 'article', url: 'https://www.timesofisrael.com/eisenkot-ready/', thumbnail: 'https://www.timesofisrael.com/eisenkot-ready' },
      { type: 'image', url: 'https://example.org/p', thumbnail: 'https://example.org/img.jpg' },
    ],
  };

  it('sets the year from the partition and drops a thumbnail equal to the article URL, keeping the link', () => {
    const text = JSON.stringify([ev], null, 2) + '\n';
    const plan = planEventFile(text, ctx)!;
    expect(plan.spliced).toBe(true);
    expect(plan.fixes.map((f) => f.kind)).toEqual(['year', 'thumbnail']);
    const out = JSON.parse(plan.text)[0];
    expect(out.year).toBe('Dec 6, 2026');
    expect(out.media[0]).toEqual({ type: 'article', url: 'https://www.timesofisrael.com/eisenkot-ready/' });
    expect(out.media[1].thumbnail).toBe('https://example.org/img.jpg');
  });

  it('returns null for a clean file and can skip thumbnails', () => {
    const clean = JSON.stringify([{ ...ev, year: 'Dec 6, 2026', media: [] }]);
    expect(planEventFile(clean, ctx)).toBeNull();
    const plan = planEventFile(JSON.stringify([ev]), { ...ctx, fixThumbnails: false })!;
    expect(plan.fixes.map((f) => f.kind)).toEqual(['year']);
  });
});

const quiet = (date: string, summary: string, sections: string[] = ['meta']) => ({ date, title: `Update — ${date}`, summary, sectionsUpdated: sections });
const Q =
  'No new developments confirmed by two independent sources since the Nov. 27 Supreme Court ruling on Bill 21. Searches returned only earlier coverage of the PQ government\'s referendum stance.';

describe('repeated quiet digests', () => {
  it('recognises a quiet digest only when no events were added', () => {
    expect(isQuietDigest(quiet('2026-12-08', Q))).toBe(true);
    expect(isQuietDigest(quiet('2026-12-08', Q, ['events']))).toBe(false);
    expect(isQuietDigest(quiet('2026-12-08', 'Two events added.'))).toBe(false);
  });

  it('keeps the newest of the same "nothing new" note, and keeps notes that say something else', () => {
    const digests = [
      quiet('2026-12-08', Q),
      quiet('2026-12-07', 'Liberal Chantal Soucy took Saint-Hyacinthe from the Bloc.', ['events']),
      quiet('2026-12-06', Q),
      quiet('2026-12-04', Q.replace('earlier', 'older')),
      quiet('2026-12-03', 'No new verified events this run. Starnews Korea reports BTS opened the Bangkok stage at Rajamangala.'),
      quiet('2026-10-01', Q),
    ];
    // Dec 6 and Dec 4 repeat Dec 8; Oct 1 is more than 30 days older than any kept repeat.
    expect(repeatedQuietDigests(digests)).toEqual([2, 3]);
    const text = JSON.stringify(digests, null, 2) + '\n';
    const plan = planDigests(text, { tracker: 'quebec-independence', file: 'digests.json' })!;
    expect(plan.spliced).toBe(true);
    expect(JSON.parse(plan.text).map((d: { date: string }) => d.date)).toEqual(['2026-12-08', '2026-12-07', '2026-12-03', '2026-10-01']);
  });

  it('folds figures, so an advancing day counter is still a repeat', () => {
    const a = quiet('2026-12-06', 'No new verified developments were found beyond those already recorded. Only the days-since KPI was advanced to 140.', ['kpis']);
    const b = quiet('2026-12-04', 'No new verified developments were found beyond those already recorded. Only the days-since KPI was advanced to 138.', ['kpis']);
    expect(repeatedQuietDigests([a, b])).toEqual([1]);
  });
});

describe('stray files in data/events', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fix-event-lint-'));
    const ev = join(dir, 'demo', 'data', 'events');
    mkdirSync(ev, { recursive: true });
    writeFileSync(join(ev, '2026-12-14.json'), JSON.stringify([{ id: 'a', year: '2026', title: 'x' }], null, 2));
    writeFileSync(join(ev, '2026-12-14.json.new'), '[]');
    writeFileSync(join(ev, '.gitkeep'), '');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('the validator reports a non-.json file and allows .gitkeep', () => {
    const issues = strayEventFileIssues('demo', join(dir, 'demo', 'data'));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: 'stray', tracker: 'demo' });
    expect(issues[0].file).toContain('2026-12-14.json.new');
  });

  it('the fixer deletes it (and fixes the year); a dry run writes nothing', () => {
    const evDir = join(dir, 'demo', 'data', 'events');
    expect(strayEventFiles(evDir)).toEqual(['2026-12-14.json.new']);
    const dry = fixAll({ trackersDir: dir, write: false });
    expect(dry.fixes.map((f) => f.kind).sort()).toEqual(['stray', 'year']);
    expect(existsSync(join(evDir, '2026-12-14.json.new'))).toBe(true);
    fixAll({ trackersDir: dir, write: true });
    expect(readdirSync(evDir).sort()).toEqual(['.gitkeep', '2026-12-14.json']);
    expect(JSON.parse(readFileSync(join(evDir, '2026-12-14.json'), 'utf8'))[0].year).toBe('Dec 14, 2026');
    expect(strayEventFileIssues('demo', join(dir, 'demo', 'data'))).toEqual([]);
    expect(fixAll({ trackersDir: dir, write: true }).fixes).toEqual([]);
  });
});
