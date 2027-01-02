import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { elsewhere, ELSEWHERE_MAX, fresherElsewhere, namesIt, type ElsewhereEvent } from './elsewhere';
import { movedEventRedirects, subjectRedirects } from './subjects-node';

const ev = (tracker: string, date: string, title: string, more: Partial<ElsewhereEvent> = {}): ElsewhereEvent => ({ tracker, id: `${tracker}-${title.slice(0, 12)}`, date, title, tier: 2, ...more });
const named = namesIt(['Israel', 'Israeli', 'il']);
const look = (others: ElsewhereEvent[], own: ElsewhereEvent[] = []) => elsewhere({ own, others, named, since: '2026-11-01', until: '2026-12-29' });

describe('what other topics say of a name', () => {
  it('only what has the name in its headline, whole and as it is written', () => {
    expect(named('Israel bombs Beirut')).toBe(true);
    expect(named('Two Israelis released')).toBe(false);
    expect(named('Il governo si dimette')).toBe(false);
    const us = namesIt(['US', 'United States']);
    expect(us('US strikes Cuba')).toBe(true);
    expect(us('Join us in Havana')).toBe(false);
    expect(namesIt([])('Anything')).toBe(false);
    expect(look([ev('syria', '2026-12-20', 'Damascus reopens its airport')])).toEqual([]);
  });

  it('a fact told by two topics is one row that names both, told by its best source', () => {
    const rows = look([
      ev('gaza-war', '2026-12-26', 'Israeli forces kill 11 people in Gaza, civil defence says', { tier: 3 }),
      ev('israel-palestine', '2026-12-26', 'Israeli forces kill 11 in Gaza, including a minor, civil defence says', { tier: 1 }),
      ev('lebanon', '2026-12-26', 'Israeli strike kills Hezbollah commander', { happening: 'h1' }),
      ev('lebanon-war', '2026-12-27', 'Beirut strike by Israel: who was Abu Issa', { happening: 'h1' }),
    ]);
    expect(rows.map((r) => r.topics)).toEqual([['lebanon-war', 'lebanon'], ['israel-palestine', 'gaza-war']]);
  });

  it('what the topic itself already tells is not told again, by headline, fact or article', () => {
    const own = [
      ev('israel', '2026-12-26', 'Eisenkot vows a firm hand after violent protests in Israel'),
      ev('israel', '2026-12-20', 'Budget passes', { urls: ['reuters.com/world/budget-of-the-new-government'] }),
    ];
    expect(look([
      ev('protests', '2026-12-26', 'Israel: Eisenkot vows a firm hand after violent protests'),
      ev('markets', '2026-12-20', 'Israel shekel rises', { urls: ['reuters.com/world/budget-of-the-new-government'] }),
    ], own)).toEqual([]);
  });

  it('and, for a country, the last days of its own topics, whatever they name', () => {
    const others = [
      ev('jerusalem', '2026-12-28', 'Four dead in a market fire in Haifa'),
      ev('jerusalem', '2026-12-01', 'Haifa opens a tram'),
      ev('syria', '2026-12-28', 'Damascus reopens its airport'),
    ];
    const rows = elsewhere({ own: [], others, named, since: '2026-11-01', until: '2026-12-29', home: new Set(['jerusalem']), homeSince: '2026-12-22' });
    expect(rows.map((r) => r.event.title)).toEqual(['Four dead in a market fire in Haifa']);
  });

  it('leaves out the unverified, the old and the undated, and stops at the limit', () => {
    expect(look([ev('a', '2026-10-01', 'Israel then'), ev('b', '2026-12-01', 'Israel maybe', { unverified: true }), { ...ev('c', '', 'Israel some day'), date: null }])).toEqual([]);
    const many = Array.from({ length: 40 }, (_, i) => ev('t', `2026-12-${String((i % 28) + 1).padStart(2, '0')}`, `Israel ${'abcdefghij'[i % 10]}${'klmnopqrst'[Math.floor(i / 4)]}xxxx zzz${i}qqqq vvvv${i}`));
    const rows = look(many);
    expect(rows.length).toBe(ELSEWHERE_MAX);
    expect(rows[0].event.date! >= rows.at(-1)!.event.date!).toBe(true);
  });
});

it('the old address of each name we follow goes to a topic that exists', () => {
  const to = subjectRedirects(process.cwd());
  expect(to['/entity/Q96']).toBe('/mexico/');
  expect(to['/es/entity/Q96']).toBe('/es/mexico/');
  for (const slug of new Set(Object.values(to).map((h) => h.split('/').at(-2)!))) expect(existsSync(`trackers/${slug}/tracker.json`), slug).toBe(true);
});

it('a merged event sends its old address to one that exists, and is gone itself', () => {
  for (const { tracker, day, from, to, toDay } of JSON.parse(readFileSync('src/data/moved-events.json', 'utf8')) as Record<string, string>[]) {
    const ids = (d: string) => (JSON.parse(readFileSync(`trackers/${tracker}/data/events/${d}.json`, 'utf8')) as { id: string }[]).map((e) => e.id);
    expect(ids(toDay ?? day)).toContain(to);
    expect(ids(day)).not.toContain(from);
  }
  const map = movedEventRedirects(process.cwd());
  expect(Object.keys(map).every((k) => !k.endsWith('/')) && Object.values(map).every((v) => v.endsWith('/'))).toBe(true);
});

it('says that other topics have newer news only when the topic is behind', () => {
  const rows = [{ event: { tracker: 'cdmx', id: 'a', date: '2026-12-30', title: 'x', tier: 2 }, topics: ['cdmx'] }];
  expect(fresherElsewhere(rows, '2026-12-23T10:00:00Z')).toBe('2026-12-30');
  expect(fresherElsewhere(rows, '2026-12-29T10:00:00Z')).toBeUndefined();
  expect(fresherElsewhere([], '2026-12-23')).toBeUndefined();
});
