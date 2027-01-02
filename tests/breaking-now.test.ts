import { describe, expect, it } from 'vitest';
import type { AlertEntry } from '../src/lib/alerts-file';
import { breakingFeed } from '../scripts/lib/breaking-feed';
import { age, rowsFor, type BreakingItem } from '../src/lib/breaking-live';

const NOW = new Date('2027-01-01T23:50:00Z');
const alert = (title: string, over: Partial<AlertEntry> = {}): AlertEntry => ({
  id: title, timestamp: '2027-01-01T23:31:00Z', tracker: 'iran-conflict', title, url: `https://www.reuters.com/${title.length}`, source: 'reuters',
  sourceTier: 2, score: 0.95, severity: 'high', decision: 'update', feedOrigin: 'rss', scanType: 'light', ...over,
});
const name = (slug: string) => ({ en: slug, es: `tema ${slug}` });
const STRIKES = 'US and Israel launch strikes on Iran, explosions in Tehran';

describe('what the block shows', () => {
  it('one headline per topic, in Spanish for a Spanish page when there is one', () => {
    const f = breakingFeed([
      alert(STRIKES),
      alert('EE.UU. e Israel lanzan nuevos ataques contra Irán con explosiones en Teherán', { url: 'https://www.bbc.com/mundo/1', source: 'bbc-mundo' }),
      alert('Earthquake kills 40 in Peru', { tracker: 'peru' }),
    ], new Map(), name, NOW);
    expect(f.en.map((i) => i.title)).toEqual([STRIKES, 'Earthquake kills 40 in Peru']);
    expect(f.es.map((i) => i.lang)).toEqual(['es', 'en']);
  });
  it('leaves out weak sources, mild alerts, old ones, pieces on the news and the same news in a second topic', () => {
    const f = breakingFeed([
      alert(STRIKES),
      alert(`${STRIKES} overnight`, { tracker: 'israel' }),
      alert('Explosions in Isfahan kill 9', { tracker: 'a', url: 'https://t.me/disclosetv/1', source: 'tg:disclosetv', sourceTier: 3 }),
      alert('Bombing kills 12 in Lahore', { tracker: 'b', severity: 'elevated' }),
      alert('Bombing kills 12 in Quito', { tracker: 'c', timestamp: '2027-01-01T12:00:00Z' }),
      alert("CNN's Patrick Oppmann takes an up-close look at the base that was attacked", { tracker: 'd' }),
    ], new Map(), name, NOW);
    expect(f.en.map((i) => i.tracker)).toEqual(['iran-conflict']);
  });
  it('takes a story of no topic that five outlets tell, with our page on it when there is one', () => {
    const c = (title: string, url: string, source: string) => ({ title, url, source, timestamp: '2027-01-01T22:00:00Z', matchedTracker: null, feedOrigin: 'rss', sourceTier: 2 }) as never;
    const talk = [{ outlets: 5, since: '2027-01-01T22:00:00Z', items: [c('Trump signs law to ban Chinese cars', 'https://www.reuters.com/9', 'reuters'), c('Trump cierra el mercado estadounidense a los coches chinos', 'https://elpais.com/9', 'elpais-america')] }];
    const f = breakingFeed([], new Map(), name, NOW, talk, () => '/united-states/events/2026-12-30-x/');
    expect(f.en).toEqual([expect.objectContaining({ title: 'Trump signs law to ban Chinese cars', eventPath: '/united-states/events/2026-12-30-x/' })]);
    expect(f.es[0].lang).toBe('es');
    expect(f.es[0].tracker).toBeUndefined();
    expect(breakingFeed([], new Map(), name, NOW, [{ ...talk[0], since: '2027-01-01T12:00:00Z' }]).en).toEqual([]);
  });
  it('puts first what most outlets tell', () => {
    const quake = alert('Earthquake kills 40 in Peru', { tracker: 'peru', timestamp: '2027-01-01T23:45:00Z' });
    const big = alert(STRIKES);
    expect(breakingFeed([quake, big], new Map([[big.url, 11]]), name, NOW).en[0].title).toBe(STRIKES);
  });
});

// What the browser draws is in e2e/breaking-now.spec.ts.
describe('the rows of a page', () => {
  const item: BreakingItem = { title: STRIKES, lang: 'en', url: 'https://www.reuters.com/1', source: 'Reuters', at: '2027-01-01T23:31:00Z', tracker: 'iran-conflict', topic: { en: 'Iran war' } };
  const now = NOW.getTime();
  it('are recent by the clock of who reads, and only real links', () => {
    expect(rowsFor({ en: [item], es: [] }, 'fr', now)).toEqual([item]);
    expect(rowsFor({ en: [item], es: [] }, 'en', now + 7 * 3_600_000)).toEqual([]);
    expect(rowsFor({ en: [{ ...item, url: 'javascript:alert(1)' }], es: [] }, 'en', now)).toEqual([]);
    expect(rowsFor(undefined, 'en', now)).toEqual([]);
  });
  it('say how long ago', () => {
    expect(age(item.at, now, 'es')).toBe('hace 19 minutos');
    expect(age(item.at, now + 2 * 3_600_000, 'en')).toBe('2 hours ago');
  });
});
