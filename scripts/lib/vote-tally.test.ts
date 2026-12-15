import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  computeTally,
  fetchActivity,
  graduates,
  listAll,
  runTally,
  selectVoteIssues,
  settleTally,
  type FetchLike,
  type GhClient,
  type GhIssue,
} from './vote-tally';
import { extractVoteSlug, newVoteIssueUrl, voteUrlFor, VOTE_CANDIDATES, VOTE_THRESHOLD } from '../../src/lib/vote';

const now = new Date('2026-12-09T13:30:00Z');

// What a visitor without triage rights produces: GitHub dropped `labels=` from
// the URL, so the issue has the marker and no label.
const visitorIssue: GhIssue = {
  number: 601,
  user: { login: 'outsider' },
  labels: [],
  body: 'I want a Watchboard tracker for Ecuador (slug: ecuador).\n\nAdd a +1 reaction or a +1 comment to add a vote.\n\nvote-slug: ecuador',
};

describe('extractVoteSlug', () => {
  it('reads the marker on its own line, plain or in an HTML comment', () => {
    expect(extractVoteSlug(visitorIssue.body)).toBe('ecuador');
    expect(extractVoteSlug('text\n<!-- vote-slug: lagos -->\n')).toBe('lagos');
    expect(extractVoteSlug('x\r\nvote-slug: Tokyo\r\n')).toBe('tokyo');
  });

  it('ignores prose that mentions the marker', () => {
    expect(extractVoteSlug('The `vote-slug:` marker is only read after the label filter.')).toBeNull();
    expect(extractVoteSlug('see vote-slug: ecuador in the body')).toBeNull();
    expect(extractVoteSlug(null)).toBeNull();
  });
});

describe('selectVoteIssues (T-b)', () => {
  it('counts an issue without the tracker-vote label and flags it for labelling', () => {
    const { votes } = selectVoteIssues([visitorIssue]);
    expect(votes).toEqual([{ number: 601, slug: 'ecuador', author: 'outsider', hasLabel: false }]);
  });

  it('skips pull requests and reports markers for slugs that are not candidates', () => {
    const { votes, unknown } = selectVoteIssues([
      { ...visitorIssue, number: 602, pull_request: {} },
      { number: 603, user: { login: 'x' }, body: 'vote-slug: atlantis' },
      { number: 604, user: { login: 'y' }, labels: [{ name: 'tracker-vote' }], body: 'vote-slug: lagos' },
    ]);
    expect(votes.map((v) => [v.number, v.hasLabel])).toEqual([[604, true]]);
    expect(unknown).toEqual([{ number: 603, slug: 'atlantis' }]);
  });
});

describe('computeTally', () => {
  it('counts one vote per account per candidate across author, 👍 and +1 comments, and ignores bots', () => {
    const t = computeTally(
      [
        { number: 601, slug: 'ecuador', author: 'outsider', hasLabel: false, reactors: ['a', 'outsider'], plusOneCommenters: ['b', 'github-actions[bot]'] },
        { number: 590, slug: 'ecuador', author: 'a', hasLabel: true, reactors: [], plusOneCommenters: [] },
        { number: 700, slug: 'lagos', author: 'c', hasLabel: true, reactors: [], plusOneCommenters: [] },
      ],
      { now },
    );
    expect(t.candidates).toEqual([
      { slug: 'ecuador', votes: 3, voters: ['a', 'b', 'outsider'], issues: [590, 601] },
      { slug: 'lagos', votes: 1, voters: ['c'], issues: [700] },
    ]);
    expect(t.totalVotes).toBe(4);
    expect(t.threshold).toBe(VOTE_THRESHOLD);
    expect(t.lastUpdated).toBe(now.toISOString());
  });

  it('lists candidates at the threshold as graduates', () => {
    const voters = Array.from({ length: VOTE_THRESHOLD }, (_, i) => `u${i}`);
    const t = computeTally([{ number: 1, slug: 'tokyo', author: null, hasLabel: true, reactors: voters, plusOneCommenters: [] }], { now });
    expect(graduates(t).map((g) => g.slug)).toEqual(['tokyo']);
  });
});

describe('settleTally (T-d)', () => {
  const empty = { lastUpdated: '2026-12-08T21:25:00.000Z', totalVotes: 0, threshold: 10, candidates: [] };

  it('keeps the previous file, timestamp included, when only lastUpdated would change', () => {
    const r = settleTally(empty, computeTally([], { now }));
    expect(r.changed).toBe(false);
    expect(JSON.stringify(r.tally, null, 2)).toBe(JSON.stringify(empty, null, 2));
  });

  it('writes a new file when a count changes', () => {
    const r = settleTally(empty, computeTally([{ number: 1, slug: 'lagos', author: 'c', hasLabel: false, reactors: [], plusOneCommenters: [] }], { now }));
    expect(r.changed).toBe(true);
    expect(r.tally.lastUpdated).toBe(now.toISOString());
    expect(r.tally.totalVotes).toBe(1);
  });

  it('writes when there is no previous file', () => {
    expect(settleTally(null, computeTally([], { now })).changed).toBe(true);
  });
});

