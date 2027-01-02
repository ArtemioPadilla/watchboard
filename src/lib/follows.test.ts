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
  it('opens the story its headline tells, where the page has it in its language', () => {
    const rows = (locale: string, esPage?: true) => followedRows([topic('a', '2026-12-20', ['a_1'], { event: 'a_1', ...(esPage ? { esPage } : {}) })], ['a'], {}, { locale, basePath: '/' })[0];
    expect(rows('en')).toMatchObject({ href: '/a/', story: '/a/events/2026-12-20-a-1/' });
    expect(rows('es', true).story).toBe('/es/a/events/2026-12-20-a-1/');
    expect([rows('es').story, rows('fr', true).story]).toEqual([undefined, undefined]);
  });
  // "Science" and "South America" filled the five rows with batteries and chips; Colombia, followed by itself, was nowhere.
  it('puts what was followed by itself before what came with a field, and the fields in turns', () => {
    const t = (slug: string, day: string, domain: string) => topic(slug, day, [slug], { domain, open: true });
    const all = [t('chips', '2026-12-30', 'science'), t('batteries', '2026-12-30', 'science'), t('cancer', '2026-12-28', 'science'), t('peru', '2026-12-27', 'economy'), t('chile', '2026-12-20', 'economy'), t('mine', '2026-12-01', 'space'), t('other', '2026-12-31', 'space')];
    expect(followedRows(all, all.map((x) => x.slug).filter((s) => s !== 'other'), {}, en).map((r) => r.slug)).toEqual(['mine', 'chips', 'peru', 'batteries', 'chile', 'cancer']);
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

it('a name is followed by its id, and nothing else gets in', async () => {
  const { isName, parseFollows: parse } = await import('./follows');
  expect(parse('["mexico","Q22686","q22686","Q","Q1 OR 1","<b>"]')).toEqual(['mexico', 'Q22686', 'q22686']);
  expect(['Q22686', 'q22686', 'mexico'].map(isName)).toEqual([true, false, false]);
  const { followedRows } = await import('./followed-topics');
  const row = { slug: 'Q22686', name: 'Donald Trump', headline: 'Something', day: '2026-12-29', ids: ['a', 'b'] };
  const seen = { Q22686: { before: ['a'], seen: ['a'], at: 1 } };
  expect(followedRows([row], ['Q22686'], seen, { locale: 'es', basePath: '/' })[0]).toMatchObject({ href: '/es/entity/Q22686/', fresh: 1 });
  expect(followedRows([row], ['Q22686'], {}, { locale: 'fr', basePath: '/' })[0].href).toBe('/entity/Q22686/');
});
