import { describe, it, expect } from 'vitest';
import {
  buildKeywordIndex,
  buildKeywordIndices,
  countryFanout,
  hasSubstance,
  HIGH_THRESHOLD,
  MAX_COUNTRY_TRACKERS,
  MODERATE_THRESHOLD,
  routeCandidate,
  scoreCandidate,
  scoreCandidateDetailed,
} from './keyword-match';
import type { TrackerConfig } from './tracker-config';
import type { Candidate } from '../../scripts/hourly-types';

const mkTracker = (over: Partial<TrackerConfig> & { searchContext?: string; keywords?: string[] }): TrackerConfig => ({
  slug: 'iran-conflict', name: 'Iran Conflict', shortName: 'Iran', icon: '🇮🇷',
  status: 'active', domain: 'conflict', region: 'middle-east', sections: [],
  description: '',
  navSections: [],
  searchContext: 'Iran-US/Israel conflict over nuclear program',
  keywords: ['Iran', 'Tehran', 'Khamenei', 'IRGC'],
  ...over,
} as unknown as TrackerConfig);

const mkCandidate = (title: string, source = 'reuters'): Candidate => ({
  title, url: `https://x.com/${encodeURIComponent(title)}`, source,
  timestamp: new Date().toISOString(), matchedTracker: null, feedOrigin: 'rss',
  sourceTier: 2,
});

describe('keyword-match', () => {
  it('three or more specific keyword hits push tier-2 candidates over the post threshold', () => {
    const tr = mkTracker({});
    const idx = buildKeywordIndex(tr);
    const c = mkCandidate('Iran says it will respond to Israel strike on Tehran');
    const s = scoreCandidate(c, idx);
    expect(s).toBeGreaterThanOrEqual(0.85);
  });

  it('low score for unrelated headline', () => {
    const tr = mkTracker({});
    const idx = buildKeywordIndex(tr);
    const c = mkCandidate('Local bake sale raises money for school library');
    const s = scoreCandidate(c, idx);
    expect(s).toBeLessThan(0.3);
  });

  it('moderate score for partial / single-keyword hits — defers to heavy scan', () => {
    const tr = mkTracker({});
    const idx = buildKeywordIndex(tr);
    const c = mkCandidate('Tehran weather: hot and dry');
    const s = scoreCandidate(c, idx);
    expect(s).toBeGreaterThan(0.15);
    expect(s).toBeLessThan(0.85);
  });

  it('case insensitive and tolerant to punctuation', () => {
    const tr = mkTracker({});
    const idx = buildKeywordIndex(tr);
    const c = mkCandidate('TEHRAN: Khamenei addresses Iranian parliament about IRGC.');
    const detail = scoreCandidateDetailed(c, idx);
    expect(detail.specificHits).toBeGreaterThanOrEqual(3);
    // On topic, but an address to parliament is not an event: no alert.
    expect(detail.score).toBeLessThan(HIGH_THRESHOLD);
    const struck = scoreCandidateDetailed(mkCandidate('TEHRAN: Khamenei says IRGC struck targets.'), idx);
    expect(struck.score).toBeGreaterThanOrEqual(HIGH_THRESHOLD);
  });

  it('boosts higher source tiers', () => {
    const tr = mkTracker({});
    const idx = buildKeywordIndex(tr);
    const tier1 = { ...mkCandidate('Iran statement'), sourceTier: 1 as const };
    const tier3 = { ...mkCandidate('Iran statement'), sourceTier: 3 as const };
    expect(scoreCandidate(tier1, idx)).toBeGreaterThan(scoreCandidate(tier3, idx));
  });

  it('returns 0 when both keywords and searchContext are empty', () => {
    const tr = mkTracker({ keywords: [], searchContext: '' });
    const idx = buildKeywordIndex(tr);
    const c = mkCandidate('Anything at all');
    expect(scoreCandidate(c, idx)).toBe(0);
  });

  it('returns 0 (no tier floor) for headlines with zero keyword hits', () => {
    const tr = mkTracker({});
    const idx = buildKeywordIndex(tr);
    const c = { ...mkCandidate('Cooking recipes for the autumn season'), sourceTier: 2 as const };
    expect(scoreCandidate(c, idx)).toBe(0);
  });

  it('strips tokens that appear in too many trackers (corpus-aware)', () => {
    // 12 trackers all share the noise token "tracker"; only one mentions "starship"
    const trackers = Array.from({ length: 12 }, (_, i) => ({
      slug: `t${i}`,
      keywords: i === 0 ? ['Starship', 'tracker'] : ['tracker'],
      searchContext: 'tracker',
    }));
    const map = buildKeywordIndices(trackers);
    const idx = map.get('t0')!;
    expect(idx.tokens.has('starship')).toBe(true);
    expect(idx.tokens.has('tracker')).toBe(false); // df 12/12 → stripped
    const c = mkCandidate('Starship breaks altitude record', 'reuters');
    const detail = scoreCandidateDetailed(c, idx, map);
    expect(detail.specificHits).toBe(1);
  });

  it('multi-word phrase shorter than three tokens does not trigger the phrase bonus', () => {
    const tr = mkTracker({ keywords: ['United States'], searchContext: '' });
    const idx = buildKeywordIndex(tr);
    expect(idx.phrases).toHaveLength(0); // 2-word geographic tag is not a phrase
    const c = mkCandidate('Britain visits the United States today');
    const detail = scoreCandidateDetailed(c, idx);
    expect(detail.phraseHits).toBe(0);
  });

  it('long phrase from searchContext counts as a phrase hit', () => {
    const tr = mkTracker({
      keywords: [],
      searchContext: 'Korea democracy under scrutiny since impeachment',
    });
    const idx = buildKeywordIndex(tr);
    expect(idx.phrases.length).toBeGreaterThan(0);
    const c = mkCandidate('Korea democracy under scrutiny since impeachment crisis deepens');
    const detail = scoreCandidateDetailed(c, idx);
    expect(detail.phraseHits).toBeGreaterThanOrEqual(1);
  });
});

