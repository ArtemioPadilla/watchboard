import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fixAll,
  fixedYear,
  isQuietDigest,
  planDigests,
  planEventFile,
  planHeadline,
  repeatedQuietDigests,
} from '../scripts/fix-event-lint';
import { strayDataFileIssues } from '../scripts/validate-tracker-data';
import { strayDataFiles } from '../scripts/lib/stray-data-files';
import { buildCaseLexicon } from '../scripts/lib/video-caption';

const ctx = { tracker: 't', file: 'events/2026-12-06.json', partition: '2026-12-06' };

describe('fixedYear', () => {
  it('turns a bare year or month-year that agrees with the partition into the partition day', () => {
    expect(fixedYear('2026', '2026-12-06')).toBe('Dec 6, 2026');
    expect(fixedYear('Dec 2026', '2026-12-06')).toBe('Dec 6, 2026');
    expect(fixedYear('December 2026', '2026-12-06')).toBe('Dec 6, 2026');
    expect(fixedYear('Mar 21', '2026-03-21')).toBe('Mar 21, 2026');
    expect(fixedYear('Jan 8–10', '2026-01-08')).toBe('Jan 8–10, 2026');
  });
  it('leaves precise or disagreeing years alone', () => {
    expect(fixedYear('Dec 5, 2026', '2026-12-06')).toBeNull();
    expect(fixedYear('2025', '2026-12-06')).toBeNull();
    expect(fixedYear('Nov 2026', '2026-12-06')).toBeNull();
    expect(fixedYear('Mar 15', '2026-03-16')).toBe('Mar 15, 2026');
    expect(fixedYear('Feb 28', '2026-03-01')).toBeNull();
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

describe("the house's form", () => {
  it('takes the outlet off a title that has it underneath, and the calque out of the text, keeping the layout', () => {
    const text = `[\n  { "id": "a", "year": "Dec 20, 2026", "title": "Strike kills three in Gaza City, Al Jazeera reports", "detail": "Zelenskyy said a judge had him formally linked to trial.", "sources": [{ "name": "Al Jazeera", "tier": 2, "url": "https://x.com/a" }] }\n]\n`;
    const plan = planEventFile(text, { tracker: 't', file: 'events/2026-12-20.json', partition: '2026-12-20' })!;
    expect(plan.spliced).toBe(true);
    expect(plan.text).toContain('"title": "Strike kills three in Gaza City", "detail": "Zelensky said a judge had him ordered to stand trial."');
    expect(planEventFile(plan.text, { tracker: 't', file: 'events/2026-12-20.json', partition: '2026-12-20' })).toBeNull();
  });
  it('the opening text too: no outlet at the end of the headline, a full stop at the end of the summary', () => {
    const plan = planHeadline(JSON.stringify({ heroHeadline: 'High PCE inflation reinforces hawkish Fed stance, Reuters reports', heroSubtitle: 'Prices rose in November' }), 'markets', () => { throw new Error('read the corpus'); })!;
    expect(JSON.parse(plan.text)).toEqual({ heroHeadline: 'High PCE inflation reinforces hawkish Fed stance', heroSubtitle: 'Prices rose in November.' });
    expect(planHeadline(JSON.stringify({ heroHeadline: 'Second tanker hit in the gulf this week, UKMTO reports' }), 'x', () => { throw new Error('read the corpus'); })).toBeNull();
  });
});

describe('hero headlines in capitals', () => {
  // The words the corpus writes in lowercase, and the names it does not.
  const lexicon = () => buildCaseLexicon(['The members agreed to raise the defence spending, and a shutdown would move the troops out of the region for a record year. On Monday Rutte met Rubio in Washington.']);
  const meta = (heroHeadline: string) => JSON.stringify({ operationName: 'X', heroHeadline, heroSubtitle: 'As it was.' }, null, 2);

  it('writes them in sentence case and leaves the rest of the file byte by byte', () => {
    const text = meta("NATO MEMBERS RAISE DEFENCE SPENDING FOR 12TH YEAR; RUTTE KEEPS 'EVERY TRUST' IN WASHINGTON");
    const plan = planHeadline(text, 'nato-us-tensions', lexicon)!;
    expect(JSON.parse(plan.text).heroHeadline).toMatch(/^NATO members raise defence spending for 12th year; Rutte /);
    expect(plan.text.split('\n').filter((l, i) => l !== text.split('\n')[i])).toHaveLength(1);
    expect(plan.fixes[0]).toMatchObject({ kind: 'headline', file: 'meta.json' });
    expect(planHeadline(plan.text, 'nato-us-tensions', lexicon)).toBeNull();
  });

  it('leaves a normal headline alone, acronyms and all, without reading the corpus', () => {
    const unread = () => { throw new Error('read the corpus for nothing'); };
    for (const h of ['NATO, US and UK sign AUKUS deal', 'Trump threatens to move US troops out of Europe', 'IAEA: IRNA, IRGC deny', 'COP31']) {
      expect(planHeadline(meta(h), 'x', unread), h).toBeNull();
    }
  });
});

describe('repeated quiet digests', () => {
  it('recognises a quiet digest only when no events were added', () => {
    expect(isQuietDigest(quiet('2026-12-08', Q))).toBe(true);
    expect(isQuietDigest(quiet('2026-12-08', Q, ['events']))).toBe(false);
    expect(isQuietDigest(quiet('2026-12-08', 'Two events added.'))).toBe(false);
  });

  it('takes sentences about the run out of the digests written since `since`, and no older one', () => {
    const digests = [
      { date: '2026-12-21', title: 'A', summary: 'Two died in Zawiya. The hero headline was updated.', sectionsUpdated: ['events'] },
      { date: '2026-12-20', title: 'B', summary: 'No new verified events this run.', sectionsUpdated: ['events'] },
      { date: '2026-12-01', title: 'C', summary: 'Talks resumed. No data sections were changed.', sectionsUpdated: ['events'] },
    ];
    const text = JSON.stringify(digests);
    const plan = planDigests(text, { tracker: 't', file: 'digests.json', since: '2026-12-19' })!;
    const out = JSON.parse(plan.text);
    expect(out.map((d: { summary: string }) => d.summary)).toEqual(['Two died in Zawiya.', 'No new verified events this run.', 'Talks resumed. No data sections were changed.']);
    expect(plan.spliced).toBe(true);
    expect(plan.fixes).toMatchObject([{ kind: 'internal-text', id: '2026-12-21' }]);
    expect(planDigests(text, { tracker: 't', file: 'digests.json' })).toBeNull();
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
    const issues = strayDataFileIssues('demo', join(dir, 'demo'));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: 'stray', tracker: 'demo' });
    expect(issues[0].file).toContain('2026-12-14.json.new');
  });

  it('the fixer deletes it (and fixes the year); a dry run writes nothing', () => {
    const evDir = join(dir, 'demo', 'data', 'events');
    expect(strayDataFiles(join(dir, 'demo'))).toEqual(['data/events/2026-12-14.json.new']);
    const dry = fixAll({ trackersDir: dir, write: false });
    expect(dry.fixes.map((f) => f.kind).sort()).toEqual(['stray', 'year']);
    expect(existsSync(join(evDir, '2026-12-14.json.new'))).toBe(true);
    fixAll({ trackersDir: dir, write: true });
    expect(readdirSync(evDir).sort()).toEqual(['.gitkeep', '2026-12-14.json']);
    expect(JSON.parse(readFileSync(join(evDir, '2026-12-14.json'), 'utf8'))[0].year).toBe('Dec 14, 2026');
    expect(strayDataFileIssues('demo', join(dir, 'demo'))).toEqual([]);
    expect(fixAll({ trackersDir: dir, write: true }).fixes).toEqual([]);
  });

  // Security audit round 3 (N12): three _update_*.py an agent wrote next to
  // myanmar-civil-war's data stayed committed for three months, because the
  // rule looked at data/events/ only.
  it('covers every data directory of the tracker: data/, its sub-directories and the locale copies', () => {
    const t = join(dir, 'demo');
    mkdirSync(join(t, 'data-es', 'events'), { recursive: true });
    mkdirSync(join(t, 'notes'), { recursive: true });
    writeFileSync(join(t, 'data', '_update_map.py'), 'import json\n');
    writeFileSync(join(t, 'data', 'kpis.json'), '[]');
    writeFileSync(join(t, 'data-es', 'run.sh'), '#!/bin/sh\n');
    writeFileSync(join(t, 'data-es', 'events', 'x.html'), '<p>');
    writeFileSync(join(t, 'data-es', 'events', '2026-12-14.json'), '[]');
    writeFileSync(join(t, 'tracker.json'), '{}');
    writeFileSync(join(t, 'notes', 'readme.md'), 'outside the data directories'); // not this rule's business
    symlinkSync(join(t, 'tracker.json'), join(t, 'data', 'link.json'));
    const want = ['data-es/events/x.html', 'data-es/run.sh', 'data/_update_map.py', 'data/events/2026-12-14.json.new', 'data/link.json'];
    expect(strayDataFiles(t)).toEqual(want);
    expect(strayDataFileIssues('demo', t).map((i) => i.file.replace(/\\/g, '/').split('/demo/')[1])).toEqual(want);

    const dry = fixAll({ trackersDir: dir, write: false });
    expect(dry.fixes.filter((f) => f.kind === 'stray').map((f) => f.file)).toEqual(want);
    expect(strayDataFiles(t)).toEqual(want);

    fixAll({ trackersDir: dir, write: true });
    expect(strayDataFiles(t)).toEqual([]);
    // The link went, not the file it pointed at; data and the rest are untouched.
    expect(existsSync(join(t, 'tracker.json'))).toBe(true);
    expect(existsSync(join(t, 'data', 'kpis.json'))).toBe(true);
    expect(existsSync(join(t, 'data-es', 'events', '2026-12-14.json'))).toBe(true);
    expect(existsSync(join(t, 'notes', 'readme.md'))).toBe(true);
    expect(existsSync(join(t, 'data', 'events', '.gitkeep'))).toBe(true);
  });

  it('the corpus has none (the three Python leftovers are gone)', () => {
    const root = join(__dirname, '..', 'trackers');
    const found = readdirSync(root).flatMap((slug) => strayDataFiles(join(root, slug)).map((f) => `${slug}/${f}`));
    expect(found).toEqual([]);
  });
});
