import { describe, it, expect } from 'vitest';
import { realChanges, settleRunMeta, type ChangedFile } from './run-meta';

const NOW = '2026-12-08T14:00:00.000Z';
const HEAD_META = { operationName: 'Op', lastUpdated: '2026-12-01T09:00:00Z', breaking: true };
const HEAD_DIGESTS = [{ date: '2026-12-01', title: 'Update — Dec 1', summary: 'Real news.' }];
const HOLLOW_DIGEST = { date: '2026-12-08', title: 'Update — Dec 8', summary: 'Review found no new events.', sectionsUpdated: ['meta'] };

const file = (p: string, before: string | null, after: string | null): ChangedFile => ({ path: p, before, after });

describe('realChanges', () => {
  it('ignores the files a run writes about itself', () => {
    expect(realChanges([
      file('data/meta.json', '{"a":1}', '{"a":2}'),
      file('data/digests.json', '[]', '[{"x":1}]'),
      file('data/update-log.json', '{}', '{"lastRun":"x"}'),
    ])).toEqual([]);
  });

  it('counts new event partitions, edits and deletions', () => {
    expect(realChanges([
      file('data/events/2026-12-08.json', null, '[{"id":"e"}]'),
      file('data/kpis.json', '[{"v":"1"}]', '[{"v":"2"}]'),
      file('data/map-points.json', '[]', null),
    ])).toEqual(['data/events/2026-12-08.json', 'data/kpis.json', 'data/map-points.json']);
  });

  it('does not count a file re-serialised with the same data', () => {
    expect(realChanges([file('data/kpis.json', '[{"v":"1"}]\n', '[\n  {\n    "v": "1"\n  }\n]')])).toEqual([]);
  });

  it('only treats bookkeeping names inside data/ as bookkeeping', () => {
    expect(realChanges([file('data/events/meta.json', null, '{}')])).toEqual(['data/events/meta.json']);
  });
});

describe('settleRunMeta', () => {
  it('a meta-only run produces no digest and does not move lastUpdated', () => {
    // What the model leaves after a quiet run: lastUpdated bumped, breaking
    // flipped, a hollow digest prepended — and no data file touched.
    const files = [
      file('data/meta.json', JSON.stringify(HEAD_META), JSON.stringify({ ...HEAD_META, lastUpdated: NOW, breaking: false })),
      file('data/digests.json', JSON.stringify(HEAD_DIGESTS), JSON.stringify([HOLLOW_DIGEST, ...HEAD_DIGESTS])),
      file('data/update-log.json', '{}', '{"lastRun":"x"}'),
    ];
    const out = settleRunMeta({
      meta: { ...HEAD_META, lastUpdated: NOW, breaking: false },
      headMeta: HEAD_META,
      digests: [HOLLOW_DIGEST, ...HEAD_DIGESTS],
      headDigests: HEAD_DIGESTS,
      realChanges: realChanges(files),
      now: NOW,
    });
    expect(out.changed).toBe(false);
    expect(out.digests).toEqual(HEAD_DIGESTS);
    expect(out.meta?.lastUpdated).toBe(HEAD_META.lastUpdated);
    // The rest of the model's meta edit stands.
    expect(out.meta?.breaking).toBe(false);
    expect(out.notes.join('\n')).toMatch(/1 entry dropped/);
  });

  it('a run that changed nothing at all (e.g. Claude died on quota) keeps the old timestamp', () => {
    const out = settleRunMeta({
      meta: HEAD_META, headMeta: HEAD_META, digests: HEAD_DIGESTS, headDigests: HEAD_DIGESTS, realChanges: [], now: NOW,
    });
    expect(out.meta).toEqual(HEAD_META);
    expect(out.digests).toEqual(HEAD_DIGESTS);
  });

  it('a run with new events stamps now and keeps its digest', () => {
    const digests = [{ ...HOLLOW_DIGEST, summary: 'Strikes on X.', sectionsUpdated: ['events'] }, ...HEAD_DIGESTS];
    const out = settleRunMeta({
      meta: { ...HEAD_META, lastUpdated: '2026-12-08T06:00:00Z' },
      headMeta: HEAD_META,
      digests,
      headDigests: HEAD_DIGESTS,
      realChanges: ['data/events/2026-12-08.json'],
      now: NOW,
    });
    expect(out.changed).toBe(true);
    expect(out.meta?.lastUpdated).toBe(NOW);
    expect(out.digests).toBe(digests);
  });

  it('drops a digests.json the run created from nothing', () => {
    const out = settleRunMeta({
      meta: HEAD_META, headMeta: HEAD_META, digests: [HOLLOW_DIGEST], headDigests: null, realChanges: [], now: NOW,
    });
    expect(out.digests).toBeNull();
  });
});
