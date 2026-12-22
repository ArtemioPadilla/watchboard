import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { markAll, planMarks, clearableMark, applyChangesToCopy } from '../scripts/mark-unverified-events';
import { UnverifiedBadge } from '../src/components/islands/TopicChapters';

const deadlyTier4 = { id: 'a', year: 'Dec 1, 2026', title: 'Gunmen kill 20 in Plateau State', type: 'security', detail: 'd', sources: [{ name: 'Vanguard', tier: 4, url: 'https://news.google.com/rss/articles/X' }] };
const deadlyReuters = { id: 'b', year: 'Dec 1, 2026', title: 'Strike kills 4', type: 'military', detail: 'd', sources: [{ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/x' }] };
const quiet = { id: 'c', year: 'Dec 1, 2026', title: 'Budget passes', type: 'political', detail: 'd', sources: [{ name: 'Blog', tier: 4 }, { name: 'Reuters', tier: 2, url: 'https://www.reuters.com/y' }] };
const quietTier4 = { id: 'd', year: 'Dec 1, 2026', title: 'Budget passes', type: 'political', detail: 'd', eventConfidence: 'verified', sources: [{ name: 'El País', tier: 2, url: 'https://news.google.com/rss/articles/CBMiX' }, { name: 'Wikipedia', tier: 4, url: 'https://en.wikipedia.org/wiki/X' }] };

describe('planMarks', () => {
  it('adds status to the single-source tier 4 deadly event only, as one added line', () => {
    const text = JSON.stringify([deadlyTier4, deadlyReuters, quiet], null, 2) + '\n';
    const plan = planMarks(text, 'events', { tracker: 't', file: 'events/2026-12-01.json', clear: false })!;
    expect(plan.spliced).toBe(true);
    expect(plan.changes.map((c) => [c.id, c.action])).toEqual([['a', 'marked']]);
    const out = JSON.parse(plan.text);
    expect(out.map((e: { status?: string }) => e.status)).toEqual(['unverified', undefined, undefined]);
    const added = plan.text.split('\n').filter((l) => !text.split('\n').includes(l));
    expect(added).toEqual(['    ],', '    "status": "unverified"']);
  });

  it('is idempotent, and only clears with --clear once the event meets the bar', () => {
    const text = JSON.stringify([{ ...deadlyReuters, status: 'unverified' }, { ...deadlyTier4, status: 'unverified' }], null, 2);
    expect(planMarks(text, 'events', { tracker: 't', file: 'f', clear: false })).toBeNull();
    const plan = planMarks(text, 'events', { tracker: 't', file: 'f', clear: true })!;
    expect(plan.changes.map((c) => [c.id, c.action])).toEqual([['b', 'cleared']]);
    expect(JSON.parse(plan.text).map((e: { status?: string }) => e.status)).toEqual([undefined, 'unverified']);
  });
});

describe('planMarks: every source tier 4 (2026-12-19 audit item 4)', () => {
  it('marks a quiet event whose sources are all tier 4 by the table and downgrades a "verified" confidence', () => {
    const text = JSON.stringify([quiet, quietTier4], null, 2) + '\n';
    const plan = planMarks(text, 'events', { tracker: 't', file: 'events/2026-12-01.json', clear: false })!;
    expect(plan.spliced).toBe(true);
    expect(plan.changes.map((c) => [c.id, c.action])).toEqual([['d', 'confidence'], ['d', 'marked']]);
    const out = JSON.parse(plan.text);
    expect(out[0].status).toBeUndefined();
    expect(out[1]).toMatchObject({ status: 'unverified', eventConfidence: 'unverified' });
  });

  it('never clears an all-tier-4 event, and leaves timeline eras to the high-impact rule', () => {
    const marked = JSON.stringify([{ ...quietTier4, eventConfidence: 'official_claim', status: 'unverified' }], null, 2);
    expect(planMarks(marked, 'events', { tracker: 't', file: 'f', clear: true })).toBeNull();
    const tl = JSON.stringify([{ era: 'e', events: [quietTier4] }], null, 2);
    expect(planMarks(tl, 'timeline', { tracker: 't', file: 'timeline.json', clear: false })).toBeNull();
  });
});

describe('clearableMark: --clear never overrules an agent (2026-12-19 audit, round 2)', () => {
  const reutersBsky = { name: 'Reuters', tier: 2, url: 'https://bsky.app/profile/reuters.com/post/3abc' };
  const reutersWeb = { name: 'Reuters', tier: 2, url: 'https://www.reuters.com/z' };
  const marked = (over: Record<string, unknown>) => ({ ...deadlyReuters, status: 'unverified', ...over });

  it('clears a mark with no reason, or one the agent gave only for the tier of a Bluesky / social source', () => {
    expect(clearableMark(marked({}))).toBe(true);
    // Iran 2026-12-18: the reason was the table's old tier for Reuters' own Bluesky
    // account; #656 rates it tier 2 and fix-bluesky-outlet-tiers raised the source.
    expect(clearableMark(marked({ sources: [reutersBsky], eventConfidence: 'unverified',
      confidenceReason: 'Only a Reuters social-media post (tier 4); no tier 1-2 article URL could be read.' }))).toBe(true);
  });

  it('keeps a mark the agent explained by the claim or by what it could not read', () => {
    for (const confidenceReason of [
      'Casualty claim comes from Houthi media and is unconfirmed per Reuters; only a tier 4 social post is cited.',
      'Single tier-2 source whose page could not be fetched; headline and date come from the triage feed only.',
      'Single outlet relaying a NISA statement; no independent confirmation.',
      'Only a social-media post (tier 4); the claim is an unverified Iranian official assertion.',
    ]) expect(clearableMark(marked({ sources: [reutersWeb], eventConfidence: 'unverified', confidenceReason })), confidenceReason).toBe(false);
  });

  it('holds a quiet event to the breaking bar (the hourly scan marks every event by it)', () => {
    const tier3 = { id: 'q', title: 'Budget passes', status: 'unverified', sources: [{ name: 'CSIS', tier: 3, url: 'https://www.csis.org/a' }] };
    expect(clearableMark(tier3)).toBe(false);
    expect(planMarks(JSON.stringify([tier3]), 'events', { tracker: 't', file: 'f', clear: true })).toBeNull();
  });

  it('applies the same edit, by id, to a translated copy', () => {
    const en = JSON.stringify([{ ...deadlyReuters, status: 'unverified' }, deadlyTier4], null, 2);
    const es = JSON.stringify([{ ...deadlyReuters, title: 'Ataque mata a 4', status: 'unverified' }, { ...deadlyTier4, title: 'Hombres armados matan a 20' }], null, 2);
    const plan = planMarks(en, 'events', { tracker: 't', file: 'f', clear: true })!;
    expect(plan.changes.map((c) => [c.id, c.action])).toEqual([['b', 'cleared'], ['a', 'marked']]);
    const out = JSON.parse(applyChangesToCopy(es, 'events', plan.changes)!);
    expect(out.map((e: { status?: string; title: string }) => [e.title, e.status])).toEqual([['Ataque mata a 4', undefined], ['Hombres armados matan a 20', 'unverified']]);
    expect(applyChangesToCopy(JSON.stringify([deadlyTier4]), 'events', plan.changes)).toBeNull();
  });
});

describe('markAll', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mark-unverified-'));
    mkdirSync(join(dir, 'demo', 'data', 'events'), { recursive: true });
    writeFileSync(join(dir, 'demo', 'data', 'events', '2026-12-01.json'), JSON.stringify([deadlyTier4, quiet], null, 2));
    writeFileSync(join(dir, 'demo', 'data', 'timeline.json'), JSON.stringify([{ era: 'e', events: [{ ...deadlyTier4, id: 'tl' }] }], null, 2));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('marks partitions and timeline eras; dry run writes nothing', () => {
    expect(markAll({ trackersDir: dir, write: false, clear: false }).changes).toHaveLength(2);
    expect(readFileSync(join(dir, 'demo', 'data', 'timeline.json'), 'utf8')).not.toContain('status');
    markAll({ trackersDir: dir, write: true, clear: false });
    expect(JSON.parse(readFileSync(join(dir, 'demo', 'data', 'timeline.json'), 'utf8'))[0].events[0].status).toBe('unverified');
    expect(markAll({ trackersDir: dir, write: true, clear: false }).changes).toHaveLength(0);
  });

  it('keeps a current translation current and leaves a stale one alone', async () => {
    const { translationHashOfText, serializeHashes } = await import('../scripts/lib/translation-run');
    const rel = 'events/2026-12-01.json';
    const en = readFileSync(join(dir, 'demo', 'data', rel), 'utf8');
    for (const l of ['es', 'fr']) mkdirSync(join(dir, 'demo', `data-${l}`, 'events'), { recursive: true });
    writeFileSync(join(dir, 'demo', 'data-es', rel), JSON.stringify([{ ...deadlyTier4, title: 'Matan a 20' }, quiet], null, 2));
    writeFileSync(join(dir, 'demo', 'data-fr', rel), JSON.stringify([{ ...deadlyTier4, title: 'Vingt tués' }, quiet], null, 2));
    writeFileSync(join(dir, 'demo', 'translation-hashes.json'), serializeHashes({ version: 3, locales: {
      es: { lastTranslated: '2026-12-01T00:00:00Z', hashes: { [rel]: translationHashOfText(rel, en)! } },
      fr: { lastTranslated: '2026-12-01T00:00:00Z', hashes: { [rel]: 'stale' } },
    } }));
    const res = markAll({ trackersDir: dir, write: true, clear: false });
    expect(res.translations).toBe(1);
    const newEn = readFileSync(join(dir, 'demo', 'data', rel), 'utf8');
    const hashes = JSON.parse(readFileSync(join(dir, 'demo', 'translation-hashes.json'), 'utf8'));
    expect(hashes.locales.es.hashes[rel]).toBe(translationHashOfText(rel, newEn));
    expect(hashes.locales.fr.hashes[rel]).toBe('stale');
    expect(JSON.parse(readFileSync(join(dir, 'demo', 'data-es', rel), 'utf8'))[0]).toMatchObject({ title: 'Matan a 20', status: 'unverified' });
    expect(JSON.parse(readFileSync(join(dir, 'demo', 'data-fr', rel), 'utf8'))[0].status).toBeUndefined();
  });
});

describe('UnverifiedBadge', () => {
  it('renders a labelled badge in each locale', () => {
    expect(renderToStaticMarkup(createElement(UnverifiedBadge, { locale: 'en' }))).toContain('>Unverified<');
    const es = renderToStaticMarkup(createElement(UnverifiedBadge, { locale: 'es' }));
    expect(es).toContain('No verificado');
    expect(es).toContain('data-status="unverified"');
  });
});

describe('--clear --base: a source added in the run answers the mark', () => {
  it('lifts the mark with its old note in the English file and its translation, and does not mark it again', () => {
    const dir = mkdtempSync(join(tmpdir(), 'corr-'));
    try {
      const git = (...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a]);
      const file = join(dir, 'x/data/events/2026-12-20.json');
      const other = join(dir, 'x/data/events/2026-12-19.json');
      mkdirSync(join(dir, 'x/data/events'), { recursive: true });
      const old = { id: 'e', year: 'Dec 20, 2026', title: 'Baby dies of cold', type: 'humanitarian', detail: 'd', status: 'unverified', eventConfidence: 'unverified', confidenceReason: 'The page could not be opened.', sources: [{ name: 'ABC Color', tier: 3, url: 'https://www.abc.com.py/a' }] };
      writeFileSync(file, JSON.stringify([old], null, 2) + '\n');
      writeFileSync(other, JSON.stringify([{ ...old, id: 'f' }], null, 2) + '\n');
      git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'base');
      const now = { ...old, sources: [...old.sources, { name: 'Al Jazeera', tier: 2, url: 'https://www.aljazeera.com/b' }] };
      const text = JSON.stringify([now], null, 2) + '\n';
      writeFileSync(file, text);
      expect(markAll({ trackersDir: dir, write: false, clear: true }).changes).toEqual([]); // without a base, as before
      const res = markAll({ trackersDir: dir, write: true, clear: true, base: 'HEAD' });
      expect(res.changes.map((c) => [c.id, c.action])).toEqual([['e', 'corroborated']]);
      const out = JSON.parse(readFileSync(file, 'utf8'))[0];
      const { status: _s, eventConfidence: _c, confidenceReason: _r, ...clean } = now;
      expect(out).toEqual(clean);
      expect(JSON.parse(applyChangesToCopy(text, 'events', res.changes)!)[0]).toEqual(clean);
      expect(markAll({ trackersDir: dir, write: false, clear: true, base: 'HEAD' }).changes).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
