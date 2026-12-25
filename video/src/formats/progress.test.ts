/** The progress edition of the brief: what it may tell, where it is drawn, and that it stays the brief's own format. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FeatureCollection } from 'geojson';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildGazetteer } from '../../../src/lib/gazetteer';
import { publishData, siteRecord } from './cli';
import { storyContext, type BriefContext } from './context';
import { gazetteerReader, placeWorld, type ShownVideo, type TrackerEvent, type TrackerInfo } from './data';
import { badNewsWord, notProgress } from './good-news';
import { PROGRESS_OUTRO, judgeBrief } from './judge';
import { PROGRESS_OUTRO_ES, localizePlan, slotsOf } from './localize';
import { buildPrompt } from './prompt';
import { PROGRESS_PICKS, pickProgress, progressEvents, type BriefCandidate } from './select';
import { BriefPlanSchema, publishedAs } from './types';

const world = JSON.parse(readFileSync(join(__dirname, 'geo', 'world-110m.json'), 'utf8')) as FeatureCollection;
const today = '2026-12-25';
const topic = (slug: string, over: Partial<TrackerInfo> = {}): TrackerInfo => ({
  slug, name: slug, shortName: slug, icon: '', mapEnabled: true, breaking: false, frozen: false, activity: 50, domain: 'science', region: 'global', tone: 'progress',
  center: { lon: 0, lat: 20 }, bounds: { lonMin: -180, lonMax: 180, latMin: -60, latMax: 80 }, ...over,
});
const event = (slug: string, id: string, title: string, over: Partial<TrackerEvent> = {}): TrackerEvent => ({
  slug, id, title, detail: '', type: 'approval', date: '2026-12-24', pageDate: '2026-12-24', sources: [{ name: 'Reuters', tier: 2 }], ...over,
});

describe('what counts as good news', () => {
  it('refuses what the good-news video told on 2026-12-25, 12-04 and 12-22', () => {
    expect(badNewsWord('Experts raise alarm after FDA permits trial injecting chlorine dioxide into tumors')).toBe('alarm');
    expect(badNewsWord('BioNTech mRNA Cancer Vaccine Fails Phase 3 Trial, Shaking Oncology Confidence')).toBe('Fails');
    expect(notProgress({ title: 'Battery pack prices rise for only the second time on record', type: 'market' })).toMatch(/type market/);
  });
  it('refuses disputes, company finance and a trial stopped by a death', () => {
    for (const title of ['Democrats vow to investigate SpaceX over Starlink', 'Tesla and SpaceX end merger talks after failing to agree', 'Cabaletta Bio pauses all trials after patient death', 'Chinese biotech discloses second child death in CRISPR trial', 'FDA Issues Complete Response Letter to Ivonescimab']) expect(badNewsWord(title), title).not.toBeNull();
    expect(notProgress({ title: 'SpaceX is on track to buy chips', type: 'investment' })).toMatch(/not an achievement/);
    expect(notProgress({ title: 'Something new', type: undefined })).toMatch(/missing/);
  });
  it('keeps good news that names what it overcame', () => {
    for (const title of ['Beam reports no severe pain crises in 49 sickle cell patients', 'New drug cuts deaths by 40% in trial', 'Arabian Oryx downlisted to Near Threatened', 'Tesla unveils Roadster after nine years of delays', 'Rubin Observatory finds its first dwarf planet candidate']) expect(badNewsWord(title), title).toBeNull();
  });
});

describe('pickProgress', () => {
  const events = new Map([
    ['cancer', [event('cancer', 'c-bad', 'Experts raise alarm over a cancer trial of bleach', { type: 'trial', date: today, pageDate: today }), event('cancer', 'c-good', 'France opens early access to a pancreatic cancer drug')]],
    ['space', [event('space', 's1', "SpaceX catches the Starship upper stage with the tower's arms, completing the first double catch", { type: 'launch' }), event('space', 's2', 'Falcon 9 launches 24 internet satellites from Florida', { type: 'launch', date: '2026-12-19', pageDate: '2026-12-19' })]],
    ['war', [event('war', 'w1', 'A ceasefire is approved by both sides of the war')]],
    ['old', [event('old', 'o1', 'A record number of trees planted in one season', { date: '2026-12-01', pageDate: '2026-12-01' })]],
    ['weak', [event('weak', 'k1', 'A record battery is announced by its own maker', { sources: [{ name: 'Blog', tier: 3 }] })]],
  ]);
  const topics = [topic('cancer'), topic('space'), topic('war', { tone: 'alert' }), topic('old'), topic('weak')];
  const video = (over: Partial<ShownVideo>): ShownVideo => ({ date: '2026-12-24', format: 'progress', slugs: [], eventIds: [], headlines: [], ...over });
  const ids = (videos: ShownVideo[] = []) => pickProgress(topics, events, videos, today).picks.map((p) => p.event.id);

  it('takes verified good news of the last two weeks, from the good-news topics only, one per topic', () => {
    expect(ids().sort()).toEqual(['c-good', 's1']);
    expect(PROGRESS_PICKS).toBe(4);
  });
  it('does not tell again what the old video told in other words', () => {
    expect(ids([video({ headlines: ['Dec 22: SpaceX Recovers Entire Starship Rocket in First Double Catch'] })])).toEqual(['c-good', 's2']);
  });
  it('leaves out what the brief of the same night told; its own record of today does not count, so a re-run picks the same', () => {
    expect(ids([video({ date: today, format: 'brief', eventIds: ['c-good'] })])).not.toContain('c-good');
    expect(ids([video({ date: today, eventIds: ['c-good'] })])).toContain('c-good');
  });
  it('takes a second story of a topic only to reach two', () => {
    const only = new Map([['space', events.get('space')!]]);
    expect(pickProgress([topic('space')], only, [], today).picks.map((p) => p.event.id)).toEqual(['s1', 's2']);
  });
  it('its "earlier on this topic" rows are good news too', () => {
    expect(progressEvents(events.get('cancer')!).map((e) => e.id)).toEqual(['c-good']);
  });
});

describe('where a progress story is drawn', () => {
  const places = placeWorld();
  const gz = buildGazetteer([
    { slug: 'space', country: 'US', points: [{ label: 'Starbase — Boca Chica, TX', lat: 25.99, lon: -97.15 }] },
    { slug: 'hormuz', points: [{ label: 'US Department of Energy', lat: 38.89, lon: -77.03 }] },
    { slug: 'bogota', country: 'CO', points: [{ label: 'Kennedy', lat: 4.63, lon: -74.15 }] },
  ]);
  const gzOf = gazetteerReader(gz, places);
  const drawn = (t: TrackerInfo, title: string, detail = '') => {
    const s = storyContext({ tracker: t, event: event(t.slug, 'e', title, { detail }), score: 0, why: [] } as BriefCandidate, [], gzOf, world, [], today, { known: places.known });
    return s.place.nowhere ? null : [s.place.name, s.focus];
  };
  const space = topic('space', { country: 'US', domain: 'space' });
  it("Puerto Rico's battery is in Puerto Rico, not at the department that lent the money", () => {
    expect(drawn(topic('battery'), "Luma connects Puerto Rico's largest battery project to the grid", 'It is backed by a loan from the US Department of Energy.')).toEqual(['Puerto Rico', 'Puerto Rico']);
  });
  it('a town after "from" or "in" is found by name, and a namesake abroad is not it', () => {
    expect(drawn(space, 'Falcon 9 launches 24 satellites from Cape Canaveral')).toEqual(['Cape Canaveral', 'United States of America']);
    expect(drawn(topic('battery'), 'Tesla installs a grid battery in Vlissingen, Netherlands')).toEqual(['Vlissingen', 'Netherlands']);
    expect(drawn(space, 'First Super Heavy booster on the launch pad at Kennedy')).toBeNull();
  });
  it('an FDA approval is drawn on the country it approves for; a study with no place gets the bare globe', () => {
    expect(drawn(topic('cancer'), 'FDA approves the first multi-cancer detection blood test')).toEqual(['United States of America', 'United States of America']);
    expect(drawn(topic('cancer'), 'First person with diabetes receives a gene therapy, the company says')).toBeNull();
  });
});

describe('the progress edition is the brief with other words and colours', () => {
  const story = (id: string) => ({
    eventId: id, slug: id, tracker: id, trackerName: id, eventDate: '2026-12-24', title: `A drug for ${id} reaches patients in France`, detail: '', sources: [{ name: 'Reuters', tier: 2 }], publishers: 1, bestTier: 2,
    place: { id: 'p0', name: 'France', lon: 2, lat: 47, kind: 'country' as const, own: false }, focus: 'France', places: [], kpis: [], elsewhere: [], earlier: [],
  });
  const ctx: BriefContext = { format: 'brief', edition: 'progress', date: today, trackers: 128, stories: ['alpha', 'beta', 'gamma', 'delta'].map(story) };
  const entry = (id: string, over = {}) => ({ eventId: id, headline: `Patients get a drug for ${id}`, say: `Patients in France get a drug for ${id}, Reuters reports.`, ...over });

  it('tells three of the four, and the spare one replaces a story that is not good news', () => {
    const all = ctx.stories.map((s) => entry(s.eventId));
    expect(judgeBrief(ctx, { format: 'brief', stories: all }, world).plan!.stories.map((s) => s.eventId)).toEqual(['alpha', 'beta', 'gamma']);
    const v = judgeBrief(ctx, { format: 'brief', stories: [all[0], entry('beta', { notGoodNews: true }), all[2], all[3]] }, world);
    expect(v.plan!.stories.map((s) => s.eventId)).toEqual(['alpha', 'gamma', 'delta']);
    expect(v.problems.join()).toMatch(/beta: left out, not good news/);
  });
  it('makes no video with fewer than two, and the daily brief ignores the mark', () => {
    const marked = ctx.stories.map((s, i) => entry(s.eventId, i ? { notGoodNews: true } : {}));
    expect(judgeBrief(ctx, { format: 'brief', stories: marked }, world).plan).toBeNull();
    const { edition: _e, ...daily } = ctx;
    const plan = judgeBrief(daily, { format: 'brief', stories: marked }, world).plan!;
    expect([plan.edition, plan.stories.length]).toEqual(['daily', 3]);
  });
  it('without a script it still goes out, with its own closing line in both languages', () => {
    const plan = judgeBrief(ctx, undefined, world).plan!;
    expect(plan.outro.say).toBe(PROGRESS_OUTRO);
    const es = (s: ReturnType<typeof slotsOf>[number]) => (s.spoken ? 'Un medicamento llega a los pacientes en Francia, según la agencia Reuters.' : 'Dato de prueba');
    const cut = localizePlan(plan, { strings: Object.fromEntries(slotsOf(plan).map((s) => [s.id, es(s)])) }).plan!;
    expect(cut.format === 'brief' && [cut.edition, cut.outro.say]).toEqual(['progress', PROGRESS_OUTRO_ES]);
  });
  it('is published, recorded and shown on the site as progress; an old plan is still the daily brief', () => {
    const plan = BriefPlanSchema.parse(judgeBrief(ctx, undefined, world).plan);
    expect([publishedAs(plan), publishData(plan, ctx).format, siteRecord(plan, 40).format]).toEqual(['progress', 'progress', 'progress']);
    const fixture = BriefPlanSchema.parse(JSON.parse(readFileSync(join(__dirname, 'fixtures', 'brief.json'), 'utf8')));
    expect(publishedAs(fixture)).toBe('brief');
  });
  it('the prompts: progress is the brief plus its own rules', () => {
    expect(buildPrompt('progress').startsWith(buildPrompt('brief').trim())).toBe(true);
    expect(buildPrompt('brief')).not.toMatch(/notGoodNews/);
  });
});

describe('the workflow publishes one good-news video', () => {
  const wf = (name: string) => parse(readFileSync(join(__dirname, '../../../.github/workflows', name), 'utf8')) as { jobs: Record<string, { if?: string; env?: Record<string, string>; steps?: { run?: string }[] }> };
  it('the legacy job runs only under VIDEO_FORMAT=legacy, when the new one posts nothing', () => {
    expect(wf('daily-video.yml').jobs['video-progress'].if).toContain("vars.VIDEO_FORMAT == 'legacy'");
    expect(wf('video-formats.yml').jobs.setup.steps![0].run).toMatch(/"legacy" \]; then\s+publish=false/);
  });
  it('runs every day after the brief, and posts as progress', () => {
    const { setup, video } = wf('video-formats.yml').jobs;
    expect(setup.steps![0].run).toContain(`formats='["brief","progress"]'`);
    expect(setup.steps![0].run).toContain(`formats='["brief","progress","deepdive"]'`);
    expect(video.env).toMatchObject({
      VIDEO_TYPE: "${{ matrix.format == 'brief' && 'conflict' || matrix.format }}",
      CAPTION_KIND: "${{ matrix.format == 'brief' && 'breaking' || matrix.format }}",
      RECORD_PREFIX: "${{ matrix.format == 'brief' && 'video-post-' || format('video-post-{0}-', matrix.format) }}",
    });
  });
});
