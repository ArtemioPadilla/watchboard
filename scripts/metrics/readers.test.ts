import { describe, expect, it } from 'vitest';
import { didSomething, readersBlock, readersLine, returningPeople } from './readers';
import { topicReadersFrom } from '../lib/topic-readers';
import type { Visit } from './traffic-history-core';

const NOW = new Date('2026-12-22T05:41:00Z');
const v = (over: Partial<Visit> = {}): Visit => ({ day: '2026-12-10', channel: 'direct', pageviews: 1, clicks: 0, scroll: 0, device: 'Mobile', setup: '', person: '', country: 'MX', paths: ['/iran-conflict/'], ...over });
const slugs = new Set(['iran-conflict', 'mexico']);

describe('who reads', () => {
  it('a second page, a click or a scroll', () => {
    expect([v(), v({ pageviews: 2 }), v({ clicks: 1 }), v({ scroll: 0.2 })].map(didSomething)).toEqual([false, true, true, true]);
  });

  it('counts a topic once a visit, in any language and on its events, and leaves programs and old visits out', () => {
    const bot = v({ clicks: 1 });
    const visits = [
      v({ pageviews: 3, paths: ['/es/mexico/', '/mexico/events/2026-12-01-x/', '/iran-conflict/', '/'] }),
      v(),
      bot,
      v({ day: '2026-11-21', clicks: 1 }),
      v({ day: '2026-12-22', clicks: 1 }),
    ];
    const r = readersBlock(visits, new Set([bot]), slugs, NOW);
    expect(r).toMatchObject({ from: '2026-11-22', to: '2026-12-22', visits: 3, automated: 1, read: 1 });
    expect(r.topics).toEqual([{ slug: 'iran-conflict', visits: 3, read: 1 }, { slug: 'mexico', visits: 1, read: 1 }]);
    expect(r.countries).toEqual([{ country: 'MX', visits: 3, automated: 1, read: 1 }]);
    expect(readersLine(r)).toContain('1 of 3 visits did something (1 look automated)');
  });

  it('came back: another day within the window, for people whose window has closed', () => {
    const visits = [
      v({ person: 'a', day: '2026-12-01' }), v({ person: 'a', day: '2026-12-08' }),
      v({ person: 'b', day: '2026-12-01' }), v({ person: 'b', day: '2026-12-01' }), v({ person: 'b', day: '2026-12-09' }),
      v({ person: 'c', day: '2026-12-16' }), v({ person: 'c', day: '2026-12-17' }),
      v({ person: 'd', day: '2026-05-01' }), v({ person: 'd', day: '2026-12-01' }),
      v({ day: '2026-12-01' }),
    ];
    expect(returningPeople(visits, new Set(), NOW, 7)).toEqual({ days: 7, people: 2, back: 1 });
  });
});

describe('topicReadersFrom', () => {
  const traffic = { site: { '30d': { topTrackers: [{ slug: 'a', sessions: 4 }] }, '7d': { topTrackers: [{ slug: 'b', sessions: 9 }] } } };
  it('the topics people read; the sessions report until there is one', () => {
    expect(topicReadersFrom({ readers: { topics: [{ slug: 'x', visits: 9, read: 2 }, { slug: 'y', visits: 9, read: 0 }] } }, traffic)).toEqual(new Map([['x', 2]]));
    expect(topicReadersFrom({ days: [] }, traffic)).toEqual(new Map([['a', 4]]));
    expect(topicReadersFrom(null, { site: { '7d': { topTrackers: [{ slug: 'b', sessions: 9 }, { slug: 3 }] } } })).toEqual(new Map([['b', 9]]));
    expect(topicReadersFrom(null, null).size).toBe(0);
  });
});
