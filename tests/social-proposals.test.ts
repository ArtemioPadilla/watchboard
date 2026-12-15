import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  EMPTY_STATE,
  TELEGRAM_MAX_CHARS,
  composeProposalMessage,
  describeProposal,
  markNotified,
  proposalAnnouncement,
  pruneNotified,
  resolveAlertTarget,
  selectProposals,
  waitingLabel,
} from '../scripts/lib/social-proposals.js';
import type { QueueEntry, QueueStatus } from '../scripts/social-types.js';

function entry(over: Partial<QueueEntry> = {}): QueueEntry {
  return {
    id: 'e1',
    type: 'contested',
    voice: 'analyst',
    tracker: 'yemen-conflict',
    lang: 'en',
    text: 'Three counts, three sources.',
    hashtags: ['#Yemen', '#Watchboard'],
    link: 'https://watchboard.dev/yemen-conflict/',
    image: null,
    memegenUrl: null,
    publishAt: '2026-10-17T22:00:00Z',
    status: 'pending_review',
    estimatedCost: 0.01,
    judge: { score: 0.82, verdict: 'REVIEW', comment: 'States each side with attribution.', factChecks: [] },
    threadTweets: null,
    tweetId: null,
    postedAt: null,
    ...over,
  };
}

const OPTS = { baseUrl: 'https://watchboard.dev' };

describe('selectProposals', () => {
  it('picks what is waiting on a person and nothing else', () => {
    const statuses: QueueStatus[] = [
      'pending_review', 'held', 'approved', 'auto_approved', 'rejected', 'posted', 'expired',
    ];
    const queue = statuses.map((status, i) => entry({ id: `id-${i}`, status }));
    expect(selectProposals(queue, EMPTY_STATE).map(e => e.status)).toEqual(['pending_review', 'held']);
  });

  it('never announces the same entry twice', () => {
    const queue = [entry({ id: 'a' }), entry({ id: 'b' })];
    const state = markNotified(EMPTY_STATE, ['a'], new Date('2026-10-17T22:00:00Z'));
    expect(selectProposals(queue, state).map(e => e.id)).toEqual(['b']);
  });

  it('keeps the queue order, so the message reads in publish order', () => {
    const queue = [entry({ id: 'late', publishAt: '2026-10-17T22:00:00Z' }), entry({ id: 'early', publishAt: '2026-10-17T08:00:00Z' })];
    expect(selectProposals(queue, EMPTY_STATE).map(e => e.id)).toEqual(['late', 'early']);
  });
});

describe('selectProposals after publishing by rules (2026-12-15)', () => {
  it('still offers X the rule-approved types (they used to wait in review), and never a dropped entry', () => {
    const base = { type: 'contested', voice: 'analyst', tracker: 't', lang: 'en', text: 'x', hashtags: [], link: 'https://watchboard.dev/t/', image: null, memegenUrl: null, publishAt: '2026-12-08T08:00:00Z', estimatedCost: 0, judge: { score: 1, verdict: 'PUBLISH', comment: '', factChecks: [], method: 'rules' }, threadTweets: null, tweetId: null, postedAt: null };
    const q = [
      { ...base, id: 'rules', status: 'auto_approved', approval: 'rules' },
      { ...base, id: 'rules-on-bsky', status: 'posted', approval: 'rules', postedTo: { bluesky: { id: 'a', at: 'z' } } },
      { ...base, id: 'rules-on-x', status: 'posted', approval: 'rules', postedTo: { x: { id: 'a', at: 'z' } } },
      { ...base, id: 'dropped', status: 'dropped', dropReason: 'judge: …' },
      { ...base, id: 'auto', type: 'digest', status: 'auto_approved' },
    ] as unknown as QueueEntry[];
    expect(selectProposals(q, EMPTY_STATE).map((e) => e.id)).toEqual(['rules', 'rules-on-bsky']);
    expect(waitingLabel(q[0].status, q[0])).toBe('approved by rules for Bluesky; X needs a human');
  });
});

