import { describe, expect, it } from 'vitest';
import { viewOf } from '../scripts/ci/triage-log-view';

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
});
