import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { outletCounter } from './telegram-coverage-node';

const root = mkdtempSync(join(tmpdir(), 'tg-cov-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'public/_hourly'), { recursive: true });
mkdirSync(join(root, 'ontology/coverage'), { recursive: true });

const headline = (title: string, url: string, ts: string) => ({ timestamp: ts, candidate: { title, url, timestamp: ts, sourceTier: 2, matchedTracker: 'yemen-conflict' } });
writeFileSync(join(root, 'public/_hourly/triage-log.json'), JSON.stringify({ entries: [
  headline('Strike on Ahfad Bilal camp near Sanaa kills 17', 'https://www.reuters.com/a', '2026-12-22T12:00:00.000Z'),
  headline('Ahfad Bilal camp strike near Sanaa kills 17, Houthis say', 'https://www.bbc.com/b', '2026-12-22T12:30:00.000Z'),
  // Enough other news for "Ahfad Bilal" to be a rare name (MATCH_RULES.distinctiveMaxShare).
  ...Array.from({ length: 600 }, (_, i) => headline(`Council ${i} approves budget for district ${i}`, `https://www.ft.com/${i}`, '2026-12-22T11:00:00.000Z')),
] }));
const item = (outlet: string) => ({ outlet, name: outlet, url: null, headline: null, firstSeen: null, publishedAt: null, tier: 2, lang: null, country: null, match: 'cited' });
writeFileSync(join(root, 'ontology/coverage/2026-12.json'), JSON.stringify({ version: 1, month: '2026-12', updatedAt: null, stories: {
  'spain/stored': { tracker: 'spain', eventId: 'stored', date: '2026-12-22', updatedAt: null, items: ['a', 'b', 'c', 'd'].map(item) },
} }));

describe('outletCounter', () => {
  const count = outletCounter(root, () => new Date('2026-12-22T14:00:00Z'));
  const ev = (id: string, title: string) => ({ id, title, partitionDate: '2026-12-22', sources: [{ name: 'AP', url: `https://apnews.com/${id}`, tier: 2 }] });

  it('counts the headlines the light scan has just seen, and the stored coverage when it knows more', () => {
    const r = count([
      { tracker: 'yemen-conflict', event: ev('camp', 'Strike on Ahfad Bilal camp near Sanaa kills at least 17') },
      { tracker: 'spain', event: ev('stored', 'Government grants a partial pardon') },
    ]);
    expect(r.get('yemen-conflict/camp')).toBe(3);
    expect(r.get('spain/stored')).toBe(4);
  });

  it('works without a triage log: the cited sources only', () => {
    const empty = outletCounter(join(root, 'nowhere'), () => new Date('2026-12-22T14:00:00Z'));
    expect(empty([{ tracker: 'x', event: ev('y', 'Something else happened') }]).get('x/y')).toBe(1);
  });
});