describe('entity anchors, events and features (P-11)', () => {
  // A small corpus, big enough for document frequency to apply.
  const corpus = buildKeywordIndices([
    { slug: 'mh17-shootdown', keywords: ['mh17', 'donbas', 'buk', 'malaysia-airlines', 'MH17 Shootdown Tracker'],
      searchContext: 'MH17 Malaysia Airlines Flight 17 shootdown investigation' },
    { slug: 'venezuela', keywords: ['oil', 'sanctions', 'bolivarian', 'Venezuela Intelligence Dashboard'] },
    { slug: 'pena-nieto-presidency', keywords: ['Peña Nieto', 'PRI', 'Ayotzinapa', 'Enrique Peña Nieto Presidency'] },
    { slug: 'paraguay-pena-impeachment', keywords: ['paraguay', 'santiago-pena', 'ueno-bank', 'Paraguay: Peña Impeachment'] },
    { slug: 'europe-climate-crisis-2026', keywords: ['wildfires', 'drought', 'Spain', 'France', 'Portugal', 'Italy'] },
    { slug: 'gaza-war', keywords: ['Gaza', 'Hamas', 'IDF', 'Gaza War Tracker'] },
    { slug: 'pope-leo-health-crisis', keywords: ['pope', 'vatican', 'lung-cancer', 'pope-leo', 'Pope Leo Health Crisis'] },
    { slug: 'ice-history', keywords: ['ICE', 'DHS', 'deportation', 'ICE History Tracker'] },
  ]);
  const at = (title: string, slug: string, sourceTier: 1 | 2 | 3 = 2) =>
    scoreCandidateDetailed({ ...mkCandidate(title), sourceTier }, corpus.get(slug)!, corpus);
  const routeOf = (title: string) => routeCandidate(mkCandidate(title), corpus);

  it('a sibling code is a different entity: MH370 is not MH17', () => {
    const t = 'Search for Malaysia Airlines flight MH370 resumes';
    expect(at(t, 'mh17-shootdown').score).toBe(0);
    expect(routeOf(t).tracker).not.toBe('mh17-shootdown');
    // The tracker's own code still counts.
    expect(at('Dutch court rules on MH17 Malaysia Airlines flight', 'mh17-shootdown').score).toBeGreaterThan(0.5);
  });

  it('a slug word named as a proper noun is an anchor, demonyms included', () => {
    expect(at('Trump has ordered airstrikes on sites in Venezuela', 'venezuela').anchorHits).toBe(1);
    expect(at('US says it captured Venezuelan president', 'venezuela').anchorHits).toBe(1);
    // Generic slug words are never anchors, and lowercase words are not proper nouns.
    expect(corpus.get('pope-leo-health-crisis')!.anchors.has('health')).toBe(false);
    expect(at('three-letter ice is not ICE', 'ice-history').anchorHits).toBe(1);
    expect(at('thin ice on the lake', 'ice-history').anchorHits).toBe(0);
  });

  it('an anchor plus an event reaches the queue, not an alert', () => {
    const r = routeOf('Trump has ordered airstrikes on sites in Venezuela');
    expect(r).toMatchObject({ decision: 'queue', tracker: 'venezuela' });
    // A single anchor with nothing else is not evidence.
    expect(routeOf('Venezuela on my mind').decision).toBe('discard');
  });

  it('diacritics fold and the tracker named twice wins a saturated tie', () => {
    const t = "Paraguay's Senate impeaches President Santiago Peña after Ueno bank collapse";
    const r = routeOf(t);
    expect(r).toMatchObject({ decision: 'alert', tracker: 'paraguay-pena-impeachment' });
    expect(at(t, 'paraguay-pena-impeachment').score).toBeGreaterThan(at(t, 'pena-nieto-presidency').score);
  });

  it('country names alone are geography, not subject', () => {
    const d = at('Portugal draw Netherlands in Nations League, Spain meet France', 'europe-climate-crisis-2026');
    expect(d.specificHits).toBe(0);
    expect(hasSubstance(d)).toBe(false);
    // With a topical word they still count.
    expect(at('Drought and wildfires spread across Spain and Portugal', 'europe-climate-crisis-2026').specificHits).toBe(4);
  });

  it('no event word, no alert — however many names match', () => {
    const quiet = at('Pope Leo XIV thanks the faithful at the Vatican', 'pope-leo-health-crisis', 1);
    expect(quiet.event).toBe(false);
    expect(quiet.score).toBeLessThan(HIGH_THRESHOLD);
    expect(quiet.score).toBeGreaterThanOrEqual(MODERATE_THRESHOLD);
    const news = at('Pope Leo diagnosed with lung cancer, Vatican says', 'pope-leo-health-crisis');
    expect(news.score).toBeGreaterThanOrEqual(HIGH_THRESHOLD);
  });

  it('explainers, video and question headlines never alert', () => {
    for (const title of [
      'What we know about the Israeli strike that killed Hamas commanders in Gaza',
      'Watch: Israeli strike kills Hamas commander in Gaza',
      'Analysis: Israel kills Hamas commander in Gaza',
      'Did Israel kill the Hamas commander in Gaza?',
      'Live updates: Israel strikes Hamas in Gaza',
    ]) {
      const d = at(title, 'gaza-war', 1);
      expect(d.feature, title).toBe(true);
      expect(d.score, title).toBeLessThan(HIGH_THRESHOLD);
    }
    expect(at('Israel kills Hamas commander in strike on Gaza camp', 'gaza-war').score).toBeGreaterThanOrEqual(HIGH_THRESHOLD);
  });

  it('a tier-3 source at full match still reaches the alert threshold', () => {
    expect(at('Israel kills Hamas commander in strike on Gaza camp, IDF says', 'gaza-war', 3).score).toBeGreaterThanOrEqual(0.85);
  });
});

