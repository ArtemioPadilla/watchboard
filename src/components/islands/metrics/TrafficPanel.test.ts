import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TrafficPanel, isTrafficFile, pct, fmtPages, CHANNEL_LABELS, PAGE_TYPE_LABELS } from './TrafficPanel';
import { buildTrafficFile, type QueryFn } from '../../../../scripts/metrics/traffic';
import type { TrafficFile } from '../../../../scripts/metrics/traffic-core';

const NOW = new Date('2026-12-18T05:41:00Z');
const SLUGS = new Set(['iran-conflict', 'ukraine-war']);

// Sessions-query rows: in7d, referrer, utm_source, utm_medium, entry, pageviews, person, lang, device, country, browser, UA, paths.
const SESSIONS: unknown[][] = [
  [1, 'www.google.com', '', '', '/iran-conflict/', 3, 'a', 'es-MX', 'Desktop', 'MX', 'Chrome', 'Mozilla/5.0', ['/iran-conflict/', '/iran-conflict/events/x/', '/']],
  [1, '$direct', 'bluesky', 'digest', '/ukraine-war/', 1, 'b', 'en-US', 'Mobile', '', 'Safari', 'Mozilla/5.0', ['/ukraine-war/']],
  [1, 'chatgpt.com', '', '', '/methodology/', 1, 'c', 'en', 'Desktop', 'US', 'Firefox', 'Mozilla/5.0', ['/methodology/']],
  [0, '$direct', '', '', '/', 2, 'a', 'es-MX', 'Desktop', 'MX', 'Chrome', 'Mozilla/5.0', ['/', '/es/']],
];
const posthog: QueryFn = async (sql) => {
  if (sql.startsWith('SELECT session.')) return [];
  if (sql.includes('GROUP BY $session_id')) return SESSIONS;
  if (sql.includes('$autocapture')) return [['https://www.reuters.com/x', 1, 4]];
  if (sql.includes('HAVING')) return [['a', 0, 1]];
  if (sql.includes("event != '$pageview'")) return [['tracker_viewed', 5, 20], ['search_performed', 1, 2], ['$pageleave', 9, 40]];
  return [[0, 3]];
};

async function okFile(): Promise<TrafficFile> {
  const { file } = await buildTrafficFile({ query: posthog, now: NOW, trackerSlugs: SLUGS });
  return file!;
}

describe('helpers', () => {
  it('formats shares and depth; null is a dash', () => {
    expect(pct(0.425)).toBe('43%');
    expect(pct(null)).toBe('—');
    expect(fmtPages(1.6)).toBe('1.60');
    expect(fmtPages(2)).toBe('2');
    expect(fmtPages(null)).toBe('—');
  });

  it('labels every channel group and page type the collector emits', () => {
    for (const g of ['direct', 'search', 'social', 'own', 'ai', 'referral', 'campaign', 'internal']) expect(CHANNEL_LABELS[g]).toBeTruthy();
    for (const p of ['home', 'locale-home', 'tracker', 'event', 'entity', 'briefing', 'embed', 'search', 'about', 'other']) expect(PAGE_TYPE_LABELS[p]).toBeTruthy();
  });

  it('accepts the files the collector writes and nothing else', async () => {
    expect(isTrafficFile(await okFile())).toBe(true);
    expect(isTrafficFile((await buildTrafficFile({ query: null, now: NOW })).file)).toBe(true);
    expect(isTrafficFile({ version: 1, status: 'ok' })).toBe(false);
    expect(isTrafficFile(null)).toBe(false);
  });
});

describe('TrafficPanel', () => {
  it('says "not collected yet" without a file', () => {
    expect(renderToStaticMarkup(createElement(TrafficPanel, { data: null }))).toContain('Not collected yet');
  });

  it('without the PostHog key it says "not measured" and shows no numbers', async () => {
    const { file } = await buildTrafficFile({ query: null, now: NOW });
    const html = renderToStaticMarkup(createElement(TrafficPanel, { data: file, now: NOW }));
    expect(html).toContain('Not measured: missing secret POSTHOG_PERSONAL_API_KEY');
    expect(html).not.toContain('Sessions by channel');
  });

  it('renders channels with depth, entry types, top lists, events and the GitHub label', async () => {
    const html = renderToStaticMarkup(createElement(TrafficPanel, { data: await okFile(), now: NOW }));
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Search engines');
    expect(html).toContain('Our own posts and feeds (utm)');
    expect(html).toContain('AI assistants');
    expect(html).toContain('Tracker dashboard');
    expect(html).toContain('<th scope="col" style="padding:6px 10px;border-bottom:1px solid var(--border);font-size:0.78rem;text-align:left">Channel</th>');
    expect(html).toContain('tracker_viewed');
    expect(html).not.toContain('$pageleave');
    expect(html).toContain('reuters.com');
    expect(html).toMatch(/role="region" aria-label="Sessions by channel" tabindex="0"/);
    expect(html).toContain('Bot sessions excluded');
  });

  it('marks a file older than two days as stale', async () => {
    expect(renderToStaticMarkup(createElement(TrafficPanel, { data: await okFile(), now: new Date('2026-12-21T08:00:00Z') }))).toContain('— stale');
  });
});
