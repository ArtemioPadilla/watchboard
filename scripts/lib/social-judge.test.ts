import { describe, it, expect } from 'vitest';
import {
  isHollowDigest, extractFigures, figureSet, isGrounded, judgeEntry, assignStatus, postprocessEntries, mergeQueue,
} from './social-judge';
import type { SocialConfig } from '../social-types';

const config: SocialConfig = {
  baseUrl: 'https://watchboard.dev',
  handle: '@watchboard_dev',
  budget: { monthlyTarget: 1, currency: 'USD' },
  apiCosts: { contentCreate: 0.01, mediaCreate: 0.01 },
  scheduling: { slots: ['08:00', '13:00', '18:00', '22:00'], timezone: 'UTC' },
  judge: { autoApproveThreshold: 0.85, reviewThreshold: 0.5 },
  hashtags: { brandTag: '#Watchboard', maxPerTweet: 2, threadsLastOnly: true },
  languages: ['en', 'es'],
  tweetTypes: ['digest', 'breaking', 'thread', 'data_viz', 'contested', 'stale_data', 'escalation', 'cross_tracker'],
};

// Grounding text as collectTrackerContexts builds it: digest + raw data files.
const ebola = `ECDC's 2 December update puts the DRC at 12,484 confirmed cases and 6,162 deaths, up 463 cases.
[{"label":"Confirmed cases","value":"12,484"},{"label":"Deaths","value":"6,162"},{"label":"Health zones","value":"28 of 36"}]`;
const grounding = new Map([['drc-ebola', ebola], ['gaza-war', 'at least 1,744 killed since the October 2025 ceasefire']]);
const ctx = { grounding, config };

const draft = (over: Record<string, unknown> = {}) => ({
  type: 'digest' as const,
  tracker: 'drc-ebola',
  lang: 'en',
  text: 'DRC Ebola: 12,484 confirmed cases and 6,162 deaths per ECDC.',
  link: 'https://watchboard.dev/drc-ebola/',
  hashtags: ['#Ebola', '#Watchboard'],
  threadTweets: null,
  judge: { score: 0.9, verdict: 'PUBLISH' as const, comment: 'fine', factChecks: [] },
  ...over,
});

describe('isHollowDigest (AI-10)', () => {
  // Real openings from public/_social/prompt-latest.txt, 2026-12-08.
  it('drops digests where only meta changed or the run found nothing', () => {
    expect(isHollowDigest({ summary: 'No new verified events this run. Only the meta timestamp was refreshed.', sectionsUpdated: ['meta'] })).toBe(true);
    expect(isHollowDigest({ summary: 'Searches for December reporting turned up nothing newer than early October.', sectionsUpdated: [] })).toBe(true);
    expect(isHollowDigest({ summary: "No new verified developments were found beyond those already recorded. Only the days-since KPI was advanced to 142.", sectionsUpdated: ['kpis'] })).toBe(true);
    expect(isHollowDigest(null)).toBe(true);
  });

  it('keeps digests that changed events, even when they open with "no new"', () => {
    expect(isHollowDigest({ summary: 'Kim Jong Un and Xi Jinping concluded talks in Beijing on Dec 2.', sectionsUpdated: ['events', 'meta'] })).toBe(false);
    expect(isHollowDigest({ summary: 'No verifiable new events for Dec 7 were found. The Dec 6 strike entry was enriched with AP reporting.', sectionsUpdated: ['events'] })).toBe(false);
    expect(isHollowDigest({ summary: "ECDC's update puts the DRC at 12,484 cases.", sectionsUpdated: ['kpis', 'timeline', 'meta'] })).toBe(false);
  });
});

describe('figures', () => {
  it('extracts the claims, not dates, small counts, hashtags or URLs', () => {
    expect(extractFigures('On Dec 3, 3 commanders and 1,744 people; deficit 5% #COP30 https://x.dev/12345')).toEqual(['1,744', '5']);
  });

  it('matches English and Spanish separators', () => {
    const set = figureSet(ebola);
    expect(isGrounded('12,484', set)).toBe(true);
    expect(isGrounded('12.484', set)).toBe(true); // es thousands
    expect(isGrounded('12484', set)).toBe(true);
    expect(isGrounded('12,500', set)).toBe(false);
  });
});

