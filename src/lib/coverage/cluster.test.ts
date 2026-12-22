import { describe, expect, it } from 'vitest';
import { buildCoverage, buildPool, finishItems, isMultiStory, mergeStored, quotedConflict, urlKey, type CoverageItem, type HeadlineInput, type OutletResolver } from './cluster';
import { cleanHeadline, guessLang, syndicationKey, tokens } from './text';

const resolve: OutletResolver = (i) => {
  const tail = i.title?.match(/ - ([^-]+)$/)?.[1];
  let host = 'unknown';
  try { host = new URL(i.url ?? '').hostname.replace(/^www\./, ''); } catch { /* none */ }
  const name = tail ?? i.name ?? host;
  return { key: name.toLowerCase(), name, tier: 2, country: null, lang: null };
};

const h = (title: string, url: string, at: string, trackers: string[] = ['t']): HeadlineInput => ({ title, url, seenAt: at, publishedAt: at, trackers });

// A pool big enough for "gaza", "israel", "strike" to be common words.
const filler: HeadlineInput[] = Array.from({ length: 400 }, (_, n) => h(`Israel Gaza strike report number ${n} ${['alpha', 'beta', 'gamma', 'delta'][n % 4]}`, `https://f.example/${n}`, '2026-12-10T10:00:00Z', ['other']));

describe('text helpers', () => {
  it('cleans feed wrapping but keeps the outlet words', () => {
    expect(cleanHeadline('Trump signs stopgap bill to avert shutdown - Associated Press')).toBe('Trump signs stopgap bill to avert shutdown');
    expect(cleanHeadline('SpaceX reports small fire at Starbase reut.rs/4APoelW')).toBe('SpaceX reports small fire at Starbase');
    expect(cleanHeadline('BREAKING: Quake hits Taiwan #news')).toBe('Quake hits Taiwan');
    expect(cleanHeadline('Kyiv attacks Crimea&apos;s Kerch Bridge')).toBe("Kyiv attacks Crimea's Kerch Bridge");
  });
  it('folds diacritics, drops stopwords and years, keeps figures', () => {
    expect(tokens('Colombia rompe relaciones diplomáticas con Cuba en 2026: 21 muertos')).toEqual(['colombia', 'rompe', 'relacion', 'diplomatic', 'cuba', '21', 'muert']);
  });
  it('guesses the language from function words, null when unsure', () => {
    expect(guessLang('Los ataques de la madrugada dejaron muertos en la capital')).toBe('es');
    expect(guessLang('Trump Kim summit')).toBeNull();
  });
  it('gives the same syndication key to the same wire headline', () => {
    expect(syndicationKey('Quake kills 12 in Peru - Reuters')).toBe(syndicationKey('Quake kills 12 in Peru — The Hindu'.replace(' — ', ' - ')));
  });
});

describe('buildPool', () => {
  it('dedupes by URL key and unions the routed trackers', () => {
    const pool = buildPool([h('A story here', 'https://www.x.com/a?utm=1', '2026-12-10T10:00:00Z', ['a']), h('A story here', 'https://x.com/a', '2026-12-10T11:00:00Z', ['b'])]);
    expect(pool.headlines).toHaveLength(1);
    expect(pool.headlines[0].trackers.sort()).toEqual(['a', 'b']);
    expect(urlKey('https://m.x.com/A/')).toBe('x.com/a');
  });
});