describe('hasSubstance with anchors', () => {
  it('counts an anchor only with corroboration', () => {
    expect(hasSubstance({ specificHits: 0, phraseHits: 0, anchorHits: 1 })).toBe(false);
    expect(hasSubstance({ specificHits: 0, phraseHits: 0, anchorHits: 1, event: true })).toBe(true);
    expect(hasSubstance({ specificHits: 1, phraseHits: 0, anchorHits: 1 })).toBe(true);
    expect(hasSubstance({ specificHits: 0, phraseHits: 0, anchorHits: 2 })).toBe(true);
  });
});


describe('entity anchors (ontology ON-11)', () => {
  // Three trackers that follow the Houthis (QH), one that also follows a
  // market index (QN), and a bystander. Keywords are kept apart from the
  // entity names so each rule is visible.
  const trackers = [
    { slug: 'yemen-conflict', keywords: ['Sanaa', 'Taiz'], focusEntities: ['QH'] },
    { slug: 'saudi-arabia', keywords: ['Aramco', 'Jeddah'], focusEntities: ['QH'] },
    { slug: 'mecca-defense-pact', keywords: ['pact', 'signatories'], focusEntities: ['QH'] },
    { slug: 'global-recession-risk', keywords: ['recession', 'stocks', 'tech'], focusEntities: ['QN'] },
    { slug: 'bystander', keywords: ['hedgehog'] },
  ];
  const idx = buildKeywordIndices(trackers);
  const houthis = [{ id: 'QH', surface: 'Houthis' }];

  it('without title entities the score is what it was', () => {
    const plain = buildKeywordIndices(trackers.map(({ focusEntities: _, ...t }) => t));
    const c = mkCandidate('Houthis strike oil tanker near Taiz');
    for (const slug of trackers.map((t) => t.slug)) {
      expect(scoreCandidateDetailed(c, idx.get(slug)!, idx), slug).toEqual(scoreCandidateDetailed(c, plain.get(slug)!, plain));
    }
  });

  it('an entity anchor plus an event word is substance; the entity is reported', () => {
    const d = scoreCandidateDetailed(mkCandidate('Houthis claim drone attack'), idx.get('saudi-arabia')!, idx, houthis);
    expect(d).toMatchObject({ anchorHits: 1, looseHits: 1, entities: ['QH'], event: true });
    expect(hasSubstance(d)).toBe(true);
  });

  it('a loose entity anchor with one plain word is not substance; with a second name it is', () => {
    const nasdaq = [{ id: 'QN', surface: 'Nasdaq' }];
    const d = scoreCandidateDetailed(mkCandidate('Nasdaq rallies in tech turnaround'), idx.get('global-recession-risk')!, idx, nasdaq);
    expect(d).toMatchObject({ anchorHits: 1, looseHits: 1, specificHits: 1 });
    expect(hasSubstance(d)).toBe(false);
    expect(hasSubstance({ ...d, looseHits: 0 })).toBe(true);
  });

  it('an entity whose words the tags already count as specific adds nothing', () => {
    const own = buildKeywordIndex({ slug: 'north-korea', keywords: ['Kim Jong Un'], focusEntities: ['QK'] });
    const c = mkCandidate('Kim Jong Un to visit China');
    const d = scoreCandidateDetailed(c, own, undefined, [{ id: 'QK', surface: 'Kim Jong Un' }]);
    expect(d).toMatchObject({ specificHits: 2, anchorHits: 0, entities: ['QK'] });
    expect(d.score).toBe(scoreCandidateDetailed(c, own).score);
  });

  it('an entity a slug anchor already named adds nothing ("Gaza City" for gaza-war)', () => {
    const g = buildKeywordIndex({ slug: 'gaza-war', keywords: ['ceasefire'], focusEntities: ['QG'] });
    const d = scoreCandidateDetailed(mkCandidate('Strikes hit Gaza City overnight'), g, undefined, [{ id: 'QG', surface: 'Gaza City' }]);
    expect(d).toMatchObject({ anchorHits: 1, entities: ['QG'] });
  });

  it('a third name counts: two slug words and an entity saturate the match', () => {
    const s = buildKeywordIndex({ slug: 'saudi-arabia', keywords: [], focusEntities: ['QH'] });
    const c = mkCandidate('Saudi Arabia says Iran arms Houthis');
    const without = scoreCandidateDetailed(c, s);
    const withEntity = scoreCandidateDetailed(c, s, undefined, houthis);
    expect(without.anchorHits).toBe(2);
    expect(withEntity.anchorHits).toBe(3);
    expect(withEntity.score).toBeGreaterThan(without.score);
  });

  it('routes to one best tracker and queues the others that follow the entity', () => {
    const r = routeCandidate(mkCandidate('Houthis strike Aramco facility in Jeddah, killing two'), idx, houthis);
    expect(r.decision).toBe('alert');
    expect(r.tracker).toBe('saudi-arabia');
    expect(r.alsoTrackers).toEqual(['yemen-conflict', 'mecca-defense-pact']);
    expect(r.alsoTrackers).not.toContain('bystander');
  });

  it('a discard reaches nobody, and no entities means no extra trackers', () => {
    expect(routeCandidate(mkCandidate('Houthis'), idx, houthis)).toMatchObject({ decision: 'discard', alsoTrackers: [] });
    const r = routeCandidate(mkCandidate('Houthis strike Aramco facility in Jeddah, killing two'), idx);
    expect(r.alsoTrackers).toEqual([]);
  });

  it('an entity only the best tracker follows adds no extra tracker', () => {
    const r = routeCandidate(mkCandidate('Nasdaq crash wipes out tech stocks'), idx, [{ id: 'QN', surface: 'Nasdaq' }]);
    expect(r.tracker).toBe('global-recession-risk');
    expect(r.alsoTrackers).toEqual([]);
  });

  // Country fan-out (self-heal): an alert that names a country also reaches
  // the tracker of that country, without changing the best tracker.
  it('an alert naming a country is also queued for its country tracker', () => {
    const c = mkCandidate('Houthis strike Aramco facility in Jeddah, killing two');
    const plain = routeCandidate(c, idx, houthis);
    const r = routeCandidate(c, idx, houthis, ['israel', 'yemen']);
    expect(r.tracker).toBe(plain.tracker);
    expect(r.decision).toBe(plain.decision);
    expect(r.detail).toEqual(plain.detail);
    expect(r.countryTrackers).toEqual(['israel', 'yemen']);
    expect(r.alsoTrackers).toEqual([...plain.alsoTrackers, 'israel', 'yemen']);
  });

  it('country fan-out: never the best tracker, never twice, at most two', () => {
    const c = mkCandidate('Houthis strike Aramco facility in Jeddah, killing two');
    const r = routeCandidate(c, idx, houthis, ['saudi-arabia', 'yemen-conflict', 'a', 'a', 'b', 'c']);
    expect(r.countryTrackers).toEqual(['a', 'b']);
    expect(MAX_COUNTRY_TRACKERS).toBe(2);
    expect(r.alsoTrackers.filter((s) => s === 'yemen-conflict')).toHaveLength(1);
  });

  it('country fan-out only for alerts: a queued or discarded headline reaches no country tracker', () => {
    expect(countryFanout('queue', 'x', [], ['israel'])).toEqual([]);
    expect(countryFanout('discard', '', [], ['israel'])).toEqual([]);
    expect(countryFanout('alert', 'x', [], undefined)).toEqual([]);
    expect(routeCandidate(mkCandidate('Houthis'), idx, houthis, ['israel'])).toMatchObject({ decision: 'discard', alsoTrackers: [], countryTrackers: [] });
  });
});