describe('notified state', () => {
  it('adds without dropping what is already there', () => {
    const at = new Date('2026-10-17T22:00:00Z');
    const state = markNotified(markNotified(EMPTY_STATE, ['a'], at), ['b'], at);
    expect(Object.keys(state.notified).sort()).toEqual(['a', 'b']);
    expect(state.notified.a).toBe('2026-10-17T22:00:00Z');
  });

  it('forgets ids older than the window, so the file cannot grow for ever', () => {
    const now = new Date('2026-10-17T22:00:00Z');
    const old = markNotified(EMPTY_STATE, ['stale'], new Date('2026-08-01T00:00:00Z'));
    const both = markNotified(old, ['fresh'], now);
    expect(Object.keys(pruneNotified(both, now).notified)).toEqual(['fresh']);
  });

  it('keeps an unparseable timestamp rather than re-announcing the entry', () => {
    const state = { notified: { weird: 'not a date' } };
    expect(pruneNotified(state, new Date('2026-10-17T22:00:00Z')).notified.weird).toBe('not a date');
  });
});

describe('describeProposal', () => {
  it('says what it is, what the judge thought, and where to look', () => {
    const d = describeProposal(entry(), 1, OPTS);
    expect(d).toContain('1. contested · yemen-conflict · en');
    expect(d).toContain('judge 0.82 REVIEW');
    expect(d).toContain('needs review');
    expect(d).toContain('https://watchboard.dev/yemen-conflict/');
    expect(d).toContain('slot 2026-10-17T22:00:00Z');
  });

  it('reports the rules judge by what it measured, not as a score', () => {
    const judge = {
      method: 'rules', score: 0.5, verdict: 'REVIEW', comment: 'figure not in the tracker data: 13,000',
      factChecks: [{ claim: '13,000', status: 'unverifiable', source: 'x' }, { claim: '6,162', status: 'verified', source: 'x' }],
    } as unknown as QueueEntry['judge'];
    const d = describeProposal(entry({ judge }), 1, OPTS);
    expect(d).toContain('rules REVIEW (1/2 figures in data)');
    expect(d).toContain('why: figure not in the tracker data: 13,000');
    expect(d).not.toContain('judge 0.50');
  });

  it('says so when there is no judge assessment, instead of pretending a score', () => {
    const d = describeProposal(entry({ judge: undefined as unknown as QueueEntry['judge'] }), 1, OPTS);
    expect(d).toContain('no judge assessment');
    expect(d).not.toContain('NaN');
  });

  it('summarises fact checks by status', () => {
    const judge = {
      score: 0.5, verdict: 'REVIEW' as const, comment: '',
      factChecks: [
        { claim: 'a', status: 'verified' as const, source: 's' },
        { claim: 'b', status: 'verified' as const, source: 's' },
        { claim: 'c', status: 'warning' as const, source: 's' },
      ],
    };
    expect(describeProposal(entry({ judge }), 1, OPTS)).toContain('fact checks: 2 verified, 1 warning');
  });

  it('flattens a multi-line tweet and marks a thread', () => {
    const d = describeProposal(entry({ text: 'one\n\ntwo', threadTweets: ['b', 'c'] }), 1, OPTS);
    expect(d).toContain('“one two”');
    expect(d).toContain('thread, 3 parts');
  });

  it('labels held separately from pending_review', () => {
    expect(waitingLabel('held')).toBe('held by the judge');
    expect(waitingLabel('pending_review')).toBe('needs review');
  });
});