describe('judgeEntry (SC-04)', () => {
  it('PUBLISH with score 1 when every figure is in the tracker data', () => {
    const j = judgeEntry(draft(), ctx);
    expect(j).toMatchObject({ method: 'rules', verdict: 'PUBLISH', score: 1 });
    expect(j.factChecks.map((c) => c.status)).toEqual(['verified', 'verified']);
    expect(j.selfAssessment?.verdict).toBe('PUBLISH');
  });

  it('REVIEW, for a data reason, when a figure is not in the data — whatever the model said', () => {
    const j = judgeEntry(draft({ text: 'DRC Ebola: 13,000 confirmed cases and 6,162 deaths.' }), ctx);
    expect(j.verdict).toBe('REVIEW');
    expect(j.score).toBe(0.5);
    expect(j.comment).toContain('13,000');
    expect(j.factChecks.find((c) => c.claim === '13,000')?.status).toBe('unverifiable');
    expect(assignStatus('digest', j, 0.85)).toBe('pending_review');
  });

  it('KILL for a language or type the config does not allow, and for an X post over 280', () => {
    expect(judgeEntry(draft({ lang: 'fr' }), ctx).verdict).toBe('KILL');
    expect(judgeEntry(draft({ type: 'meme' }), ctx).verdict).toBe('KILL');
    expect(judgeEntry(draft({ text: 'x'.repeat(260) }), ctx).verdict).toBe('KILL');
  });

  it('REVIEW for an unknown tracker or a link off the site', () => {
    expect(judgeEntry(draft({ tracker: 'nope' }), ctx).verdict).toBe('REVIEW');
    expect(judgeEntry(draft({ link: 'https://evil.example/' }), ctx).verdict).toBe('REVIEW');
  });

  it('the model can make it stricter, never looser', () => {
    expect(judgeEntry(draft({ judge: { verdict: 'KILL' } }), ctx).verdict).toBe('KILL');
    expect(judgeEntry(draft({ judge: { verdict: 'PUBLISH', factChecks: [{ claim: 'c', status: 'failed', source: 's' }] } }), ctx).verdict).toBe('KILL');
    expect(judgeEntry(draft({ judge: { verdict: 'HOLD' } }), ctx).verdict).toBe('HOLD');
    const loose = judgeEntry(draft({ text: '99,999 cases.', judge: { score: 0.99, verdict: 'PUBLISH' } }), ctx);
    expect(loose.verdict).toBe('REVIEW');
  });

  it('data-derived types never auto-approve', () => {
    const j = judgeEntry(draft({ type: 'contested' }), ctx);
    expect(j.verdict).toBe('PUBLISH');
    expect(assignStatus('contested', j, 0.85)).toBe('pending_review');
    expect(assignStatus('digest', j, 0.85)).toBe('auto_approved');
  });
});

describe('postprocessEntries', () => {
  let n = 0;
  const opts = { today: '2026-12-08', config, grounding, newId: () => `id-${++n}` };

  it('ignores state the model wrote and recomputes the judge', () => {
    const [e] = postprocessEntries([{
      ...draft({ text: 'Made-up 77,777 figure.' }),
      status: 'auto_approved', approval: 'manual', postedTo: { x: { id: '1' } }, tweetId: '9', estimatedCost: 0,
    }], opts);
    expect(e.status).toBe('pending_review');
    expect(e.judge.method).toBe('rules');
    expect(e.tweetId).toBeNull();
    expect((e as unknown as Record<string, unknown>).approval).toBeUndefined();
    expect((e as unknown as Record<string, unknown>).postedTo).toBeUndefined();
    expect(e.estimatedCost).toBe(0.01);
  });

  it('stores a bare link, strips link and hashtags out of the text, fills a missing slot', () => {
    const [e] = postprocessEntries([{
      ...draft({
        text: 'DRC Ebola: 12,484 cases. https://watchboard.dev/drc-ebola/?utm_source=x #Ebola #Watchboard',
        link: 'https://watchboard.dev/drc-ebola/?utm_source=x&utm_medium=digest',
        hashtags: ['Ebola', '#Watchboard'],
      }),
      publishAt: 'soon',
    }], opts);
    expect(e.link).toBe('https://watchboard.dev/drc-ebola/');
    expect(e.text).toBe('DRC Ebola: 12,484 cases.');
    expect(e.hashtags).toEqual(['#Ebola', '#Watchboard']);
    expect(e.publishAt).toBe('2026-12-08T08:00:00Z');
    expect(e.status).toBe('auto_approved');
  });

  it('drops non-X/Bluesky platforms and malformed items', () => {
    expect(postprocessEntries([{ ...draft(), platform: 'linkedin' }, null, { text: 1 }], opts)).toHaveLength(0);
  });

  it('mergeQueue keeps existing entries (posted state included) and appends new ones', () => {
    const existing = [{ id: 'a', status: 'posted' }, { id: 'a', status: 'approved' }, { id: 'b' }];
    expect(mergeQueue(existing, [{ id: 'c' }])).toEqual([{ id: 'a', status: 'posted' }, { id: 'b' }, { id: 'c' }]);
  });
});
