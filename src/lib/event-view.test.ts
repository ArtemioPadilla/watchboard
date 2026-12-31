import { describe, expect, it } from 'vitest';
import { citation, claimKind, dateNote, otherOutlets, placeView, sourceNote, sourceWord, sourcing, topicPath } from './event-view';

const src = (name: string, url: string | undefined, tier: 1 | 2 | 3 | 4) => ({ name, url, tier });

describe('how well sourced an event is', () => {
  it('says when it rests on one source', () => {
    const s = sourcing([src('Reuters', 'https://www.reuters.com/world/a', 2)], 'en');
    expect(s.kind).toBe('one');
    expect(s.sentence).toBe('Only one source is cited: Reuters (tier 2, major outlet).');
    expect(sourcing([src('Reuters', 'https://www.reuters.com/world/a', 2)], 'es').sentence).toBe('Solo se cita una fuente: Reuters (nivel 2, medio importante).');
  });
  it('counts publishers, not links: two pages of one outlet are one voice', () => {
    expect(sourcing([src('Reuters', 'https://www.reuters.com/a', 2), src('Reuters', 'https://www.reuters.com/b', 2)], 'en').kind).toBe('one');
    // Its own Bluesky account is the outlet.
    expect(sourcing([src('Reuters (Bluesky)', 'https://bsky.app/profile/reuters.com/post/1', 2), src('Reuters', 'https://www.reuters.com/b', 2)], 'en').publishers).toHaveLength(1);
    const two = sourcing([src('The Guardian', 'https://www.theguardian.com/a', 2), src('Reuters', 'https://www.reuters.com/b', 2)], 'en');
    expect(two.sentence).toBe('2 independent publishers are cited: The Guardian and Reuters.');
  });
  it('says "and" once when more are left out', () => {
    const five = ['AP|apnews.com', 'BBC|bbc.com', 'CNN|cnn.com', 'France 24|france24.com', 'Reuters|reuters.com'].map((x) => { const [n, h] = x.split('|'); return src(n, `https://www.${h}/a`, 2); });
    expect(sourcing(five, 'es').sentence).toBe('Se citan 5 fuentes independientes: AP, BBC, CNN, France 24 y 1 más.');
    expect(sourcing(five, 'en').sentence).toBe('5 independent publishers are cited: AP, BBC, CNN, France 24, and 1 more.');
  });
  it('two outlets printing one agency story are that agency', () => {
    expect(sourcing([src('Arab News (AFP)', 'https://www.arabnews.com/a', 2), src('AFP (Bluesky)', 'https://bsky.app/profile/afp.com/post/1', 2)], 'en').kind).toBe('one');
  });
  it('a post or an aggregator beside an outlet does not make two', () => {
    const s = sourcing([src('Reuters', 'https://www.reuters.com/a', 2), src('A channel', 'https://t.me/somechannel/1', 4)], 'en');
    expect(s.kind).toBe('one');
    expect(s.sentence).toContain('One publisher stands behind this: Reuters');
  });
  it('says plainly when all it has is a post, and when it has nothing', () => {
    const weak = sourcing([src('A channel', 'https://t.me/somechannel/1', 4)], 'en');
    expect(weak.kind).toBe('weak');
    expect(weak.sentence).toContain('unconfirmed');
    expect(sourcing([], 'es').sentence).toBe('Este evento no tiene ninguna fuente registrada.');
  });
  it('tells an official claim and a disputed one from a confirmed fact', () => {
    // The mark is also set for one outlet's report: it names no authority.
    expect(claimKind({ eventConfidence: 'official_claim' }, 'es')).toBe('Es lo que dice la fuente citada, no algo confirmado de forma independiente.');
    expect(claimKind({ eventConfidence: 'disputed' }, 'en')).toContain('different accounts');
    expect(claimKind({ eventConfidence: 'verified' }, 'en')).toBeUndefined();
  });
});

describe('who a source is', () => {
  const gn = 'https://news.google.com/rss/articles/CBMi1';
  it('a newspaper is not an institution, and a state outlet says whose', () => {
    expect(sourceWord(src('La Crónica de Hoy', 'https://www.cronica.com.mx/a', 3), 'es')).toBe('otro medio');
    expect(sourceWord(src('ISW', 'https://understandingwar.org/a', 3), 'es')).toBe('centro de estudios u ONG');
    expect(sourceWord(src('Ukrinform', 'https://www.ukrinform.net/a', 2), 'en')).toBe('state outlet (Ukraine)');
    expect(sourceWord(src('Al Jazeera', 'https://www.aljazeera.com/a', 2), 'es')).toBe('medio financiado por el gobierno (Catar)');
  });
  it('does not call a government\'s agency independent of what that government says', () => {
    const cited = [src('Ukrinform', 'https://www.ukrinform.net/a', 2), src('Kyiv Independent', 'https://kyivindependent.com/a', 2)];
    const s = sourcing(cited, 'en', 'Zelensky says a missile hit its target');
    expect(s.kind).toBe('one');
    expect(s.sentence).toContain('One publisher stands behind this: Kyiv Independent (tier 2). Ukrinform belongs to or is paid by a government this is about');
    expect(sourcing(cited, 'en', 'Flood in Peru').kind).toBe('several');
  });
  it('another outlet is another outlet: ABC News twice is none', () => {
    const cited = [src('ABC News (via Google News)', gn, 2)];
    expect(otherOutlets([{ name: 'ABC News', url: gn, via: 'Google News' }, { name: 'ABC News', url: 'https://abcnews.com/a' }], cited)).toBe(0);
    expect(otherOutlets([{ name: 'ABC News', url: 'https://abcnews.go.com/a' }, { name: 'STAT', url: 'https://www.statnews.com/a' }], cited)).toBe(1);
  });
  it('says the date is the report\'s when only an aggregator is cited', () => {
    expect(dateNote([src('UPI (via Google News)', gn, 2)], 'es')).toContain('día en que se publicó');
    expect(dateNote([src('UPI (via Google News)', gn, 2), src('UPI', 'https://www.upi.com/a', 2)], 'es')).toBeUndefined();
  });
});

