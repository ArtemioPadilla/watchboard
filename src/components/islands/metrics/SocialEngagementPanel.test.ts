import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import type { SocialEngagementFile, SocialEngagementRow } from '../../../lib/schemas';
import { SocialEngagementFileSchema } from '../../../lib/schemas';
import {
  weeksOf, currentWeeks, compareKinds, rateChange, weekStartsAfter, safeHref, SocialEngagementPanel,
} from './SocialEngagementPanel';

const row = (over: Partial<SocialEngagementRow>): SocialEngagementRow => ({
  channel: 'bluesky', kind: 'digest', week: '2026-W51', posts: 1, likes: 0, reposts: 0, replies: 0, quotes: 0,
  interactions: 0, interactionsPerPost: 0, langs: { en: 1 }, utmClicks: null, ...over,
});

const file = (over: Partial<SocialEngagementFile> = {}): SocialEngagementFile => ({
  version: 1, generatedAt: '2026-12-15T05:41:00.000Z', windowStart: '2026-11-16',
  followers: { bluesky: 17, telegram: 6 }, sources: { bluesky: 'ok', posthog: 'missing secret POSTHOG_PERSONAL_API_KEY' },
  coverageStart: { 'telegram/tracker_update': '2026-12-14' },
  rows: [
    row({ kind: 'alert', week: '2026-W51', posts: 6 }),
    row({ kind: 'alert', week: '2026-W50', posts: 21 }),
    row({ kind: 'digest', week: '2026-W51', posts: 2, interactions: 1, likes: 1, interactionsPerPost: 0.5 }),
    row({ kind: 'digest', week: '2026-W50', posts: 16, interactions: 1, likes: 1, interactionsPerPost: 0.06 }),
    row({ kind: 'thread', week: '2026-W51', posts: 1, interactions: 1, interactionsPerPost: 1 }),
    row({ channel: 'telegram', kind: 'tracker_update', week: '2026-W51', posts: 10, likes: null, reposts: null, replies: null, quotes: null, interactions: null, interactionsPerPost: null, langs: {} }),
    row({ channel: 'telegram', kind: 'alert', week: '2026-W50', posts: 27, likes: null, reposts: null, replies: null, quotes: null, interactions: null, interactionsPerPost: null, langs: {} }),
  ],
  highlights: [
    { channel: 'bluesky', week: '2026-W50', best: { kind: 'digest', url: 'https://bsky.app/profile/watchboard.bsky.social/post/abc', text: 'EU reaches preliminary agreement', createdAt: '2026-12-12T18:05:00Z', interactions: 1 }, worst: { kind: 'alert', url: 'javascript:alert(1)', text: 'Mexican influencer shot', createdAt: '2026-12-08T00:00:00Z', interactions: 0 }, worstTies: 54 },
    { channel: 'bluesky', week: '2026-W51', best: null, worst: null, worstTies: 0 },
  ],
  notes: ['A thread counts as one post.'],
  ...over,
});

describe('helpers', () => {
  it('this week is the newest week in the file, last week the one before', () => {
    expect(weeksOf(file())).toEqual(['2026-W50', '2026-W51']);
    expect(currentWeeks(file())).toEqual({ cur: '2026-W51', prev: '2026-W50' });
  });

  it('compares each kind this week with last week, most posts first', () => {
    const b = compareKinds(file(), 'bluesky');
    expect(b.map((c) => c.kind)).toEqual(['alert', 'digest', 'thread']);
    expect(rateChange(b[1])).toBe('▲ up 0.44');
    expect(rateChange(b[0])).toBe('same');
    expect(rateChange(b[2])).toBe('new this week');
  });

  it('a record that began this week makes last week "not recorded", not zero', () => {
    const t = compareKinds(file(), 'telegram');
    expect(t.find((c) => c.kind === 'tracker_update')!.prevNotRecorded).toBe(true);
    expect(t.find((c) => c.kind === 'alert')!.prevNotRecorded).toBe(false);
    expect(weekStartsAfter('2026-12-14', '2026-W50')).toBe(true); // Monday of W51
    expect(weekStartsAfter('2026-12-08', '2026-W50')).toBe(false); // mid-W50: W50 partly recorded
  });

  it('only links to Bluesky posts', () => {
    expect(safeHref('https://bsky.app/profile/x/post/1')).toBe('https://bsky.app/profile/x/post/1');
    expect(safeHref('javascript:alert(1)')).toBeNull();
  });
});

describe('panel', () => {
  it('says "not collected yet" without a file', () => {
    expect(renderToStaticMarkup(createElement(SocialEngagementPanel, { data: null }))).toContain('Not collected yet');
  });

  it('renders both channel tables with headers, row headers and the week highlights', () => {
    const html = renderToStaticMarkup(createElement(SocialEngagementPanel, { data: file(), now: new Date('2026-12-15T08:00:00Z') }));
    expect(html).toContain('<caption');
    expect(html).toContain('<th scope="row"');
    expect(html).toContain('Posts 2026-W51 (so far)');
    expect(html).toContain('Per post 2026-W50');
    expect(html).toContain('17 followers');
    expect(html).toContain('6 members');
    expect(html).toContain('not recorded');
    expect(html).toContain('href="https://bsky.app/profile/watchboard.bsky.social/post/abc"');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('(54 posts tied)');
    expect(html).toContain('posthog: missing secret');
    expect(html).not.toContain('— stale');
  });

  it('marks a file older than two days as stale', () => {
    expect(renderToStaticMarkup(createElement(SocialEngagementPanel, { data: file(), now: new Date('2026-12-20T08:00:00Z') }))).toContain('— stale');
  });

  it('renders the committed file', () => {
    const real = SocialEngagementFileSchema.parse(JSON.parse(readFileSync('public/_metrics/social-engagement.json', 'utf8')));
    const html = renderToStaticMarkup(createElement(SocialEngagementPanel, { data: real }));
    expect(html).toContain('data-kind="alert"');
  });
});
