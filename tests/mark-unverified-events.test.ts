import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { markAll, planMarks } from '../scripts/mark-unverified-events';
import { UnverifiedBadge } from '../src/components/islands/TimelineSection';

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
});

describe('UnverifiedBadge', () => {
  it('renders a labelled badge in each locale', () => {
    expect(renderToStaticMarkup(createElement(UnverifiedBadge, { locale: 'en' }))).toContain('>Unverified<');
    const es = renderToStaticMarkup(createElement(UnverifiedBadge, { locale: 'es' }));
    expect(es).toContain('No verificado');
    expect(es).toContain('data-status="unverified"');
  });
});
