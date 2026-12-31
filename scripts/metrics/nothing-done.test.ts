import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { entryFromRun, nothingDone } from './metrics-index';

const run = (research: object | undefined, status = 'success') => ({ timestamp: '2026-12-26T14:34:05Z', status, pipeline: 'nightly', trackersResolved: ['a', 'b'], ...(research ? { research } : {}) });

describe('a run that did nothing', () => {
  it('is a failure, whatever its files say', () => {
    const dead = run({ trackers: 43, medianSearches: 0, eventsAdded: 0, kpisUpdated: 0 });
    expect(nothingDone(dead)).toBe(true);
    expect(entryFromRun('x.json', dead)!.status).toBe('failure');
  });
  it('a quiet night that searched is not, nor a run with no research to read', () => {
    expect(nothingDone(run({ trackers: 18, medianSearches: 14, eventsAdded: 0, kpisUpdated: 0 }))).toBe(false);
    expect(nothingDone(run({ trackers: 0, medianSearches: 0, eventsAdded: 0, kpisUpdated: 0 }))).toBe(false);
    expect(entryFromRun('x.json', run(undefined))!.status).toBe('success');
  });
  it('the nightly writes the same rule in its own record', () => {
    expect(readFileSync('.github/workflows/update-data.yml', 'utf8')).toContain("did.trackers > 0 && did.medianSearches === 0 && did.eventsAdded === 0 && did.kpisUpdated === 0) run.status = 'failure'");
  });
});
