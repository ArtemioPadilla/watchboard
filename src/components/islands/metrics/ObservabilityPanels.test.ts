import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { formatMinutes, sloStatus, isStale, LatencyPanel, AudiencePanel, QuotaStrip } from './ObservabilityPanels';
import { stageStats, type LatencyFile, type LatencyItem } from '../../../lib/latency';

const item = (published: string, seen: string, alerted: string | null): LatencyItem => ({
  url: seen, title: 't', tracker: 'x', source: 's', sourceTier: 2, feedOrigin: 'rss', decision: 'update',
  publishedAt: published, firstSeenAt: seen, alertedAt: alerted, committedAt: null, liveAt: null,
});

describe('helpers', () => {
  it('formatMinutes', () => {
    expect(formatMinutes(null)).toBe('—');
    expect(formatMinutes(0)).toBe('<1 min');
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(180)).toBe('3.0 h');
    expect(formatMinutes(3 * 1440)).toBe('3.0 d');
  });

  it('sloStatus: an empty stage is "no data", never "met"', () => {
    const [, , alert, , , live] = stageStats([item('2026-12-10T09:00:00Z', '2026-12-10T09:10:00Z', '2026-12-10T09:15:00Z')]);
    expect(sloStatus(alert)).toBe('met');
    expect(sloStatus(live)).toBe('no-data');
    const [, , late] = stageStats([item('2026-12-10T09:00:00Z', '2026-12-10T10:00:00Z', '2026-12-10T11:00:00Z')]);
    expect(sloStatus(late)).toBe('missed');
  });

  it('isStale', () => {
    const now = new Date('2026-12-10T12:00:00Z');
    expect(isStale('2026-12-10T00:00:00Z', now, 48)).toBe(false);
    expect(isStale('2026-12-07T00:00:00Z', now, 48)).toBe(true);
    expect(isStale(undefined, now, 48)).toBe(true);
  });
});

describe('panels', () => {
  it('latency renders p50/p90 per stage with the SLO verdict', () => {
    const data: LatencyFile = {
      version: 1, generatedAt: '2026-12-10T05:41:00.000Z', windowDays: 7,
      stages: stageStats([item('2026-12-10T09:00:00Z', '2026-12-10T09:10:00Z', '2026-12-10T10:30:00Z')]),
      lead: { n: 0, p50Min: null, p90Min: null, ahead: 0 },
      counts: { items: 1, datedItems: 1, alerted: 1, committed: 0, live: 0 }, items: [], notes: ['liveAt unknown'],
    };
    const html = renderToStaticMarkup(createElement(LatencyPanel, { data, now: new Date('2026-12-10T12:00:00Z') }));
    expect(html).toContain('Publication → Telegram alert');
    expect(html).toContain('1.5 h'); // p50 of publish→alert
    expect(html).toContain('SLO missed');
    expect(html).toContain('no data');
    expect(html).toContain('liveAt unknown');
  });

  it('missing files say so instead of showing zeros', () => {
    expect(renderToStaticMarkup(createElement(LatencyPanel, { data: null }))).toContain('Not collected yet');
    expect(renderToStaticMarkup(createElement(AudiencePanel, { data: null }))).toContain('Not collected yet');
    expect(renderToStaticMarkup(createElement(QuotaStrip, { data: null }))).toBe('');
  });

  it('audience shows a dash, not 0, for an unmeasured source', () => {
    const html = renderToStaticMarkup(createElement(AudiencePanel, { data: {
      updatedAt: '2026-12-10T05:41:00Z',
      totals: { telegramMembers: null, blueskyFollowers: 16, githubStars: 23, githubViews: null, githubViewsDays: 0, visitors7d: null, trackerVotes: 0 },
      sources: { telegram: 'missing secret TELEGRAM_BOT_TOKEN/TELEGRAM_CHANNEL_ID', posthog: 'missing secret POSTHOG_PERSONAL_API_KEY / variable POSTHOG_PROJECT_ID' },
      notMeasured: ['web-push subscriptions'],
      series: [{ date: '2026-12-10', telegramMembers: null, blueskyFollowers: 16, githubStars: 23, githubViews: null, visitors: null }],
    } }));
    expect(html).toContain('missing secret TELEGRAM_BOT_TOKEN');
    expect(html).toMatch(/Telegram members<\/div><div[^>]*>—</);
    expect(html).toContain('not measured');
  });

  it('quota strip names the level', () => {
    const html = renderToStaticMarkup(createElement(QuotaStrip, { data: { latest: { observedAt: '2026-12-06T14:00:00Z', level: 'critical', utilization: 0.98, rateLimitType: 'seven_day', resetsAt: '2026-12-08T02:00:00Z' }, history: [] } }));
    expect(html).toContain('Claude quota: Critical');
    expect(html).toContain('98%');
    expect(html).toContain('seven-day window');
    expect(html).not.toContain('of seven_day');
  });

  it('quota strip names the window when no figure was reported', () => {
    const html = renderToStaticMarkup(createElement(QuotaStrip, { data: { latest: { observedAt: '2026-12-26T14:00:00Z', level: 'rejected', utilization: null, rateLimitType: 'seven_day', resetsAt: '2026-12-28T02:00:00Z' }, history: [] } }));
    expect(html).toContain('no figure reported');
    expect(html).toContain('seven-day window');
    expect(html).not.toContain('no figure of seven_day');
  });
});