describe('GitHub client', () => {
  function fakeFetch(pages: Record<string, unknown>): { fetch: FetchLike; urls: string[] } {
    const urls: string[] = [];
    return {
      urls,
      fetch: async (url) => {
        urls.push(url);
        const key = url.replace('https://api.github.com/repos/o/r/', '');
        if (!(key in pages)) return { ok: false, status: 500, json: async () => ({}), text: async () => 'boom' };
        return { ok: true, status: 200, json: async () => pages[key], text: async () => '' };
      },
    };
  }

  it('lists every page and fails loudly on an API error instead of counting zero', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ number: i + 1 }));
    const f = fakeFetch({ 'issues?state=all&per_page=100&page=1': full, 'issues?state=all&per_page=100&page=2': [{ number: 101 }] });
    const c: GhClient = { repo: 'o/r', fetch: f.fetch };
    expect((await listAll<GhIssue>(c, 'issues?state=all')).length).toBe(101);
    await expect(listAll(c, 'issues/9/reactions')).rejects.toThrow(/500/);
  });

  it('reads 👍 reactions and +1 comments', async () => {
    const f = fakeFetch({
      'issues/601/reactions?per_page=100&page=1': [{ content: '+1', user: { login: 'r1' } }, { content: 'heart', user: { login: 'r2' } }],
      'issues/601/comments?per_page=100&page=1': [{ body: '+1', user: { login: 'c1' } }, { body: 'Me too 👍', user: { login: 'c2' } }, { body: 'v1+1=2', user: { login: 'c3' } }],
    });
    const a = await fetchActivity({ repo: 'o/r', fetch: f.fetch }, { number: 601, slug: 'ecuador', author: 'outsider', hasLabel: false });
    expect(a.reactors).toEqual(['r1']);
    expect(a.plusOneCommenters).toEqual(['c1', 'c2']);
  });
});

describe('vote URLs', () => {
  const ecuador = VOTE_CANDIDATES.find((c) => c.slug === 'ecuador')!;

  it('a first vote opens a pre-filled issue whose body carries the marker the tally reads', () => {
    const url = new URL(newVoteIssueUrl(ecuador));
    expect(url.pathname).toBe('/ArtemioPadilla/watchboard/issues/new');
    expect(extractVoteSlug(url.searchParams.get('body'))).toBe('ecuador');
  });

  it('once a vote issue exists, the button goes to the oldest one', () => {
    expect(voteUrlFor(ecuador, [640, 601])).toBe('https://github.com/ArtemioPadilla/watchboard/issues/601');
    expect(voteUrlFor(ecuador, [])).toContain('/issues/new?');
  });
});

describe('runTally (T-b + T-d, on disk)', () => {
  function client(issues: GhIssue[], extra: Record<string, unknown> = {}): GhClient {
    const pages: Record<string, unknown> = { 'issues?state=all&per_page=100&page=1': issues, ...extra };
    return {
      repo: 'o/r',
      fetch: async (url) => {
        const key = url.replace('https://api.github.com/repos/o/r/', '');
        const body = key in pages ? pages[key] : [];
        return { ok: true, status: 200, json: async () => body, text: async () => '' };
      },
    };
  }
  const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vote-')), 'tally.json');
  const committed = '{\n  "lastUpdated": "2026-12-08T21:25:00.000Z",\n  "totalVotes": 0,\n  "threshold": 10,\n  "candidates": []\n}\n';

  it('a day without votes leaves the committed file byte for byte (nothing to commit)', async () => {
    const file = tmp();
    fs.writeFileSync(file, committed);
    const r = await runTally(client([{ number: 5, body: 'unrelated issue', user: { login: 'z' } }]), { tallyPath: file, now, write: true });
    expect(r.changed).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe(committed);
  });

  it('a visitor\'s unlabelled issue plus a 👍 is counted and written', async () => {
    const file = tmp();
    fs.writeFileSync(file, committed);
    const r = await runTally(
      client([visitorIssue], { 'issues/601/reactions?per_page=100&page=1': [{ content: '+1', user: { login: 'fan' } }] }),
      { tallyPath: file, now, write: true },
    );
    expect(r.changed).toBe(true);
    expect(r.votes[0].hasLabel).toBe(false);
    const written = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(written.candidates).toEqual([{ slug: 'ecuador', votes: 2, voters: ['fan', 'outsider'], issues: [601] }]);
    expect(written.lastUpdated).toBe(now.toISOString());
  });

  it('--dry-run writes nothing', async () => {
    const file = tmp();
    await runTally(client([visitorIssue]), { tallyPath: file, now, write: false });
    expect(fs.existsSync(file)).toBe(false);
  });
});
