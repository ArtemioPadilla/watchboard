import { describe, expect, it } from 'vitest';
import { followedRows, NOW_IDS, type TopicNow } from './followed-topics';
import { parseFollows, toggled } from './follows';

describe('follows', () => {
  it('reads what was saved and nothing else', () => {
    expect(parseFollows('["iran-conflict","mexico","mexico"]')).toEqual(['iran-conflict', 'mexico']);
    expect(parseFollows('["../x",3,null,"ok"]')).toEqual(['ok']);
    for (const raw of [null, '', '{}', 'no']) expect(parseFollows(raw)).toEqual([]);
  });
  it('follows and stops following', () => {
    expect(toggled(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggled(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('followedRows', () => {
  const topic = (slug: string, day: string, ids: string[], more: Partial<TopicNow> = {}): TopicNow => ({ slug, name: slug.toUpperCase(), headline: `${slug} news`, day, ids, ...more });
  const topics = [topic('a', '2026-12-20', ['a1', 'a2']), topic('b', '2026-12-22', ['b1']), topic('c', '2026-12-21', ['c1', 'c2'], { nameEs: 'Ce', headlineEs: 'noticias' })];
  const en = { locale: 'en', basePath: '/' };

  it('puts what is new first, then the newest, and leaves out topics that are gone', () => {
    const rows = followedRows(topics, ['b', 'a', 'gone', 'c'], { a: { at: 1, seen: ['a2'] }, c: { at: 1, seen: ['c1', 'c2'] } } as never, en);
    expect(rows.map((r) => [r.slug, r.fresh])).toEqual([['a', 1], ['b', undefined], ['c', 0]]);
    expect(rows[0].href).toBe('/a/');
  });
  // Plan 4.3: who follows India was not told of its conflict with Pakistan.
  it('tells what another topic says of a country, when it is at least as new', () => {
    const also = (day: string) => ({ slug: 'india-pakistan-conflict', name: 'India–Pakistan', nameEs: 'India-Pakistán', headline: 'Firing at the border', day });
    const rows = followedRows([topic('india', '2026-12-14', ['i'], { also: also('2026-12-23') }), topic('a', '2026-12-20', ['a1'])], ['a', 'india'], {}, { locale: 'es', basePath: '/' });
    expect(rows.map((r) => r.slug)).toEqual(['india', 'a']);
    expect(rows[0]).toMatchObject({ day: '2026-12-14', also: { href: '/es/india-pakistan-conflict/', name: { text: 'India-Pakistán' }, headline: { text: 'Firing at the border', lang: 'en' }, day: '2026-12-23' } });
    expect(followedRows([topic('india', '2026-12-24', ['i'], { also: also('2026-12-23') })], ['india'], {}, en)[0]).not.toHaveProperty('also');
  });
  it('says how many only of a topic the reader has opened', () => {
    expect(followedRows(topics, ['b'], {}, en)[0]).not.toHaveProperty('fresh');
  });
  it('says there may be more when everything in the file is new', () => {
    const ids = Array.from({ length: NOW_IDS }, (_, i) => `x${i}`);
    expect(followedRows([topic('x', '2026-12-22', ids)], ['x'], { x: { at: 1, seen: ['old'] } } as never, en)[0]).toMatchObject({ fresh: NOW_IDS, more: true });
  });
  it('speaks the language of the page and marks what is still English', () => {
    const es = { locale: 'es', basePath: '/' };
    expect(followedRows(topics, ['c', 'a'], {}, es)).toMatchObject([
      { href: '/es/c/', name: { text: 'Ce' }, headline: { text: 'noticias' } },
      { name: { text: 'A', lang: 'en' }, headline: { lang: 'en' } },
    ]);
  });
});