describe('buildCoverage', () => {
  const event = { tracker: 't', id: 'quake', date: '2026-12-10', title: 'Magnitude 7.1 earthquake strikes southern Peru, killing 21', sources: [{ url: 'https://www.reuters.com/world/peru-quake', name: 'Reuters', tier: 2 }] };

  it('links the cited article and similar headlines, not generic ones', () => {
    const pool = buildPool([
      ...filler,
      h('Earthquake of magnitude 7.1 strikes southern Peru - Reuters', 'https://www.reuters.com/world/peru-quake', '2026-12-10T08:00:00Z'),
      h('Peru earthquake: 21 killed as 7.1 tremor strikes south - BBC', 'https://news.google.com/rss/articles/bbc1', '2026-12-10T09:00:00Z'),
      h('Israel Gaza strike report number 999 alpha', 'https://f.example/x', '2026-12-10T09:00:00Z'),
    ]);
    const [s] = buildCoverage([event], pool, { resolve });
    const names = s.items.map((i) => i.name).sort();
    expect(names).toEqual(['BBC', 'Reuters']);
    expect(s.items.find((i) => i.name === 'Reuters')!.match).toBe('cited');
    expect(s.items.find((i) => i.name === 'BBC')!.match).toBe('headline');
  });

  it('holds headlines the scan did not route to the tracker to a higher bar', () => {
    const weak = h('Peru earthquake damages roads in south - El Comercio', 'https://e.example/1', '2026-12-10T09:00:00Z', []);
    const pool = buildPool([...filler, weak]);
    expect(buildCoverage([event], pool, { resolve })[0].items.some((i) => i.name === 'El Comercio')).toBe(false);
    const routed = buildPool([...filler, { ...weak, trackers: ['t'] }]);
    const items = buildCoverage([{ ...event, title: 'Peru earthquake damages roads in the south' }], routed, { resolve })[0].items;
    expect(items.some((i) => i.name === 'El Comercio')).toBe(true);
  });

  it('needs a high score for a headline days after the event (a later step)', () => {
    const later = h('Peru earthquake 7.1 strikes south: second day of rescue - AP', 'https://ap.example/2', '2026-12-13T09:00:00Z');
    const pool = buildPool([...filler, later]);
    expect(buildCoverage([event], pool, { resolve })[0].items.some((i) => i.name === 'AP')).toBe(false);
  });

  it('gives a headline to the one event of the tracker it matches best', () => {
    const hl = h('Peru earthquake 7.1 kills 21 in south - CNN', 'https://cnn.example/1', '2026-12-10T09:00:00Z');
    const other = { ...event, id: 'aftershock', title: 'Aftershock of 5.0 rattles southern Peru earthquake zone', sources: [] };
    const out = buildCoverage([event, other], buildPool([...filler, hl]), { resolve });
    const holders = out.filter((s) => s.items.some((i) => i.name === 'CNN')).map((s) => s.eventId);
    expect(holders).toEqual(['quake']);
  });

  it('skips live blogs, long posts and quoted names that differ', () => {
    expect(isMultiStory({ title: 'Live: Peru earthquake latest', url: 'https://x.example/live/peru' })).toBe(true);
    expect(isMultiStory({ title: 'G20 summit live: leaders meet', url: 'https://x.example/a' })).toBe(true);
    expect(quotedConflict("'El Balak' arrested in Tecámac", '"El Apa" arrested by the Guard')).toBe(true);
    expect(quotedConflict("Houthis call port a 'legitimate target'", 'Houthis declare port "legitimate target"')).toBe(false);
  });
});

describe('finishItems and mergeStored', () => {
  const item = (o: Partial<CoverageItem>): CoverageItem => ({ outlet: 'x', name: 'X', url: 'https://x.example/1', headline: 'Quake kills twelve people in southern Peru', firstSeen: '2026-12-10T10:00:00Z', publishedAt: null, tier: 2, lang: 'en', country: null, match: 'headline', score: 0.7, ...o });
  it('keeps one item per outlet (citation first) and groups same wire text', () => {
    const r = finishItems([
      item({ outlet: 'a', name: 'A', url: 'https://a.example/1' }),
      item({ outlet: 'a', name: 'A', url: 'https://a.example/2', match: 'cited', headline: null, firstSeen: null }),
      item({ outlet: 'b', name: 'B', url: 'https://b.example/1', firstSeen: '2026-12-10T12:00:00Z' }),
    ]);
    expect(r.items).toHaveLength(2);
    const a = r.items.find((i) => i.outlet === 'a')!;
    expect(a.match).toBe('cited');
    expect(a.headline).toBe('Quake kills twelve people in southern Peru');
    expect(r.items.every((i) => i.syndicate)).toBe(true);
    expect(r.updatedAt).toBe('2026-12-10T12:00:00Z');
  });
  it('keeps stored headline items that aged out of the logs, drops ones the rules no longer match', () => {
    const fresh = { tracker: 't', eventId: 'e', date: '2026-12-10', updatedAt: null, items: [item({ outlet: 'a', url: 'https://a.example/1' })] };
    const stored = { ...fresh, items: [item({ outlet: 'old', url: 'https://old.example/1' }), item({ outlet: 'gone', url: 'https://still.example/1' })] };
    const merged = mergeStored(fresh, stored, new Set(['still.example/1']));
    expect(merged.items.map((i) => i.outlet).sort()).toEqual(['a', 'old']);
  });
});
