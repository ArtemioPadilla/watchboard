import { describe, expect, it } from 'vitest';
import { apiEvents, breakingItem, eventPages, EVENTS_PER_PAGE, pausedOf, type ApiEvent } from './public-api';

const ev = (id: string, year: string, extra = {}) => ({ id, year, title: id, type: 'military', detail: `${id}.`, sources: [], ...extra }) as never;
const TODAY = '2026-12-24';

describe('the events of the API', () => {
  it('are all of them, with what their date means and the mark of their page', () => {
    const out = apiEvents([{ events: [ev('founded', 'c. 1200 BCE'), ev('war', '1914–1918'), ev('month', 'March 1916'), ev('no-day', '2026')] },
      { events: [ev('today', 'Dec 24, 2026', { status: 'unverified', confidenceReason: 'one source' })] }], TODAY);
    expect(out.map((e) => [e.id, e.date, e.dateEnd])).toEqual([
      ['today', '2026-12-24', undefined], ['no-day', '2026-01-01', '2026-12-24'], ['month', '1916-03-01', '1916-03-31'],
      ['war', '1914-01-01', '1918-12-31'], ['founded', null, undefined],
    ]);
    expect(out[0]).toMatchObject({ status: 'unverified', confidenceReason: 'one source', when: 'Dec 24, 2026' });
    expect('status' in out[1]).toBe(false);
  });

  it('are served whole, a page after another', () => {
    const many = Array.from({ length: EVENTS_PER_PAGE + 1 }, (_, i) => ({ id: String(i) }) as ApiEvent);
    const [a, b] = eventPages('x', many);
    expect(a).toMatchObject({ path: 'events/x/1.json', data: { total: EVENTS_PER_PAGE + 1, page: 1, pages: 2, next: '/api/v1/events/x/2.json' } });
    expect(b.data).toMatchObject({ page: 2, next: null });
    expect((a.data.events as unknown[]).length + (b.data.events as unknown[]).length).toBe(EVENTS_PER_PAGE + 1);
    expect(eventPages('empty', [])).toHaveLength(1);
  });

  it('a paused topic says so and why, without our jargon', () => {
    expect(pausedOf({ frozen: { since: '2026-12-15', reason: 'Prune: no event in 88 days' } })).toEqual({ paused: true, pausedSince: '2026-12-15', pausedReason: 'no event in 88 days' });
    expect(pausedOf({})).toEqual({ paused: false });
  });
});

describe('breaking.json', () => {
  const now = new Date('2026-12-24T18:00:00Z');
  const events = apiEvents([{ events: [ev('old', 'Oct 3, 2026'), ev('strike', 'Dec 24, 2026')] }], TODAY);
  const input = (o: { status?: string; frozen?: unknown; at?: string; ids?: string[]; breaking?: boolean } = {}) => ({
    config: { slug: 'x', name: 'X', status: o.status ?? 'active', frozen: o.frozen },
    meta: { breaking: o.breaking ?? true, lastUpdated: '2026-12-24T17:00:00Z' },
    digests: [{ source: 'breaking', summary: 's', eventIds: o.ids ?? ['strike'], provenance: { generatedAt: o.at ?? '2026-12-24T16:00:00Z' } }],
    events,
  });

  it('gives the event and since when, not the headline of the page', () => {
    expect(breakingItem(input(), now)).toMatchObject({ headline: 'strike', breakingSince: '2026-12-24T16:00:00Z', eventDate: '2026-12-24', eventUrl: 'https://watchboard.dev/x/events/2026-12-24-strike/' });
  });

  it('leaves out archived and paused topics, and facts older than three days', () => {
    expect(breakingItem(input({ status: 'archived' }), now)).toBeNull();
    expect(breakingItem(input({ frozen: { since: 'x' } }), now)).toBeNull();
    expect(breakingItem(input({ breaking: false }), now)).toBeNull();
    expect(breakingItem(input({ at: '2026-12-20T16:00:00Z' }), now)).toBeNull();
    expect(breakingItem(input({ ids: ['old'] }), now)).toBeNull();
  });
});

it('gives each event its page, when it has a day', () => {
  const [day, month] = apiEvents([{ events: [ev('Strike_1', 'Dec 24, 2026'), ev('m', 'March 1916')] }], TODAY, 'gaza-war');
  expect(day.eventUrl).toBe('https://watchboard.dev/gaza-war/events/2026-12-24-strike-1/');
  expect(month.eventUrl).toBeUndefined();
});
