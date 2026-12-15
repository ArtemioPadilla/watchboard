import { describe, it, expect } from 'vitest';
import {
  isDueOn, markPostedOn, selectDue, approvalOf, selectDueAcross, selectMissedAcross, queueDatesToRead, CATCH_UP_MS,
  markDroppedOn, lastPostedAt, spacingWaitMs, BLUESKY_MIN_GAP_MS,
  type TrackedEntry,
} from './social-due';

const now = new Date('2026-09-28T13:05:00Z');

function entry(over: Partial<TrackedEntry> = {}): TrackedEntry {
  return {
    id: 'e1',
    type: 'digest',
    voice: 'analyst',
    tracker: 'iran-conflict',
    lang: 'en',
    text: 'x',
    hashtags: ['#Watchboard'],
    link: 'https://watchboard.dev/iran-conflict/',
    image: null,
    memegenUrl: null,
    publishAt: '2026-09-28T13:00:00Z',
    status: 'approved',
    estimatedCost: 0.01,
    judge: { score: 0.9, verdict: 'PUBLISH', factChecks: [], comment: '' } as unknown as TrackedEntry['judge'],
    threadTweets: null,
    tweetId: null,
    postedAt: null,
    ...over,
  };
}

describe('isDueOn', () => {
  it('a human-approved, due entry is due on both platforms', () => {
    const e = entry();
    expect(isDueOn(e, 'bluesky', now, { allowAutoApproved: true })).toBe(true);
    expect(isDueOn(e, 'x', now, { allowAutoApproved: false })).toBe(true);
  });

  it('auto-approved entries reach Bluesky but not X while X is manual-only', () => {
    const e = entry({ status: 'auto_approved' });
    expect(isDueOn(e, 'bluesky', now, { allowAutoApproved: true })).toBe(true);
    expect(isDueOn(e, 'x', now, { allowAutoApproved: false })).toBe(false);
    expect(isDueOn(e, 'x', now, { allowAutoApproved: true })).toBe(true);
  });

  it('is not due before publishAt, with a bad date, or in an excluded language', () => {
    expect(isDueOn(entry({ publishAt: '2026-09-28T18:00:00Z' }), 'x', now, { allowAutoApproved: false })).toBe(false);
    expect(isDueOn(entry({ publishAt: 'nope' }), 'x', now, { allowAutoApproved: false })).toBe(false);
    expect(isDueOn(entry({ lang: 'fr' }), 'x', now, { allowAutoApproved: false, languages: ['en', 'es'] })).toBe(false);
    expect(isDueOn(entry({ lang: 'es' }), 'x', now, { allowAutoApproved: false, languages: ['en', 'es'] })).toBe(true);
  });

  it('pending, held, rejected and expired are never due', () => {
    for (const status of ['pending_review', 'held', 'rejected', 'expired'] as const) {
      expect(isDueOn(entry({ status }), 'bluesky', now, { allowAutoApproved: true })).toBe(false);
    }
  });

  it('legacy posted entries (no postedTo) are posted everywhere', () => {
    const e = entry({ status: 'posted', tweetId: 'at://did:plc/abc' });
    expect(isDueOn(e, 'x', now, { allowAutoApproved: true })).toBe(false);
    expect(isDueOn(e, 'bluesky', now, { allowAutoApproved: true })).toBe(false);
  });
});

