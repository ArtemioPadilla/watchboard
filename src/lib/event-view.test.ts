import { describe, expect, it } from 'vitest';
import { citation, claimKind, placeView, sourceNote, sourcing, topicPath } from './event-view';

const src = (name: string, url: string | undefined, tier: 1 | 2 | 3 | 4) => ({ name, url, tier });

describe('how well sourced an event is', () => {
  it('says when it rests on one source', () => {
    const s = sourcing([src('Reuters', 'https://www.reuters.com/world/a', 2)], 'en');
    expect(s.kind).toBe('one');
    expect(s.sentence).toBe('This rests on a single source: Reuters (tier 2, major outlet). No second one is cited.');
    expect(sourcing([src('Reuters', 'https://www.reuters.com/world/a', 2)], 'es').sentence).toBe('Esto descansa en una sola fuente: Reuters (nivel 2, medio principal). No se cita una segunda.');
  });
  it('counts publishers, not links: two pages of one outlet are one voice', () => {
    expect(sourcing([src('Reuters', 'https://www.reuters.com/a', 2), src('Reuters', 'https://www.reuters.com/b', 2)], 'en').kind).toBe('one');
    // Its own Bluesky account is the outlet.
    expect(sourcing([src('Reuters (Bluesky)', 'https://bsky.app/profile/reuters.com/post/1', 2), src('Reuters', 'https://www.reuters.com/b', 2)], 'en').publishers).toHaveLength(1);
    const two = sourcing([src('The Guardian', 'https://www.theguardian.com/a', 2), src('Reuters', 'https://www.reuters.com/b', 2)], 'en');
    expect(two.sentence).toBe('2 independent publishers are cited: The Guardian and Reuters.');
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
    expect(claimKind({ eventConfidence: 'official_claim' }, 'es')).toContain('autoridad');
    expect(claimKind({ eventConfidence: 'disputed' }, 'en')).toContain('different accounts');
    expect(claimKind({ eventConfidence: 'verified' }, 'en')).toBeUndefined();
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