// 2026-12-19 distribution audit: misroutes of the best tracker.
describe('routing fixes of 2026-12-19', () => {
  const mk = (title: string): Candidate => ({ title, url: 'https://example.org/x', source: 'reuters', timestamp: '', matchedTracker: null, feedOrigin: 'rss', sourceTier: 2 });
  const map = (...idx: ReturnType<typeof buildKeywordIndex>[]) => new Map(idx.map((i) => [i.trackerSlug, i]));

  it("another country's story does not ride on event words (India coal mine ≠ Serbia explosives factory)", () => {
    const serbia = buildKeywordIndex({ slug: 'serbia-explosives-factory-blast', keywords: ['Serbia', 'explosion'], searchContext: 'Serbia defence factory explosions death toll' });
    const d = scoreCandidateDetailed(mk('Death toll rises to 33 in India coal mine explosion'), serbia);
    expect(d.specificHits).toBe(0);
    expect(d.score).toBeLessThan(MODERATE_THRESHOLD);
    // In Serbia, the same words still count.
    expect(scoreCandidateDetailed(mk('Death toll rises to 9 in Serbia factory explosion'), serbia).score).toBeGreaterThanOrEqual(HIGH_THRESHOLD);
    // A word of the tracker's own subject keeps them ("Houthi" for yemen-conflict).
    const yemen = buildKeywordIndex({ slug: 'yemen-conflict', keywords: ['Houthi'], searchContext: 'Yemen Houthi strike' });
    expect(scoreCandidateDetailed(mk('Houthi strike kills Syrian officers in Saudi mission'), yemen).specificHits).toBe(2);
  });

  it('a historical tracker is not the best tracker when a live one names what it lacks', () => {
    const israel = buildKeywordIndex({ slug: 'israel', keywords: ['southern'], historical: true });
    const syria = buildKeywordIndex({ slug: 'syria', keywords: [] });
    const c = mk('Two UN peacekeepers killed by Israeli artillery fire in southern Syria');
    const withFlag = routeCandidate(c, map(israel, syria));
    expect(withFlag.tracker).toBe('syria');
    // Without the flag the noise token "southern" made israel win.
    const plain = buildKeywordIndex({ slug: 'israel', keywords: ['southern'] });
    expect(routeCandidate(c, map(plain, syria)).tracker).toBe('israel');
    // A live tracker that names nothing more (israel-palestine: "Israeli" only) does not displace it.
    const ip = buildKeywordIndex({ slug: 'israel-palestine', keywords: [] });
    expect(routeCandidate(mk('Israeli archaeologists unearth a southern Judean seal'), map(israel, ip)).tracker).toBe('israel');
  });

  it('exact ties: an unfrozen tracker beats a frozen one, a fully named slug beats a partly named one', () => {
    const youth = buildKeywordIndex({ slug: 'india-youth-uprising', keywords: [], frozen: true });
    const indoPak = buildKeywordIndex({ slug: 'india-pakistan-conflict', keywords: [] });
    const india = buildKeywordIndex({ slug: 'india', keywords: [], historical: true });
    const c = mk('India coal mine blast death toll rises to 18');
    expect(routeCandidate(c, map(youth, indoPak, india)).tracker).toBe('india');
    // Same evidence, no flags: the first in scan order, as before.
    const youthLive = buildKeywordIndex({ slug: 'india-youth-uprising', keywords: [] });
    expect(routeCandidate(c, map(youthLive, india)).tracker).toBe('india-youth-uprising');
  });
});