describe('markPostedOn + cross-platform flow', () => {
  it('Bluesky posting first does not starve X, and X still applies its manual gate', () => {
    const manual = entry({ id: 'm', status: 'approved' });
    const auto = entry({ id: 'a', status: 'auto_approved' });

    markPostedOn(manual, 'bluesky', { id: 'at://m', at: now.toISOString() });
    markPostedOn(auto, 'bluesky', { id: 'at://a', at: now.toISOString() });

    expect(manual.status).toBe('posted');
    expect(manual.tweetId).toBe('at://m'); // legacy field filled by the first platform
    expect(manual.approval).toBe('manual');
    expect(auto.approval).toBe('auto');

    // Bluesky is done with both
    expect(isDueOn(manual, 'bluesky', now, { allowAutoApproved: true })).toBe(false);
    // X: the human-approved one is still due; the auto one is not (manual-only mode)
    expect(isDueOn(manual, 'x', now, { allowAutoApproved: false })).toBe(true);
    expect(isDueOn(auto, 'x', now, { allowAutoApproved: false })).toBe(false);
    expect(isDueOn(auto, 'x', now, { allowAutoApproved: true })).toBe(true);

    markPostedOn(manual, 'x', { id: '1234', url: 'https://x.com/watchboard_dev/status/1234', at: now.toISOString() });
    expect(manual.postedTo?.x?.id).toBe('1234');
    expect(manual.tweetId).toBe('at://m'); // not overwritten
    expect(isDueOn(manual, 'x', now, { allowAutoApproved: true })).toBe(false);
  });

  it('X posting first leaves Bluesky due and fills tweetId with the tweet id', () => {
    const e = entry();
    markPostedOn(e, 'x', { id: '99', at: now.toISOString() });
    expect(e.tweetId).toBe('99');
    expect(isDueOn(e, 'bluesky', now, { allowAutoApproved: true })).toBe(true);
    expect(isDueOn(e, 'x', now, { allowAutoApproved: true })).toBe(false);
  });

  it('selectDue filters a mixed queue', () => {
    const q = [entry({ id: '1' }), entry({ id: '2', status: 'auto_approved' }), entry({ id: '3', status: 'held' })];
    expect(selectDue(q, 'x', now, { allowAutoApproved: false }).map((e) => e.id)).toEqual(['1']);
    expect(selectDue(q, 'bluesky', now, { allowAutoApproved: true }).map((e) => e.id)).toEqual(['1', '2']);
  });

  it('approvalOf reads the remembered approval after status flips', () => {
    const e = entry({ status: 'auto_approved' });
    expect(approvalOf(e)).toBe('auto');
    markPostedOn(e, 'bluesky', { id: 'at://x', at: now.toISOString() });
    expect(approvalOf(e)).toBe('auto');
    expect(approvalOf(entry({ status: 'held' }))).toBeNull();
  });
});

describe('catch-up of missed slots (C-08)', () => {
  const opts = { allowAutoApproved: true, maxLatenessMs: CATCH_UP_MS };

  it('reads yesterday\'s and today\'s files', () => {
    expect(queueDatesToRead(new Date('2026-12-08T00:30:00Z'))).toEqual(['2026-12-07', '2026-12-08']);
  });

  it('an entry up to 26 h overdue is due; older is not, and is reported as missed', () => {
    const late = entry({ publishAt: '2026-09-27T13:00:00Z' }); // 24h05m before `now`
    const old = entry({ publishAt: '2026-09-27T08:00:00Z' }); // 29h05m
    expect(isDueOn(late, 'bluesky', now, opts)).toBe(true);
    expect(isDueOn(old, 'bluesky', now, opts)).toBe(false);
    expect(isDueOn(old, 'bluesky', now, { allowAutoApproved: true })).toBe(true); // no limit without the option
    const files = [{ date: '2026-09-27', entries: [late, old] }];
    expect(selectMissedAcross(files, 'bluesky', now, opts).map((d) => d.entry)).toEqual([old]);
  });

  it('selectDueAcross orders by slot across files and keeps the file of each entry', () => {
    const y = { date: '2026-09-27', entries: [entry({ id: 'y', publishAt: '2026-09-27T22:00:00Z' })] };
    const t = { date: '2026-09-28', entries: [entry({ id: 't', publishAt: '2026-09-28T08:00:00Z' })] };
    const due = selectDueAcross([t, y], 'x', now, opts);
    expect(due.map((d) => [d.entry.id, d.file.date])).toEqual([['y', '2026-09-27'], ['t', '2026-09-28']]);
  });

  it('an id copied into two files is posted once, and never if either copy is already posted there', () => {
    const a = entry({ id: 'dup', publishAt: '2026-09-28T08:00:00Z' });
    const b = entry({ id: 'dup', publishAt: '2026-09-28T09:00:00Z' });
    const y = { date: '2026-09-27', entries: [a] };
    const t = { date: '2026-09-28', entries: [b] };
    expect(selectDueAcross([y, t], 'x', now, opts)).toHaveLength(1);
    markPostedOn(a, 'x', { id: '1', at: now.toISOString() });
    expect(selectDueAcross([y, t], 'x', now, opts)).toHaveLength(0);
  });
});

