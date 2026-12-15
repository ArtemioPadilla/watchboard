import { describe, it, expect } from 'vitest';
import { QUEUE_FILE_RE, renderHistoryTable, summarizeProposalHistory } from './social-history';
import type { QueueEntry } from '../social-types';

const e = (over: Partial<QueueEntry> & Record<string, unknown> = {}): QueueEntry => ({
  id: 'x', type: 'breaking', voice: 'analyst', tracker: 't', lang: 'en', text: 'x', hashtags: [], link: '',
  image: null, memegenUrl: null, publishAt: '2026-12-09T13:00:00Z', status: 'pending_review', estimatedCost: 0.01,
  judge: { score: 0, verdict: 'REVIEW', comment: '', factChecks: [], method: 'rules' },
  threadTweets: null, tweetId: null, postedAt: null, ...over,
} as QueueEntry);

describe('summarizeProposalHistory', () => {
  const files = [
    { date: '2026-11-30', entries: [e({ status: 'auto_approved', judge: { score: 1, verdict: 'PUBLISH', comment: '', factChecks: [] } })] },
    {
      date: '2026-12-01',
      entries: [
        e(),
        // Bluesky posted it; the legacy tweetId holds the AT URI, which is not an X post.
        e({ status: 'posted', approval: 'auto', tweetId: 'at://did:plc:a/app.bsky.feed.post/1', postedTo: { bluesky: { id: 'at://…', at: '2026-12-01T13:00:00Z' } }, judge: { score: 1, verdict: 'PUBLISH', comment: '', factChecks: [] } }),
        e({ status: 'approved', type: 'contested', lang: 'es', judge: { score: 1, verdict: 'PUBLISH', comment: '', factChecks: [] } }),
        e({ status: 'rejected', judge: { score: 0, verdict: 'KILL', comment: '', factChecks: [] } }),
      ],
    },
    // An April entry from before per-platform tracking, posted to X.
    { date: '2026-04-02', entries: [e({ status: 'posted', tweetId: '1907000000000000000', judge: undefined as never })] },
  ];

  it('buckets by month, oldest first, then the total', () => {
    const b = summarizeProposalHistory(files);
    expect(b.map((x) => x.period)).toEqual(['2026-04', '2026-11', '2026-12', 'all']);
    const all = b.at(-1)!;
    expect(all).toMatchObject({ files: 3, entries: 6, postedToX: 1, postedToBluesky: 1, humanApproved: 1 });
    expect(all.byVerdict).toEqual({ PUBLISH: 3, REVIEW: 1, KILL: 1, none: 1 });
    expect(all.byStatus).toMatchObject({ pending_review: 1, posted: 2, approved: 1, rejected: 1, auto_approved: 1 });
  });

  it('counts what X would have sent with auto-approval: PUBLISH and approved, never rejected', () => {
    const dec = summarizeProposalHistory(files).find((x) => x.period === '2026-12')!;
    // the Bluesky-posted auto entry and the human-approved one; not the pending REVIEW, not the KILL
    expect(dec.xEligibleIfAuto).toBe(2);
  });

  it('narrows by --from / --to, inclusive', () => {
    const b = summarizeProposalHistory(files, { from: '2026-12-01', to: '2026-12-01' });
    expect(b.map((x) => x.period)).toEqual(['2026-12', 'all']);
    expect(b.at(-1)!.entries).toBe(4);
  });

  it('renders one table row per bucket', () => {
    const t = renderHistoryTable(summarizeProposalHistory(files));
    expect(t.split('\n')).toHaveLength(2 + 4);
    expect(t).toContain('| all | 3 | 6 |');
  });
});

describe('QUEUE_FILE_RE', () => {
  it('matches queue files and nothing else in public/_social', () => {
    expect('queue-2026-12-09.json').toMatch(QUEUE_FILE_RE);
    for (const f of ['video-post-2026-12-09.json', 'history.json', 'budget.json', 'queue-latest.json']) expect(f).not.toMatch(QUEUE_FILE_RE);
  });
});
