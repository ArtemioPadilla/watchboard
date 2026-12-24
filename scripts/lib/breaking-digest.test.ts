import { describe, it, expect } from 'vitest';
import { DigestEntrySchema } from '../../src/lib/schemas';
import { buildBreakingDigest, clipAtWord, pickEventIds, upsertBreakingDigest, SUMMARY_MAX, TITLE_MAX } from './breaking-digest';

const NOW = new Date('2026-12-14T11:34:02.347Z');
const SUMMARY = 'Agence France-Presse reports Nigeria has become the deadliest conflict-hit country in the world after Ukraine, according to a conflict-data report published 14 December 2026.';

describe('clipAtWord', () => {
  it('leaves short text alone and never cuts inside a word', () => {
    expect(clipAtWord('Short.', 80)).toBe('Short.');
    const t = clipAtWord(SUMMARY, 80);
    expect(t.length).toBeLessThanOrEqual(80);
    expect(t).toBe('Agence France-Presse reports Nigeria has become the deadliest conflict-hit…');
    // The old writer's substring(0, 80) ended in "count".
    expect(SUMMARY.slice(0, 80)).toMatch(/count$/);
  });

  it('prefers a whole sentence when one fills at least half the budget', () => {
    expect(clipAtWord('One whole sentence that is long. And then another that does not fit at all.', 50)).toBe('One whole sentence that is long.');
  });

  it('cuts an unbroken string hard rather than returning nothing', () => {
    expect(clipAtWord('x'.repeat(100), 10)).toBe('x'.repeat(9) + '…');
  });
});

describe('buildBreakingDigest', () => {
  it('writes the same shape as before, with word-boundary title and the event ids', () => {
    const d = buildBreakingDigest({ summary: SUMMARY, pipeline: 'hourly-scan', now: NOW, eventIds: ['ev-1', 'ev-1', ''] });
    expect(d).toEqual({
      date: '2026-12-14',
      title: 'Breaking: ' + clipAtWord(SUMMARY, TITLE_MAX),
      summary: SUMMARY,
      sectionsUpdated: ['events', 'meta'],
      source: 'breaking',
      eventIds: ['ev-1'],
      provenance: { method: 'llm', model: 'claude', generatedAt: '2026-12-14T11:34:02.347Z', pipeline: 'hourly-scan' },
    });
    expect(d.title).not.toMatch(/\w$/);
  });

  it('leaves eventIds out when there are none, and bounds the summary', () => {
    const d = buildBreakingDigest({ summary: 'word '.repeat(200), pipeline: 'local-hourly', now: NOW });
    expect(d).not.toHaveProperty('eventIds');
    expect(d.summary.length).toBeLessThanOrEqual(SUMMARY_MAX);
    expect(d.summary).toMatch(/word…$/);
  });

  it('passes the digest schema with its event ids kept', () => {
    const parsed = DigestEntrySchema.parse(buildBreakingDigest({ summary: SUMMARY, pipeline: 'hourly-scan', now: NOW, eventIds: ['ev-1'] }));
    expect(parsed.eventIds).toEqual(['ev-1']);
    expect(() => DigestEntrySchema.parse({ date: '2026-12-14', title: 't', summary: 's', eventIds: [1] })).toThrow();
  });
});

describe('upsertBreakingDigest', () => {
  it('replaces the same day breaking digest and leaves the others', () => {
    const daily = { date: '2026-12-14', title: 'd', summary: 'd', source: 'daily' };
    const older = { date: '2026-12-13', title: 'b', summary: 'b', source: 'breaking' };
    const today = { date: '2026-12-14', title: 'old', summary: 'old', source: 'breaking' };
    const entry = { date: '2026-12-14', title: 'new', summary: 'new', source: 'breaking' };
    expect(upsertBreakingDigest([daily, today, older], entry)).toEqual([daily, entry, older]);
    expect(upsertBreakingDigest([daily, older], entry)).toEqual([entry, daily, older]);
  });

  it('keeps the events of the updates it replaces (Port Sudan, 24 Dec 2026)', () => {
    const one = { date: '2026-12-24', source: 'breaking', eventIds: ['a'] };
    const two: { date: string; source: string; eventIds?: string[]; dayEventIds?: string[] }[] = upsertBreakingDigest([one], { date: '2026-12-24', source: 'breaking', eventIds: ['b'] });
    expect(two).toEqual([{ date: '2026-12-24', source: 'breaking', eventIds: ['b'], dayEventIds: ['b', 'a'] }]);
    expect(upsertBreakingDigest(two, { date: '2026-12-24', source: 'breaking', eventIds: ['c'] })[0].dayEventIds).toEqual(['c', 'b', 'a']);
  });
});

describe('pickEventIds', () => {
  const existing = new Set(['old-event', 'new-a', 'new-b']);
  const added = [
    { id: 'new-a', urls: ['https://example.com/other'] },
    { id: 'new-b', urls: ['https://www.reuters.com/world/story-1/?utm=x'] },
  ];

  it("keeps the agent's ids that exist, new events first", () => {
    expect(pickEventIds({ claimed: ['old-event', 'invented', 'new-b'], existing, added })).toEqual(['new-b', 'old-event']);
  });

  it('without usable agent ids, takes the new events, the one citing the triage URL first', () => {
    expect(pickEventIds({ claimed: undefined, existing, added, sourceUrls: ['http://reuters.com/world/story-1'] })).toEqual(['new-b', 'new-a']);
    expect(pickEventIds({ claimed: ['invented'], existing, added: [] })).toEqual([]);
  });
});