// Owner decision O5 (2026-12-15): Bluesky publishes by rules; X keeps its human gate.
describe('rule approvals and post-time drops', () => {
  const bsky = { allowAutoApproved: true, allowRulesApproved: true };

  it('a rule-approved entry is due on Bluesky and never on X, even with X_ALLOW_AUTO_APPROVED', () => {
    const e = entry({ type: 'contested', status: 'auto_approved', approval: 'rules' });
    expect(isDueOn(e, 'bluesky', now, bsky)).toBe(true);
    expect(isDueOn(e, 'x', now, { allowAutoApproved: true })).toBe(false);
    expect(isDueOn(e, 'x', now, { allowAutoApproved: false })).toBe(false);
    // Without the Bluesky option, a rules approval is not enough anywhere.
    expect(isDueOn(e, 'bluesky', now, { allowAutoApproved: true })).toBe(false);
  });

  it('a human approval in /social/ (approval: manual) opens X again, after Bluesky posted it', () => {
    const e = entry({ type: 'contested', status: 'auto_approved', approval: 'rules' });
    markPostedOn(e, 'bluesky', { id: 'at://1', at: now.toISOString() });
    expect(e.approval).toBe('rules');
    expect(isDueOn(e, 'x', now, { allowAutoApproved: false })).toBe(false);
    e.approval = 'manual'; // what applyAction('approve') writes
    expect(isDueOn(e, 'x', now, { allowAutoApproved: false })).toBe(true);
    expect(isDueOn(e, 'bluesky', now, bsky)).toBe(false);
  });

  it('dropped entries are due nowhere; a per-platform drop leaves the other platform alone', () => {
    expect(isDueOn(entry({ status: 'dropped' as TrackedEntry['status'] }), 'bluesky', now, bsky)).toBe(false);

    const fresh = entry();
    markDroppedOn(fresh, 'bluesky', 'contradiction');
    expect(fresh).toMatchObject({ status: 'dropped', dropReason: 'contradiction', droppedOn: { bluesky: 'contradiction' } });

    const onX = entry();
    markPostedOn(onX, 'x', { id: '1', at: now.toISOString() });
    markDroppedOn(onX, 'bluesky', 'contradiction');
    expect(onX.status).toBe('posted');
    expect(onX.dropReason).toBeUndefined();
    expect(isDueOn(onX, 'bluesky', now, bsky)).toBe(false);
  });
});

describe('Bluesky spacing', () => {
  it('is 45 minutes', () => {
    expect(BLUESKY_MIN_GAP_MS).toBe(45 * 60_000);
  });

  it('reads the last post from the queue files and from history', () => {
    const files = [{ date: '2026-09-28', entries: [entry({ postedTo: { bluesky: { id: 'a', at: '2026-09-28T08:00:00Z' }, x: { id: 'x', at: '2026-09-28T12:59:00Z' } } })] }];
    expect(lastPostedAt(files, [], 'bluesky')).toBe(Date.parse('2026-09-28T08:00:00Z'));
    expect(lastPostedAt(files, [{ platform: 'bluesky', publishedAt: '2026-09-28T12:30:00Z' }, { platform: 'x', publishedAt: '2026-09-28T13:00:00Z' }], 'bluesky'))
      .toBe(Date.parse('2026-09-28T12:30:00Z'));
    expect(lastPostedAt([], [], 'bluesky')).toBeNull();
  });

  it('waits until 45 minutes have passed', () => {
    expect(spacingWaitMs(null, now)).toBe(0);
    expect(spacingWaitMs(now.getTime() - 44 * 60_000, now)).toBe(60_000);
    expect(spacingWaitMs(now.getTime() - 45 * 60_000, now)).toBe(0);
  });
});
