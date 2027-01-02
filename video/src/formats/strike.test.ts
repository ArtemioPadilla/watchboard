import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FeatureCollection } from 'geojson';
import { describe, expect, it } from 'vitest';
import { contextBottom, headlineBottom, headlineLines, pinFade } from './beats';
import type { StoryContext } from './context';
import { briefStory } from './judge';
import { namesAttacker, strikeStated } from './strike';

const C = (country: string) => ({ name: country, country });

describe('who struck, by the words of the event', () => {
  it.each([
    ['Pakistani airstrikes on civilian homes in eastern Afghanistan kill at least 12, Afghan officials say', 'Pakistan', 'Afghanistan'],
    ['He said another airstrike wounded a woman and two men, and blamed Saudi Arabia for both strikes.', 'Saudi Arabia', 'Yemen'],
    ['Houthis say Saudi strikes killed 10 people in Sanaa, Euronews reports', 'Saudi Arabia', 'Yemen'],
    ['Saudi-led coalition strikes Houthi supply sites in Taiz as WFP warns of possible famine', 'Saudi Arabia', 'Yemen'],
    ['Saudi Arabia intercepts Houthi cruise missile fired toward Riyadh', 'Yemen', 'Saudi Arabia'],
    ['Russia strikes Kyiv with ballistic missiles ahead of Christmas truce', 'Russia', 'Ukraine'],
    ['US drone strike on a car near Nasiriyah in southern Iraq reportedly kills four, including two Iranians', 'United States of America', 'Iraq'],
    ['Zaporizhzhia apartment block struck by two Russian drones', 'Russia', 'Ukraine'],
    ['Zelensky approves new Ukrainian long-range strikes inside Russia', 'Ukraine', 'Russia'],
  ])('%s', (title, from, to) => {
    expect(namesAttacker(title, C(from))).toBe(true);
    expect(namesAttacker(title, C(to))).toBe(false);
  });
  it('names nobody when the text does not say', () => {
    expect(namesAttacker('Tanker struck by two unidentified projectiles off Iraq\'s coast, UKMTO says', C('Iraq'))).toBe(false);
    expect(namesAttacker('US strikes a trade deal with China', C('United States of America'))).toBe(false);
    expect(namesAttacker('Ukraine hit by the largest attack of the year', C('Ukraine'))).toBe(false);
    expect(namesAttacker('He told us strikes would resume', C('United States of America'))).toBe(false);
  });
  it('draws nothing inside one country, nor toward a place no text names', () => {
    const t = ['Russian strikes kill 25 in Zaporizhzhia'];
    expect(strikeStated(t, C('Russia'), { name: 'Kursk', country: 'Russia' })).toBe(false);
    expect(strikeStated(t, C('Russia'), C('Poland'))).toBe(false);
    expect(strikeStated(t, C('Russia'), { name: 'Zaporizhzhia', country: 'Ukraine' })).toBe(true);
  });
});

describe("the brief's arrow", () => {
  const world = JSON.parse(readFileSync(join(__dirname, '../../../public/geo/countries-110m.json'), 'utf8')) as FeatureCollection;
  const at = (id: string, name: string, lon: number, lat: number) => ({ id, name, lon, lat, kind: 'country' as const, own: false });
  const story = (title: string, place: ReturnType<typeof at>, other: ReturnType<typeof at>): StoryContext => ({
    slug: 's', tracker: 'T', trackerName: 'T', eventId: 'e', eventDate: '2026-12-23', title, detail: '', sources: [{ name: 'AP', tier: 2, url: 'https://apnews.com/x' }],
    publishers: 2, bestTier: 2, place, focus: place.name, places: [other], kpis: [], elsewhere: [], earlier: [],
  }) as unknown as StoryContext;
  const entry = (kind: 'strike' | 'link') => ({ eventId: 'e', headline: 'Airstrikes kill at least 12', say: 'Officials say airstrikes killed at least 12 people.', link: { placeId: 'p1', kind } });
  const afg = at('p0', 'Afghanistan', 67.7, 33.9);
  const pak = at('p1', 'Pakistan', 70, 30);
  it('comes from the attacker and lands where it happened (it was drawn the other way until 2026-12-24)', () => {
    const [arc] = briefStory(story('Pakistani airstrikes in eastern Afghanistan kill at least 12', afg, pak), entry('strike'), world).arcs;
    expect([arc.from.name, arc.to.name]).toEqual(['Pakistan', 'Afghanistan']);
  });
  it('is left out when the event does not say who struck; a link needs no attacker', () => {
    const s = story('Airstrikes in eastern Afghanistan kill at least 12', afg, pak);
    expect(briefStory(s, entry('strike'), world).arcs).toEqual([]);
    expect(briefStory(s, entry('link'), world).arcs).toHaveLength(1);
  });
});

// The lines Chromium breaks each headline into, at its size and width.
describe('the lines of a headline', () => {
  it.each([
    // 73 characters: by their count, three lines; its long words take four, and the context line was drawn over the last one.
    ['SpaceX coloca en la plataforma su primer propulsor Super Heavy en Florida', 4],
    ['SpaceX puts its first Florida Super Heavy booster on the pad', 3],
    ['NASA begins rolling the Artemis III moon rocket to the launch pad', 3],
  ])('%s', (headline, lines) => expect(headlineLines(headline)).toBe(lines));
});

describe('pins and the text around them', () => {
  it('are gone before they touch the headline, its context line or the card', () => {
    const headline = 'Pakistani airstrikes kill at least 12 in eastern Afghanistan';
    const top = contextBottom(headline, 'Pakistan had blamed Afghanistan for the December 4 Reko Diq mine attack.');
    expect(top).toBeGreaterThan(headlineBottom(headline) + 100);
    expect(pinFade(top + 10, top, 1122)).toBe(0);
    expect(pinFade(top + 100, top, 1122)).toBe(1);
    expect(pinFade(1118, top, 1138)).toBe(0);
    expect(pinFade(1085, top, 1138)).toBe(1);
  });
});