describe('the note on the sources', () => {
  it('keeps what is about the claim and drops what is about the run', () => {
    const n = sourceNote('The toll comes from the regional governor. The host is not in the tier table.', 'en');
    expect(n).toEqual({ text: 'The toll comes from the regional governor.' });
  });
  it('says a page could not be opened in words for a reader', () => {
    const n = sourceNote('The article page could not be opened (HTTP 403).', 'es');
    expect(n.text).toBeUndefined();
    expect(n.unread).toBe('No pudimos abrir una de las páginas citadas: esa parte se basa en su titular o en su resumen.');
  });
  it('has nothing to add when there is no note', () => {
    expect(sourceNote('Two independent Tier-2 outlets report the ceremonies.', 'en')).toEqual({});
    expect(sourceNote('Two tier-2 reports; Israel has not confirmed it.', 'en').text).toContain('not confirmed');
    expect(sourceNote(undefined, 'en')).toEqual({});
    expect(sourceNote('Single source', 'en')).toEqual({});
  });
});

describe('where it happened', () => {
  const map = { center: { lat: 48.5, lon: 32 }, bounds: { latMin: 44, latMax: 53, lonMin: 22, lonMax: 41 }, country: 'UA' };
  const opts = { slug: 'ukraine-war', day: '2026-12-20', locale: 'es' as const, basePath: '/' };
  it('marks the place over the map of the topic, and links to the map there on that day', () => {
    const kerch = placeView({ label: 'Kerch', lat: 45.31, lon: 36.51 }, map, opts)!;
    const kyiv = placeView({ label: 'Kyiv', lat: 50.45, lon: 30.52 }, map, opts)!;
    // Kerch is south-east of Kyiv.
    expect(kerch.picture!.left).toBeGreaterThan(kyiv.picture!.left);
    expect(kerch.picture!.top).toBeGreaterThan(kyiv.picture!.top);
    expect(kerch.picture!.src).toBe('/maps/ukraine-war-plain.svg');
    expect(kerch.href).toMatch(/^\/es\/ukraine-war\/\?.*#sec-map$/);
    expect(kerch.href).toContain('2026-12-20');
  });
  it('a place off that picture keeps its name and its link', () => {
    const dc = placeView({ label: 'Washington', lat: 38.9, lon: -77 }, map, opts)!;
    expect(dc.picture).toBeUndefined();
    expect(dc.href).toContain('lat=38.9');
    expect(placeView(undefined, map, opts)).toBeUndefined();
  });
});

describe('the citation', () => {
  it('names what, when, who says so and where it was read', () => {
    const sources = sourcing([src('Reuters', 'https://www.reuters.com/a', 2), src('BBC', 'https://www.bbc.co.uk/a', 2)], 'en');
    const c = { title: 'Rail traffic suspended', day: '2026-12-20', url: 'https://watchboard.dev/ukraine-war/events/x/', updated: '2026-12-21T08:00:00Z', sources };
    expect(citation({ ...c, locale: 'en' })).toBe('“Rail traffic suspended” (December 20, 2026). Watchboard, citing Reuters and BBC. Updated December 21, 2026. https://watchboard.dev/ukraine-war/events/x/');
    expect(citation({ ...c, locale: 'es' })).toBe('«Rail traffic suspended» (20 de diciembre de 2026). Watchboard, a partir de Reuters y BBC. Actualizado el 21 de diciembre de 2026. https://watchboard.dev/ukraine-war/events/x/');
  });
  it('a topic lives under its locale', () => {
    expect([topicPath('sudan', 'en', '/'), topicPath('sudan', 'es', '/')]).toEqual(['/sudan/', '/es/sudan/']);
  });
});

describe('sources without a page', () => {
  const named = (name: string, tier: number) => ({ name, tier }) as never;
  it('are said and never counted as publishers', () => {
    const s = sourcing([named('SEDENA', 1), named('Reuters', 2), { name: 'Al Jazeera', tier: 2, url: 'https://www.aljazeera.com/a' }], 'es');
    expect(s.kind).toBe('one');
    expect(s.publishers.map((p) => p.name)).toEqual(['Al Jazeera']);
    expect(s.sentence).toContain('También se nombran, sin enlace: SEDENA y Reuters.');
    const none = sourcing([named('SEDENA', 1), named('Reuters', 2)], 'en');
    expect(none.kind).toBe('unlinked');
    expect(none.sentence).toBe('Recorded as the source: SEDENA and Reuters. No page is linked, so it cannot be checked from here.');
  });
});
