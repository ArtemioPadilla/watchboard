import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HistoryPanel } from './HistoryPanel';
import type { TrafficHistoryLite } from '../../../lib/metrics-history';

const traffic: TrafficHistoryLite = {
  updatedAt: '2026-12-22T05:41:00Z', firstDay: '2026-12-07', automatedRule: 'the rule.', notes: ['a note'],
  days: Array.from({ length: 15 }, (_, i) => ({ date: new Date(Date.UTC(2026, 11, 7 + i)).toISOString().slice(0, 10), visits: 10, pageviews: 10, channels: { direct: 6, search: 4 }, automated: { direct: 1 } })),
};
const social = [
  { week: '2026-W50', start: '2026-12-07', bluesky: { posts: 5, interactions: 0, clicks: null }, telegram: null },
  { week: '2026-W51', start: '2026-12-14', bluesky: { posts: 7, interactions: 2, clicks: 3 }, telegram: { posts: 9, clicks: 1 } },
];
const now = new Date('2026-12-22T12:00:00Z');
const html = (p: Partial<Parameters<typeof HistoryPanel>[0]>) => renderToStaticMarkup(createElement(HistoryPanel, { traffic, social, now, ...p }));

describe('HistoryPanel', () => {
  it('says "not collected yet" instead of drawing zeros', () => {
    expect(html({ traffic: null, social: null })).toContain('Not collected yet');
  });
  it('opens on the last whole week, not on the one still running', () => {
    expect(html({})).toMatch(/70 visits<\/strong> · Week of 14 Dec</);
  });
  it('each chart is one keyboard stop whose value is read out', () => {
    const h = html({});
    expect(h.match(/role="slider"/g)).toHaveLength(4);
    expect(h).toContain('aria-valuetext="Week of 14 Dec: 70 visits. Search engines 28, Direct or unknown 35, Likely automated 7"');
  });
  it('has the numbers as tables, with a dash where nothing was measured', () => {
    const h = html({});
    expect(h.match(/<table/g)).toHaveLength(4);
    expect(h).toContain('Telegram does not let a bot read them');
    expect(h).toContain('Telegram is measured from the week of 14 Dec.');
  });
  it('says how many read, how many came back and what they read, once it is measured', () => {
    expect(html({})).not.toContain('Who read');
    const readers = { from: '2026-11-22', to: '2026-12-22', rule: 'a rule.', visits: 200, automated: 50, read: 40, returning: [{ days: 7, people: 80, back: 4 }, { days: 30, people: 0, back: 0 }], topics: [{ slug: 'mexico', visits: 30, read: 12 }, { slug: 'unread', visits: 9, read: 0 }] };
    const h = html({ traffic: { ...traffic, readers } }).replace(/<!-- -->/g, '');
    expect(h).toContain('<strong>40</strong> of 200 visits in 30 days read something (20 %); 50 look automated. Within 7 days, 4 of 80 people came back (5 %).');
    expect(h).not.toContain('Within 30 days');
    expect(h).toContain('mexico');
    expect(h).not.toContain('unread');
  });
  it('says so when the collector has stopped', () => {
    expect(html({ now: new Date('2026-12-26T12:00:00Z') })).toContain('Stale');
  });
});