describe('composeProposalMessage', () => {
  it('is empty when there is nothing waiting, so the caller sends nothing', () => {
    expect(composeProposalMessage([], OPTS)).toBe('');
  });

  it('leads with the count, says why it matters, and ends with the approve link', () => {
    const msg = composeProposalMessage([entry()], OPTS);
    expect(msg).toContain('📝 1 social proposal waiting for you');
    expect(msg).toContain('X posts only what a human approves');
    expect(msg).toContain('Approve or reject: https://watchboard.dev/social/');
  });

  it('links the queue file when it knows the repo', () => {
    const msg = composeProposalMessage([entry()], { ...OPTS, repo: 'o/r', queueFile: 'public/_social/queue-2026-10-17.json' });
    expect(msg).toContain('https://github.com/o/r/blob/main/public/_social/queue-2026-10-17.json');
  });

  it('stays inside the Telegram limit and says how many it dropped', () => {
    // 40 proposals with long judge comments would run to several times the cap.
    const many = Array.from({ length: 40 }, (_, i) =>
      entry({ id: `id-${i}`, text: 'x'.repeat(400), judge: { score: 0.5, verdict: 'REVIEW', comment: 'y'.repeat(400), factChecks: [] } }),
    );
    const msg = composeProposalMessage(many, OPTS);
    expect(msg.length).toBeLessThanOrEqual(TELEGRAM_MAX_CHARS);
    expect(msg).toMatch(/… and \d+ more in \/social\//);
    expect(msg).toContain('Approve or reject');
  });

  it('keeps at least one proposal even when a single one is enormous', () => {
    // Truncating the only proposal away would leave a message that announces a
    // count and shows nothing.
    const huge = entry({ text: 'x'.repeat(9000), judge: { score: 0.5, verdict: 'REVIEW', comment: 'y'.repeat(9000), factChecks: [] } });
    const msg = composeProposalMessage([huge], OPTS);
    expect(msg).toContain('1. contested · yemen-conflict');
    expect(msg).not.toMatch(/… and \d+ more/);
  });

  it('counts the dropped ones correctly at a tight limit', () => {
    const three = [entry({ id: 'a' }), entry({ id: 'b' }), entry({ id: 'c' })];
    const msg = composeProposalMessage(three, { ...OPTS, maxChars: 700 });
    const shown = (msg.match(/^\d+\. /gm) ?? []).length;
    const omitted = Number(/… and (\d+) more/.exec(msg)?.[1] ?? 0);
    expect(shown + omitted).toBe(3);
    expect(msg.length).toBeLessThanOrEqual(700);
  });
});

// The standing rule in this repo: infra and internal messages go to the
// private ops chat, never to TELEGRAM_CHANNEL_ID, which has outside
// subscribers. These messages carry drafts the judge held and rejected copy,
// so posting them publicly would be worse than not sending at all.
describe('resolveAlertTarget', () => {
  it('sends to the private ops chat', () => {
    expect(resolveAlertTarget({ botToken: 't', alertChatId: '-100ops' }))
      .toEqual({ kind: 'send', chatId: '-100ops' });
  });

  it('refuses when the ops chat IS the public channel', () => {
    const r = resolveAlertTarget({ botToken: 't', alertChatId: '-100same', channelId: '-100same' });
    expect(r.kind).toBe('refuse');
    expect(r.kind === 'refuse' && r.reason).toContain('public channel');
  });

  it('skips quietly without credentials — a missing secret is not a failure here', () => {
    expect(resolveAlertTarget({ alertChatId: '-100ops' }).kind).toBe('skip');
    expect(resolveAlertTarget({ botToken: 't' }).kind).toBe('skip');
    expect(resolveAlertTarget({}).kind).toBe('skip');
  });

  it('still sends when only the channel id is absent', () => {
    expect(resolveAlertTarget({ botToken: 't', alertChatId: '-100ops', channelId: undefined }).kind).toBe('send');
  });
});

// Owner decision D2 (2026-12-09): X is off; proposals are still generated and
// judged as history, but the ops chat stops hearing about them.
describe('proposalAnnouncement', () => {
  it('announces only while X_POSTING_ENABLED is exactly "true", like the poster gate', () => {
    expect(proposalAnnouncement('true').announce).toBe(true);
    for (const v of ['false', '', undefined, 'TRUE', '1', 'yes']) {
      expect(proposalAnnouncement(v).announce, String(v)).toBe(false);
    }
  });

  it('says why, naming the variable and that the queue is kept', () => {
    expect(proposalAnnouncement('false').reason).toMatch(/X_POSTING_ENABLED=false.*stay in the queue as history/);
    expect(proposalAnnouncement(undefined).reason).toContain('X_POSTING_ENABLED=unset');
  });
});

describe('workflows that run the notifier', () => {
  it('pass X_POSTING_ENABLED from the repo variable, so "off" reaches the script', () => {
    for (const f of ['update-data.yml', 'post-social-queue.yml']) {
      const src = readFileSync(join('.github/workflows', f), 'utf8');
      const step = src.split(/\n\s+- name: /).find((s) => s.includes('npx tsx scripts/notify-social-proposals.ts'));
      expect(step, f).toBeTruthy();
      expect(step, f).toContain('X_POSTING_ENABLED: ${{ vars.X_POSTING_ENABLED }}');
    }
  });

  it('keeps generating and judging the queue whatever X_POSTING_ENABLED says (the history)', () => {
    const src = readFileSync('.github/workflows/update-data.yml', 'utf8');
    const gen = src.split(/\n\s+- name: /).filter((s) => s.includes('generate-social-queue.ts'));
    expect(gen.length).toBeGreaterThan(0);
    for (const s of gen) expect(s).not.toContain('X_POSTING_ENABLED');
  });
});
