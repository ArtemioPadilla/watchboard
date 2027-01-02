import { describe, expect, it } from 'vitest';
import { splitView, viewOf } from '../scripts/ci/triage-log-view';

describe('triage log view', () => {
  it('keeps the fields the audit page shows and drops the rest', () => {
    const view = viewOf({
      version: 1,
      lastPruned: '2026-12-27',
      weeks: ['2026-W52'],
      entries: [{
        timestamp: '2026-12-26T12:00:00Z',
        decision: 'queue',
        reason: 'score',
        confidence: 0.9,
        scanType: 'light',
        candidate: {
          title: 'A headline',
          url: 'https://example.com/a',
          source: 'Reuters',
          feedOrigin: 'rss',
          sourceTier: 1,
          matchedTracker: 'iran-conflict',
        },
      }],
    });
    expect(view.entries).toEqual([{
      timestamp: '2026-12-26T12:00:00Z',
      decision: 'queue',
      reason: 'score',
      confidence: 0.9,
      scanType: 'light',
      candidate: {
        title: 'A headline',
        url: 'https://example.com/a',
        source: 'Reuters',
        feedOrigin: 'rss',
        sourceTier: 1,
        matchedTracker: 'iran-conflict',
      },
    }]);
  });

  it('opens with the last two days and leaves the rest a file a day, newest first', () => {
    const at = (day: string) => ({ timestamp: `${day}T10:00:00Z`, decision: 'discard' });
    const { first, days } = splitView({ version: 1, weeks: ['2026-W50', '2026-W51'], entries: ['2026-12-27', '2026-12-30', '2026-12-28', '2026-12-29', '2026-12-28'].map(at) });
    expect(first.entries!.map((e) => e.timestamp!.slice(0, 10))).toEqual(['2026-12-30', '2026-12-29']);
    expect(first.weeks).toEqual(['2026-12-28', '2026-12-27', '2026-W51', '2026-W50']);
    expect([...days].map(([d, v]) => [d, v.entries!.length])).toEqual([['2026-12-28', 2], ['2026-12-27', 1]]);
  });
});
