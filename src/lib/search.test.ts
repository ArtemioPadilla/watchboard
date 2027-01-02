import { describe, expect, it } from 'vitest';
import { excerptParts, findPages, newestFirst, pageKind, readState, saysIt, shownPage, stateUrl, type SearchIndex } from './search';

/** Pagefind as it is: in quotes only the word; loose, a word it does not know is cut until something starts like it. */
function index(pages: Record<string, string>): SearchIndex & { asked: (string | null)[] } {
  const asked: (string | null)[] = [];
  return {
    asked,
    async search(term) {
      asked.push(term);
      const quoted = /^"(.*)"$/.exec(term ?? '');
      const has = (text: string, w: string) => text.toLowerCase().split(' ').find((x) => (quoted ? x === w : x.startsWith(w)));
      const find = (w: string) => { let cut = w; while (cut && !Object.values(pages).some((t) => has(t, cut))) cut = quoted ? '' : cut.slice(0, -1); return cut; };
      const ws = (quoted?.[1] ?? term ?? '').toLowerCase().split(' ').map(find);
      const urls = ws.some((w) => !w) ? [] : Object.keys(pages).filter((u) => ws.every((w) => has(pages[u], w)));
      return { results: urls.map((url) => ({ id: url, score: 1, data: async () => ({ url, meta: {}, excerpt: `<mark>${has(pages[url], ws[0])}</mark>` }) })), totalFilters: { Tema: { Guerra: urls.length, Nada: 0 } } };
    },
  };
}

const site = { '/a/': 'spacex flies again', '/b/': 'netanyahu habla del cambio de gobierno', '/c/': 'el tipo de cambio sube', '/d/': 'zelenski viaja', '/e/': 'zelensky viaja' };

describe('asking the index', () => {
  it('a word nobody uses has no results, whatever was typed before', async () => {
    const found = await findPages(index(site), 'flibbertigibbet', {});
    expect(found).toMatchObject({ hits: [], unknown: ['flibbertigibbet'], near: ['flies'] });
  });

  it('a word one letter off is not counted as a result: it says what it was taken for', async () => {
    const found = await findPages(index(site), 'Netanyaho', {});
    expect(found).toMatchObject({ hits: [], unknown: ['netanyaho'], near: ['netanyahu'] });
  });

  it('half a word finds the whole one while somebody types', async () => {
    const found = await findPages(index(site), 'netan', {});
    expect(found.unknown).toEqual([]);
    expect(found.hits.map((h) => h.id)).toEqual(['/b/']);
  });

  it('"de" is not looked for, and the values of the filters are those of the pages found', async () => {
    const i = index(site);
    const found = await findPages(i, 'tipo de cambio', {});
    expect(i.asked).not.toContain('"de"');
    expect(found.hits.map((h) => h.id)).toEqual(['/c/']);
    expect(found.values).toEqual({ Tema: ['Guerra'] });
  });

  it('the other spellings of a name are searched too, each page once', async () => {
    const found = await findPages(index(site), 'zelenskyy', {}, ['zelenski', 'zelensky', 'zelensk']);
    expect(found.hits.map((h) => h.id)).toEqual(['/d/', '/e/']);
  });
});

describe('what the page shows', () => {
  it('the address keeps the words and the filters', () => {
    const state = { q: 'Ormuz', chosen: { topic: 'Economía & más', period: '2026' }, sort: 'relevance' as const };
    const url = stateUrl(state, '/es/search/');
    expect(readState(url.slice(url.indexOf('?')))).toEqual(state);
    expect(stateUrl({ q: ' ', chosen: {}, sort: 'relevance' }, '/es/search/')).toBe('/es/search/');
    expect(readState('?q=x&utm_source=y')).toEqual({ q: 'x', chosen: {}, sort: 'relevance' });
    expect(stateUrl({ q: 'x', chosen: {}, sort: 'newest' }, '/search/')).toBe('/search/?q=x&sort=newest');
  });

  it('newest first puts dated pages ahead, latest day first', () => {
    expect(newestFirst([{ day: '2026-12-01' }, {}, { day: '2026-12-20' }, { day: '2026-12-20' }]).map((r) => r.day ?? '')).toEqual(['2026-12-20', '2026-12-20', '2026-12-01', '']);
  });

  it('an excerpt is text: no HTML of a page is written into ours', () => {
    expect(excerptParts('a &lt;img onerror&gt; <mark>b &amp; c</mark> <i>d</i>')).toEqual([{ text: 'a <img onerror> ' }, { text: 'b & c', found: true }, { text: ' d' }]);
  });

  it('says what each address is of', () => {
    const topics = new Set(['gaza-war']);
    expect(pageKind('/es/gaza-war/events/2026-12-19-x/', '/', topics)).toEqual({ kind: 'event', topic: 'gaza-war', day: '2026-12-19' });
    expect(pageKind('/wb/gaza-war/', '/wb/', topics)).toEqual({ kind: 'topic', topic: 'gaza-war' });
    expect(pageKind('/es/entity/Q30/', '/', topics)).toEqual({ kind: 'entity' });
    expect(pageKind('/es/hoy/2026-12-24/', '/', topics)).toEqual({ kind: 'edition', day: '2026-12-24' });
    expect(pageKind('/es/methodology/', '/', topics)).toEqual({ kind: 'page' });
  });

  it('of an edition, the story that says it', () => {
    const d = { url: '/es/hoy/2026-12-24/', excerpt: 'x', meta: { title: 'Jueves' }, sub_results: [{ title: 'Jueves', url: '/es/hoy/2026-12-24/', excerpt: '<mark>x</mark>' }, { title: 'Deslave en Perú', url: '/es/hoy/2026-12-24/#story-5', excerpt: '<mark>deslave</mark>' }] };
    expect(shownPage(d, { kind: 'edition' }).title).toBe('Deslave en Perú');
    expect(shownPage(d, { kind: 'page' }).title).toBe('Jueves');
  });

  it('of a topic, the figure asked for, where the page has it', () => {
    const d = { url: '/es/markets/', excerpt: 'x', meta: { title: 'Mercados' }, sub_results: [{ title: 'Bitcoin', url: '/es/markets/#sec-econ-bitcoin', excerpt: '<mark>Bitcoin</mark> US$48,029' }] };
    expect(shownPage(d, { kind: 'topic' })).toMatchObject({ title: 'Mercados: Bitcoin', url: '/es/markets/#sec-econ-bitcoin' });
    expect(shownPage({ ...d, sub_results: [{ ...d.sub_results[0], excerpt: 'el <mark>oro</mark>' }] }, { kind: 'topic' }).url).toBe('/es/markets/');
  });

  it('leaves out a page that only has a word cut like the one asked for', () => {
    const page = (content: string) => ({ content, excerpt: '', meta: { title: '' } });
    expect(saysIt('cáncer', page('Los cancilleres de Arabia Saudita y Turquía'))).toBe(false);
    expect(['Cáncer de mama', 'dos cánceres'].map((t) => saysIt('cancer', page(t)))).toEqual([true, true]);
    expect(saysIt('muertos en Gaza', page('la muerte de un bebé en Gaza'))).toBe(true);
    expect(saysIt('deportados', page('nuevas deportaciones'))).toBe(true);
    expect(saysIt('leyes', page('la ley pasó'))).toBe(true);
    expect(saysIt('ICE Chicago', page('than ICE vehicles'))).toBe(false);
    expect(saysIt('x', { excerpt: '', meta: {} })).toBe(true);
  });
});
