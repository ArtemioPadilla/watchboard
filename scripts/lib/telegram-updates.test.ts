import { disclosureLine } from '../../src/lib/ai-disclosure';
import { describe, it, expect } from 'vitest';
import {
  trackerImageUrl,
  hourlyUpdatesFor, planRun, supersededToll, roundupDue, roundupKey, formatRoundupMessage, settledKeys, visibleLength, formatUpdateMessage, sendUpdate, runChannelUpdates, updateKey,
  tidySummary, eventForUpdate, eventUrl, eventPageDate, sourceTier, bestTier, relevantKpis, topicWords, displayName,
  updatePriority, recentlyPosted, eventText, summaryIsAbout, updateText, asOfLabel, contentWords, formatUpdateMessageEs, spanishKpis,
  alertForUpdate, editUpdate, clipAtSpace, valueIsLanguageNeutral, displayNameEs, LINK_EDIT_WINDOW_MINUTES, ALERT_REPLY_WINDOW_HOURS, type AlertLike,
  CAPTION_LIMIT, MAX_PER_RUN, ROUNDUP_MAX_ITEMS, ROUNDUP_HOUR_UTC, MESSAGE_LIMIT, type TrackerLike, type SentLog, type HourlyUpdate, type EventLike, type KpiLike,
} from './telegram-updates';

const NOW = new Date('2026-12-08T18:30:00Z');

const breaking = (generatedAt: string, summary = 'Something happened', pipeline = 'hourly-scan') => ({
  date: generatedAt.slice(0, 10), title: `Breaking: ${summary.slice(0, 80)}`, summary,
  sectionsUpdated: ['events', 'meta'], source: 'breaking',
  provenance: { method: 'llm', model: 'claude', generatedAt, pipeline },
});

const tracker = (slug: string, digests: unknown[], extra: Partial<TrackerLike> = {}): TrackerLike => ({
  slug, name: slug.toUpperCase(), domain: 'conflict', status: 'active',
  digests: digests as TrackerLike['digests'],
  kpis: [{ label: 'Killed', value: '1,200 (per ministry)', delta: '+40 (Saravan clash)' }, { label: 'Displaced', value: '3M', delta: '+50,000 since Jan 2026' }],
  ...extra,
});

describe('hourlyUpdatesFor', () => {
  it('takes breaking digests written by the hourly pipelines inside the window', () => {
    const t = tracker('iran-conflict', [
      breaking('2026-12-08T17:56:39.288Z', 'Iran nuclear chief says no permission for talks'),
      breaking('2026-12-08T09:00:00.000Z', 'local run', 'local-hourly'),
      breaking('2026-12-08T03:00:00.000Z', 'too old'),                       // > 12 h
      { ...breaking('2026-12-08T17:00:00.000Z'), source: 'daily' },          // nightly digest
      breaking('2026-12-08T17:00:00.000Z', 'heuristic', 'ensure-digests'),    // not hourly
      { date: '2026-12-08', title: 'Breaking: legacy', summary: 'no provenance', source: 'breaking' },
    ]);
    const u = hourlyUpdatesFor(t, NOW);
    expect(u.map((x) => x.summary)).toEqual(['Iran nuclear chief says no permission for talks', 'local run']);
    expect(u[0].key).toBe(updateKey('iran-conflict', '2026-12-08T17:56:39.288Z'));
  });

  it('carries the digest date and the event ids it recorded', () => {
    const t = tracker('x', [{ ...breaking('2026-12-08T18:00:00Z'), eventIds: ['e1', 7, ''] }]);
    expect(hourlyUpdatesFor(t, NOW)[0]).toMatchObject({ date: '2026-12-08', eventIds: ['e1'] });
    expect(hourlyUpdatesFor(tracker('y', [breaking('2026-12-08T18:00:00Z')]), NOW)[0].eventIds).toBeUndefined();
  });

  it('never announces a draft tracker', () => {
    expect(hourlyUpdatesFor(tracker('x', [breaking('2026-12-08T18:00:00Z')], { status: 'draft' }), NOW)).toEqual([]);
  });

  it('falls back to the title without its "Breaking:" prefix', () => {
    const t = tracker('x', [{ ...breaking('2026-12-08T18:00:00Z'), summary: '' }]);
    expect(hourlyUpdatesFor(t, NOW)[0].summary).toBe('Something happened');
  });
});

describe('planRun', () => {
  const u = (slug: string, at: string, summary = `story about ${slug} number ${slug.charCodeAt(0)}`): HourlyUpdate => ({ key: updateKey(slug, at), tracker: slug, generatedAt: at, summary });
  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((s, i) => u(s, `2026-12-08T17:5${i}:00Z`));
  const noPrints = new Map();
  const plan = (ranked: HourlyUpdate[], relevant: string[], opts: { now?: Date; roundupDue?: boolean } = {}) =>
    planRun({ ranked, prints: noPrints, posted: [], now: opts.now ?? NOW, isRelevant: (x) => relevant.includes(x.tracker), roundupDue: opts.roundupDue });

  it('takes at most MAX_PER_RUN in rank order; the rest wait, unrecorded', () => {
    const r = plan(six, ['a', 'b', 'c', 'd', 'e', 'f']);
    expect(r.toSend.map((x) => x.tracker)).toEqual(['a', 'b', 'c']);
    expect(r.waiting.map((x) => x.tracker)).toEqual(['d', 'e', 'f']);
    expect(r.roundup).toEqual([]);
  });

  it('an update under the bar waits, however much room there is; one over it goes until UPDATE_WINDOW_HOURS', () => {
    const r = plan(six, ['b', 'd']);
    expect(r.toSend.map((x) => x.tracker)).toEqual(['b', 'd']);
    expect(r.waiting.map((x) => x.tracker)).toEqual(['a', 'c', 'e', 'f']);
    expect(plan([u('h', '2026-12-08T00:00:00Z')], ['h']).toSend).toEqual([]);
  });

  it('has no daily maximum: a heavy day posts every relevant update, three per run', () => {
    let left = Array.from({ length: 40 }, (_, i) => u(`t${i}`, '2026-12-08T17:00:00Z'));
    const relevant = left.map((x) => x.tracker);
    let runs = 0;
    while (left.length && runs < 50) { left = plan(left, relevant).waiting; runs++; }
    expect(left).toEqual([]);
    expect(runs).toBe(Math.ceil(40 / MAX_PER_RUN));
  });

  it('the evening roundup takes the waiting updates, one per story, except a relevant one that only waits for room', () => {
    const evening = new Date('2026-12-08T20:40:00Z');
    const ranked = [
      ...six,
      u('g', '2026-12-08T01:00:00Z'),   // 19.7 h
      u('r', '2026-12-08T02:00:00Z'),   // relevant, 18.7 h: too old for its own post
      u('z', '2026-12-07T17:00:00Z'),   // 27.7 h: out
      u('a2', '2026-12-08T17:59:00Z', six[0].summary),
    ];
    const prints = new Map(ranked.map((x) => [x.key, { urls: [], words: x.summary.split(' ') }]));
    const r = planRun({ ranked, prints, posted: [], now: evening, isRelevant: (x) => ['c', 'd', 'e', 'f', 'r'].includes(x.tracker), roundupDue: true });
    expect(r.toSend.map((x) => x.tracker)).toEqual(['c', 'd', 'e']);
    expect(r.roundup.map((x) => x.tracker)).toEqual(['a', 'b', 'g', 'r']);
    expect(r.waiting.map((x) => x.tracker)).toContain('f');
  });

  it('a copy of a waiting update waits too instead of becoming a duplicate of a post nobody saw', () => {
    const same = 'Saudi air defences intercepted a Houthi missile over Jazan province';
    const ranked = [u('yemen', '2026-12-08T17:00:00Z', same), u('saudi', '2026-12-08T17:01:00Z', same)];
    const prints = new Map(ranked.map((x) => [x.key, { urls: [], words: x.summary.toLowerCase().split(' ') }]));
    const full = planRun({ ranked, prints, posted: [], now: NOW, isRelevant: () => false });
    expect(full.duplicates).toEqual([]);
    expect(full.waiting).toHaveLength(2);
    const room = planRun({ ranked, prints, posted: [], now: NOW, isRelevant: () => true });
    expect(room.toSend.map((x) => x.tracker)).toEqual(['yemen']);
    expect(room.duplicates.map((d) => d.update.tracker)).toEqual(['saudi']);
  });

  it('the roundup shows the best update of each tracker', () => {
    const ranked = [u('iran', '2026-12-08T17:00:00Z', 'first story'), u('iran', '2026-12-08T16:00:00Z', 'second one'), u('peru', '2026-12-08T16:00:00Z')];
    const r = planRun({ ranked, prints: noPrints, posted: [], now: new Date('2026-12-08T20:40:00Z'), isRelevant: () => false, roundupDue: true });
    expect(r.roundup.map((x) => x.summary)).toEqual(['first story', ranked[2].summary]);
  });

  it('a death toll a newer update replaced is not posted; another disaster of the tracker is', () => {
    const old = { title: 'Turkish agency reports Serbian factory blast death toll has risen to 17', at: '2026-12-21T19:00:00Z' };
    const now20 = { title: 'Serbian factory blast death toll rises to 20, interior minister says', at: '2026-12-22T11:00:00Z' };
    expect(supersededToll(old, now20)).toBe(true);
    expect(supersededToll(now20, old)).toBe(false);
    expect(supersededToll({ title: 'Paraguay floods death toll reaches 25', at: old.at }, { title: 'Ecuador floods death toll reaches 85', at: now20.at })).toBe(false);
    const ranked = [u('serbia', '2026-12-08T17:00:00Z')];
    expect(planRun({ ranked, prints: noPrints, posted: [], now: NOW, isRelevant: () => true, supersededBy: () => 'newer' }))
      .toMatchObject({ toSend: [], waiting: [], duplicates: [{ of: 'newer' }] });
  });

  it('roundupDue: from ROUNDUP_HOUR_UTC, once a day per channel log', () => {
    const at = (h: number) => new Date(`2026-12-08T${String(h).padStart(2, '0')}:10:00Z`);
    expect(roundupDue({ entries: [] }, at(ROUNDUP_HOUR_UTC - 1))).toBe(false);
    expect(roundupDue({ entries: [] }, at(ROUNDUP_HOUR_UTC))).toBe(true);
    expect(roundupDue({ entries: [{ key: roundupKey('2026-12-08'), status: 'sent', sentAt: '2026-12-08T20:01:00Z' }] }, at(23))).toBe(false);
    expect(roundupDue({ entries: [{ key: roundupKey('2026-12-07'), status: 'sent', sentAt: '2026-12-07T20:01:00Z' }] }, at(23))).toBe(true);
  });

  it('capped is no longer final; sent, unknown, rejected, duplicate and roundup are', () => {
    const keys = settledKeys({ entries: (['sent', 'unknown', 'rejected', 'duplicate', 'roundup', 'capped'] as const).map((status) => ({ key: status, status, sentAt: NOW.toISOString() })) });
    expect([...keys].sort()).toEqual(['duplicate', 'rejected', 'roundup', 'sent', 'unknown']);
  });
});

describe('formatRoundupMessage', () => {
  const item = (slug: string, summary: string) => ({
    update: { key: updateKey(slug, '2026-12-08T10:00:00Z'), tracker: slug, generatedAt: '2026-12-08T10:00:00Z', summary, summaryEs: `Resumen: ${summary}` },
    tracker: { slug, name: `${slug} Tracker`, domain: 'conflict' },
    link: `https://watchboard.dev/${slug}/?utm_source=telegram`,
  });

  it('says what it is, lists each update with its link, states the rule and carries the AI label', () => {
    const { text, shown } = formatRoundupMessage([item('france', 'Police used <tear gas> & water cannon in Paris'), item('turkey', 'A magnitude 5.8 earthquake struck eastern Turkey')]);
    expect(shown).toBe(2);
    expect(text.split('\n')[0]).toBe('🗞️ <b>Evening roundup</b> · other tracker updates, most relevant first');
    expect(text).toContain('• ⚔️ <b>france</b>: Police used &lt;tear gas&gt; &amp; water cannon in Paris <a href="https://watchboard.dev/france/?utm_source=telegram">→</a>');
    expect(text).toMatch(/The biggest stories get their own post/);
    expect(text).toContain(disclosureLine({ format: 'html' }));
  });

  it('Spanish: Spanish summaries and labels only', () => {
    const { text } = formatRoundupMessage([item('france', 'Police used tear gas in Paris')], 'es');
    expect(text).toMatch(/^🗞️ <b>Resumen de la tarde<\/b>/);
    expect(text).toContain('Resumen: Police used tear gas');
    expect(text).toContain(disclosureLine({ format: 'html', locale: 'es' }));
    expect(text).not.toContain('Evening roundup');
  });

  it('lists ROUNDUP_MAX_ITEMS at most, in the order given', () => {
    const { text, shown } = formatRoundupMessage(Array.from({ length: ROUNDUP_MAX_ITEMS + 5 }, (_, i) => item(`t${i}`, `Short update ${i}`)));
    expect(shown).toBe(ROUNDUP_MAX_ITEMS);
    expect(text.indexOf('Short update 0')).toBeLessThan(text.indexOf('Short update 1'));
    expect(text).toContain('And 5 more on ');
  });

  it('never exceeds Telegram\'s message limit: what does not fit is counted', () => {
    const many = Array.from({ length: 40 }, (_, i) => item(`t${i}`, `${'Long update text '.repeat(14)}${i}`));
    const { text, shown } = formatRoundupMessage(many);
    expect(visibleLength(text)).toBeLessThanOrEqual(MESSAGE_LIMIT);
    expect(shown).toBeLessThan(many.length);
    expect(text).toContain(`And ${many.length - shown} more on <a href="https://watchboard.dev/topics/?utm_source=telegram`);
  });
});

describe('formatUpdateMessage', () => {
  const up: HourlyUpdate = { key: 'k', tracker: 'iran-conflict', generatedAt: '2026-12-08T17:56:39Z', summary: 'Strikes on <Isfahan> & Natanz' };

  it('escapes HTML, links the tracker with Telegram attribution and labels the summary as AI-written', () => {
    const m = formatUpdateMessage(up, tracker('iran-conflict', []));
    expect(m).toContain('⚔️ <b>IRAN-CONFLICT</b> · tracker update');
    expect(m).toContain('Strikes on &lt;Isfahan&gt; &amp; Natanz');
    expect(m).toContain('href="https://watchboard.dev/iran-conflict/?utm_source=telegram&utm_medium=channel&utm_campaign=tracker_update"');
    expect(m).toContain('AI-generated summary');
    // E6-01: the one label line, with the methodology link, last.
    expect(m.split('\n').at(-1)).toBe(disclosureLine({ format: 'html' }));
    expect(m).toContain('<a href="https://watchboard.dev/methodology/">Methodology</a>');
    // Not the light scan's unverified alert format, and no internals.
    expect(m).not.toMatch(/BREAKING|score|priority/i);
  });

  it('shows no KPI the update is not about, and no generic domain hashtag', () => {
    // The fixture's KPIs are "Killed" and "Displaced"; the update is about neither.
    const m = formatUpdateMessage(up, tracker('iran-conflict', []));
    expect(m).not.toMatch(/Killed|Displaced|📊/);
    expect(m).not.toMatch(/#\w/);
  });

  it('always fits a photo caption', () => {
    const long = '&'.repeat(5000);
    const words = Array.from({ length: 900 }, (_, i) => `word${i % 7}`).join(' ');
    const m = formatUpdateMessage({ ...up, summary: `${words} ${long}`, eventIds: ['e'] }, {
      slug: 'a', name: long, shortName: words, domain: long,
      kpis: [
        { label: `${words} ${long}`, value: `${words} ${long}`, delta: long, lastUpdated: '2026-12-08' },
        { label: `${words} ${long}`, value: long, lastUpdated: '2026-12-08' },
        { label: `${words}`, value: words },
      ],
      events: [{
        id: 'e', year: 'Dec 8, 2026', partitionDate: '2026-12-08', title: words, status: 'unverified',
        sources: [{ name: `${words}${long}`, tier: 2 }, { name: words, tier: 3 }, { name: long, tier: 1 }],
      }],
    }, { now: NOW });
    expect(visibleLength(m)).toBeLessThanOrEqual(CAPTION_LIMIT);
    expect(visibleLength(m)).toBeGreaterThan(500);
  });
});

// ── Real-shape fixture: the Nigeria post of 2026-12-14 (finding 11) ────────

const NG_NOW = new Date('2026-12-14T12:39:00Z');
const NG_SUMMARY = 'Agence France-Presse reports Nigeria has become the deadliest conflict-hit country in the world after Ukraine, according to a conflict-data report published 14 December 2026.';
const NG_EVENT: EventLike = {
  id: 'nigeria-deadliest-conflict-country-after-ukraine-dec-2026', year: 'Dec 14, 2026', partitionDate: '2026-12-14',
  title: "Report: Nigeria is now the world's deadliest conflict-hit country after Ukraine",
  status: 'unverified',
  sources: [{ name: 'South China Morning Post (AFP)', tier: 2, url: 'https://www.scmp.com/news/world/africa/article/3378029/x' }],
};
const NG_KPIS: KpiLike[] = [
  { id: 'kpi-population', label: 'Population (2024 est.)', value: '223 million', delta: '+3.2%/yr', lastUpdated: '2026-04-25' },
  { id: 'kpi-gdp', label: 'Nominal GDP (2026 est.)', value: '$395 billion', lastUpdated: '2026-05-25' },
  { id: 'kpi-inflation', label: 'Inflation Rate (Sep 2026)', value: '14.63%', lastUpdated: '2026-10-15', deltaDetail: { value: -0.76, direction: 'down', period: 'since Aug 2026' } },
  { id: 'kpi-conflict', label: 'Conflict Fatalities (2025 est.)', value: '10,600+', lastUpdated: '2026-07-11' },
];
const ngTracker = (digest: Record<string, unknown> = {}): TrackerLike => ({
  slug: 'nigeria', name: 'Nigeria History Tracker', shortName: 'Nigeria', domain: 'governance', status: 'active',
  digests: [{ ...breaking('2026-12-14T11:34:02.347Z', NG_SUMMARY), ...digest }],
  kpis: NG_KPIS,
  events: [
    NG_EVENT,
    { id: 'atiku-assassination-attempt-port-harcourt', year: 'Dec 12, 2026', partitionDate: '2026-12-12', title: 'Atiku Abubakar survives assassination attempt in Port Harcourt', sources: [{ name: 'Al Jazeera', tier: 2, url: 'https://www.aljazeera.com/x' }] },
  ],
});

describe('post content on real-shape data', () => {
  it('before/after: Nigeria conflict story no longer carries population, GDP and inflation', () => {
    const t = ngTracker();
    const [u] = hourlyUpdatesFor(t, NG_NOW);
    const m = formatUpdateMessage(u, t, { now: NG_NOW });
    expect(m.split('\n')[0]).toBe('🏛️ <b>Nigeria</b> · tracker update');
    expect(m).not.toContain('History Tracker');
    expect(m).not.toMatch(/Population|Nominal GDP|Inflation/);
    // The conflict KPI is about the story but was last verified on Jul 11:
    // five months old under a Dec 14 story, so it is left out (2026-12 audit).
    expect(m).not.toContain('Conflict Fatalities');
    expect(m).toContain('Source: South China Morning Post (AFP) · tier 2, major outlet');
    expect(m).toContain("Marked unverified: below Watchboard's sourcing bar so far.");
    expect(m).toContain('href="https://watchboard.dev/nigeria/events/2026-12-14-nigeria-deadliest-conflict-country-after-ukraine-dec-2026/?utm_source=telegram&utm_medium=channel&utm_campaign=tracker_update"');
    expect(visibleLength(m)).toBeLessThanOrEqual(CAPTION_LIMIT);
  });

  it('links the tracker, not the event page, while the event page is not deployed', () => {
    const t = ngTracker();
    const [u] = hourlyUpdatesFor(t, NG_NOW);
    const m = formatUpdateMessage(u, t, { now: NG_NOW, eventLive: false });
    expect(m).not.toContain('/events/');
    expect(m).toContain('href="https://watchboard.dev/nigeria/?utm_source=telegram');
    // The sources line still comes from the event.
    expect(m).toContain('tier 2, major outlet');
  });
});

describe('tidySummary', () => {
  it('drops the "Breaking:" prefix and keeps a complete summary as written', () => {
    expect(tidySummary('Breaking: Strikes on Natanz.')).toBe('Strikes on Natanz.');
    expect(tidySummary(NG_SUMMARY)).toBe(NG_SUMMARY);
  });

  it('trims a summary the old writer cut at 200 characters back to a whole sentence or word', () => {
    const first = 'The first sentence is complete, and it is long enough to be more than half of the two hundred characters kept.';
    const cut = (first + ' The second one runs on and on'.repeat(10)).slice(0, 200);
    expect(cut).toHaveLength(200);
    expect(tidySummary(cut)).toBe(first);
    const oneSentence = ('Word '.repeat(60)).slice(0, 199) + 'x';
    expect(oneSentence).toHaveLength(200);
    expect(tidySummary(oneSentence)).toMatch(/Word…$/);
  });
});

describe('eventForUpdate', () => {
  const u = (extra: Partial<HourlyUpdate> = {}): HourlyUpdate => ({
    key: 'k', tracker: 'nigeria', generatedAt: '2026-12-14T11:34:02Z', date: '2026-12-14', summary: NG_SUMMARY, ...extra,
  });

  it('takes the event the digest recorded', () => {
    const t = ngTracker();
    expect(eventForUpdate(u({ eventIds: ['atiku-assassination-attempt-port-harcourt'] }), t)).toMatchObject({
      how: 'recorded', event: { id: 'atiku-assassination-attempt-port-harcourt' },
    });
  });

  it('with several recorded ids, takes the event the summary is about, not the first (Yemen, 2026-12-18)', () => {
    // Real digest: the Bedouin tents note recorded the Saudi interception
    // first, and the Spanish channel (messages 20 and 24) linked that one.
    const yemen: TrackerLike = {
      slug: 'yemen-conflict', name: 'Yemen Conflict Tracker', shortName: 'Yemen', digests: [], kpis: [],
      events: [
        { id: 'saudi-intercepts-houthi-cruise-missile-riyadh-dec-16', year: 'Dec 16, 2026', partitionDate: '2026-12-16', title: 'Saudi Arabia intercepts Houthi cruise missile fired toward Riyadh' },
        { id: 'houthi-media-bedouin-tents-attack-13-killed-dec-16', year: 'Dec 16, 2026', partitionDate: '2026-12-16', title: 'Houthi media says 13 killed in attack on Bedouin tents; Reuters notes report unconfirmed' },
        { id: 'houthi-attack-saudi-power-plant-outage-dec-17', year: 'Dec 17, 2026', partitionDate: '2026-12-17', title: 'Houthi attack on Saudi power plant causes limited outage, Al Jazeera reports' },
      ],
    };
    const upd: HourlyUpdate = {
      key: 'k', tracker: 'yemen-conflict', generatedAt: '2026-12-18T02:46:09.027Z', date: '2026-12-18',
      summary: 'Houthi media said 13 people were killed in an attack on Bedouin tents in Yemen on 16 December 2026; Reuters said the report was unconfirmed.',
      eventIds: ['saudi-intercepts-houthi-cruise-missile-riyadh-dec-16', 'houthi-media-bedouin-tents-attack-13-killed-dec-16'],
    };
    expect(eventForUpdate(upd, yemen)).toMatchObject({ how: 'recorded', event: { id: 'houthi-media-bedouin-tents-attack-13-killed-dec-16' } });
    expect(formatUpdateMessage(upd, yemen, { now: new Date('2026-12-18T03:00:00Z') })).toContain('/yemen-conflict/events/2026-12-16-houthi-media-bedouin-tents-attack-13-killed-dec-16/');
    // Neither recorded event is what the text says: the tracker, not a guess.
    expect(eventForUpdate({ ...upd, summary: 'Fighting continued around Marib overnight, local officials said.' }, yemen)).toBeNull();
    // One recorded id is still taken as recorded, whatever the wording.
    expect(eventForUpdate({ ...upd, eventIds: [upd.eventIds![0]] }, yemen)).toMatchObject({ event: { id: 'saudi-intercepts-houthi-cruise-missile-riyadh-dec-16' } });
  });

  it('ignores a recorded id that is not filed near the digest date (renamed or old event)', () => {
    const t = { ...ngTracker(), events: [...ngTracker().events!, { id: 'old', partitionDate: '2026-10-01', title: 'x' }] };
    // Falls through to title matching, which finds the real one.
    expect(eventForUpdate(u({ eventIds: ['old'] }), t)).toMatchObject({ how: 'matched', event: { id: NG_EVENT.id } });
  });

  it('matches older digests by title words, and gives up when unsure', () => {
    const t = ngTracker();
    expect(eventForUpdate(u(), t)).toMatchObject({ how: 'matched', event: { id: NG_EVENT.id } });
    expect(eventForUpdate(u({ summary: 'Lagos traffic changes announced for the holidays.' }), t)).toBeNull();
    // Two equally good candidates: no guess.
    const twin = { ...NG_EVENT, id: 'twin' };
    expect(eventForUpdate(u(), { ...t, events: [NG_EVENT, twin] })).toBeNull();
    // An event from a week before the digest is not this update.
    expect(eventForUpdate(u({ date: '2026-12-21' }), t)).toBeNull();
  });
});

describe('event pages and tiers', () => {
  it('builds the permalink the event page route builds (date from year, partial years from the partition)', () => {
    expect(eventUrl('nigeria', NG_EVENT)).toBe('https://watchboard.dev/nigeria/events/2026-12-14-nigeria-deadliest-conflict-country-after-ukraine-dec-2026/?utm_source=telegram&utm_medium=channel&utm_campaign=tracker_update');
    expect(eventPageDate({ id: 'a', year: '2026', partitionDate: '2026-12-03' })).toBe('2026-12-03');
    expect(eventPageDate({ id: 'a', year: 'Dec 2', partitionDate: '2026-12-03' })).toBe('2026-12-02');
    expect(eventUrl('x', { id: 'Mixed_Case ID', year: 'Dec 3, 2026', partitionDate: '2026-12-03' })).toContain('/x/events/2026-12-03-mixed-case-id/');
    expect(eventUrl('x', { id: 'a', year: 'winter', partitionDate: '2026-12-03' })).toBeNull();
  });

  it('never rates a source better than the fixed tier table', () => {
    expect(sourceTier({ name: 'Google News', tier: 1, url: 'https://news.google.com/rss/articles/x' })).toBe(4);
    expect(sourceTier({ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/world/x' })).toBe(2);
    expect(sourceTier({ name: 'Reuters', tier: 3, url: 'https://www.reuters.com/world/x' })).toBe(3);
    expect(sourceTier({ name: 'Some ministry', tier: 1 })).toBe(1);
    expect(bestTier({ partitionDate: '2026-12-14', sources: [{ name: 'X', tier: 3, url: 'https://www.hrw.org/x' }, { name: 'AP', tier: 2, url: 'https://apnews.com/x' }] })).toBe(2);
    expect(bestTier({ partitionDate: '2026-12-14' })).toBeNull();
  });
});

describe('relevantKpis', () => {
  // The real Nigeria KPIs, re-verified this month, for the matching rules.
  const fresh = (d: string) => NG_KPIS.map((k) => ({ ...k, lastUpdated: d }));
  const t = { ...ngTracker(), kpis: fresh('2026-12-01') };

  it('leaves out KPIs last verified more than 30 days ago, or never dated', () => {
    expect(relevantKpis(NG_SUMMARY, ngTracker(), NG_NOW)).toEqual([]);
    expect(relevantKpis(NG_SUMMARY, { ...t, kpis: fresh('2026-11-13') }, NG_NOW)).toEqual([]);
    expect(relevantKpis(NG_SUMMARY, { ...t, kpis: fresh('2026-11-15') }, NG_NOW).map((k) => k.id)).toEqual(['kpi-conflict']);
    expect(relevantKpis(NG_SUMMARY, { ...t, kpis: NG_KPIS.map(({ lastUpdated: _drop, ...k }) => k) }, NG_NOW)).toEqual([]);
  });

  it('keeps the KPIs the update is about, and none that only moved this week', () => {
    expect(relevantKpis(NG_SUMMARY, t, NG_NOW).map((k) => k.id)).toEqual(['kpi-conflict']);
    expect(relevantKpis('Nigeria inflation eased in November, the statistics bureau said.', t, NG_NOW).map((k) => k.id)).toEqual(['kpi-inflation']);
    const moved = { ...t, kpis: [...t.kpis, { id: 'kpi-naira', label: 'Naira/USD', value: '₦1,380', lastUpdated: '2026-12-12', deltaDetail: { value: 12, direction: 'up' } }] };
    expect(relevantKpis(NG_SUMMARY, moved, NG_NOW).map((k) => k.id)).toEqual(['kpi-conflict']);
    expect(relevantKpis('Lagos traffic changes announced.', t, NG_NOW)).toEqual([]);
  });

  it('does not match on years, on the tracker name or on one word of a longer label', () => {
    // "(Sep 2026)" vs "14 December 2026"; "Nigeria" is the tracker's name.
    expect(contentWords('14 December 2026')).toEqual(new Set());
    expect(relevantKpis('Nigeria: something in 2026 happened.', t, NG_NOW)).toEqual([]);
    const myanmar: TrackerLike = { slug: 'myanmar-civil-war', name: 'Myanmar', digests: [], kpis: [{ label: '2025 Humanitarian Plan Funded', value: '26%' }] };
    expect(relevantKpis("Myanmar's government prepares a new peace plan.", myanmar, NG_NOW)).toEqual([]);
  });

  it('a shared figure is enough', () => {
    const k = { ...t, kpis: [{ id: 'cases', label: 'Confirmed cases', value: '13,000', lastUpdated: '2026-12-13' }] };
    expect(relevantKpis('Cases passed 13,000 on Friday.', k, NG_NOW).map((x) => x.id)).toEqual(['cases']);
  });

  it('skips day counters, whose stored value goes stale', () => {
    const k = { ...t, kpis: [
      { id: 'd1', label: 'Days since inauguration', value: '219', lastUpdated: '2026-12-13', deltaDetail: { value: 1 } },
      { id: 'd2', label: 'War day', value: '290', dayCounter: { from: 'startDate' }, lastUpdated: '2026-12-13', deltaDetail: { value: 1 } },
    ] };
    expect(relevantKpis('War enters day 291 with no inauguration in sight.', k, NG_NOW)).toEqual([]);
  });

  it('treats words in a fifth of the tracker\'s recent event titles as its topic', () => {
    const events: EventLike[] = Array.from({ length: 10 }, (_, i) => ({
      id: `e${i}`, partitionDate: '2026-12-10', title: i < 3 ? `Houthi attack number ${i} on shipping` : `Unrelated story ${i} about ports`,
    }));
    const yemen: TrackerLike = { slug: 'yemen-conflict', name: 'Yemen Conflict', digests: [], kpis: [{ label: 'Houthi fighters killed', value: '50+' }], events };
    expect(topicWords(yemen).has('houthi')).toBe(true);
    expect(relevantKpis('Houthis say a hospital was hit.', yemen, NG_NOW)).toEqual([]);
  });

  it('dates "as of" with the year only outside the current one', () => {
    expect(asOfLabel('2026-07-11', NG_NOW)).toBe('Jul 11');
    expect(asOfLabel('2025-07-11T10:00:00Z', NG_NOW)).toBe('Jul 11, 2025');
    expect(asOfLabel(undefined, NG_NOW)).toBeNull();
  });
});

describe('displayName', () => {
  it('prefers the short name, else drops a trailing "Tracker"', () => {
    expect(displayName({ slug: 'nigeria', name: 'Nigeria History Tracker', shortName: 'Nigeria' })).toBe('Nigeria');
    expect(displayName({ slug: 'nigeria', name: 'Nigeria History Tracker' })).toBe('Nigeria');
    expect(displayName({ slug: 'x', name: 'Sudan Conflict Tracker' })).toBe('Sudan Conflict');
    expect(displayName({ slug: 'x' })).toBe('x');
  });
});

describe('updatePriority', () => {
  const ev = (id: string, tier: number, url: string, status?: string): EventLike => ({
    id, year: 'Dec 8, 2026', partitionDate: '2026-12-08', title: `story ${id}`, status, sources: [{ name: id, tier, url }],
  });
  const t = (slug: string, e: EventLike): TrackerLike => ({ slug, name: slug, digests: [], kpis: [], events: [e] });
  const up = (slug: string, id: string, at = '2026-12-08T18:00:00Z'): HourlyUpdate => ({
    key: updateKey(slug, at), tracker: slug, generatedAt: at, date: '2026-12-08', summary: 's', eventIds: [id],
  });

  it('ranks official over major outlet over unverified, then penalises a tracker posted recently', () => {
    const official = updatePriority(up('a', 'gov'), t('a', ev('gov', 1, 'https://www.state.gov/x')), NOW, { activity: 0 });
    const outlet = updatePriority(up('b', 'ap'), t('b', ev('ap', 2, 'https://apnews.com/x')), NOW, { activity: 0 });
    const unverified = updatePriority(up('c', 'ap2'), t('c', ev('ap2', 2, 'https://apnews.com/y', 'unverified')), NOW, { activity: 0 });
    expect(official).toBeGreaterThan(outlet);
    expect(outlet).toBeGreaterThan(unverified);
    const repeat = updatePriority(up('b', 'ap'), t('b', ev('ap', 2, 'https://apnews.com/x')), NOW, { activity: 0, postedRecently: new Set(['b']) });
    expect(repeat).toBeLessThan(outlet);
  });

  it('activity and recency break ties between equal sources', () => {
    const tb = t('b', ev('ap', 2, 'https://apnews.com/x'));
    expect(updatePriority(up('b', 'ap'), tb, NOW, { activity: 80 })).toBeGreaterThan(updatePriority(up('b', 'ap'), tb, NOW, { activity: 10 }));
    expect(updatePriority(up('b', 'ap', '2026-12-08T18:20:00Z'), tb, NOW, { activity: 10 }))
      .toBeGreaterThan(updatePriority(up('b', 'ap', '2026-12-08T08:00:00Z'), tb, NOW, { activity: 10 }));
  });

  it('recentlyPosted counts sent and unknown posts of the window only', () => {
    const log: SentLog = { entries: [
      { key: 'hourly::a::1', status: 'sent', sentAt: '2026-12-08T10:00:00Z' },
      { key: 'hourly::b::1', status: 'unknown', sentAt: '2026-12-08T10:00:00Z' },
      { key: 'hourly::c::1', status: 'capped', sentAt: '2026-12-08T10:00:00Z' },
      { key: 'hourly::d::1', status: 'sent', sentAt: '2026-12-07T10:00:00Z' },
    ] };
    expect([...recentlyPosted(log, NOW)].sort()).toEqual(['a', 'b']);
  });
});

function fakeFetch(replies: Array<{ status: number; body: unknown } | Error>) {
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ method: String(url).split('/').pop()!, body: JSON.parse(String(init.body)) });
    const r = replies.shift() ?? { status: 200, body: { ok: true, result: { message_id: 1 } } };
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

const ok = (id: number) => ({ status: 200, body: { ok: true, result: { message_id: id } } });

describe('sendUpdate', () => {
  const base = { token: 'T', chatId: '-100public', text: '<b>hi</b>', photoUrl: 'https://watchboard.dev/og/a.png' };

  it('sends the card as a photo with the text as an HTML caption', async () => {
    const f = fakeFetch([ok(7)]);
    expect(await sendUpdate({ ...base, fetchFn: f.fetchFn })).toMatchObject({ status: 'sent', messageId: 7, viaPhoto: true });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]).toMatchObject({ method: 'sendPhoto', body: { chat_id: '-100public', caption: '<b>hi</b>', parse_mode: 'HTML' } });
  });

  it('falls back to text only when the photo is rejected (nothing went public)', async () => {
    const f = fakeFetch([{ status: 400, body: { ok: false } }, ok(8)]);
    expect(await sendUpdate({ ...base, fetchFn: f.fetchFn })).toMatchObject({ status: 'sent', messageId: 8 });
    expect(f.calls.map((c) => c.method)).toEqual(['sendPhoto', 'sendMessage']);
  });

  it('never retries as text after an unknown photo outcome (it may be public)', async () => {
    for (const reply of [{ status: 502, body: null }, new Error('ETIMEDOUT')]) {
      const f = fakeFetch([reply]);
      expect((await sendUpdate({ ...base, fetchFn: f.fetchFn })).status).toBe('unknown');
      expect(f.calls).toHaveLength(1);
    }
  });
});

describe('runChannelUpdates', () => {
  const env = { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100public', TELEGRAM_ALERT_CHAT_ID: '-100ops' };
  const harness = (trackers: TrackerLike[], replies: Parameters<typeof fakeFetch>[0], initial: SentLog = { entries: [] }, deps: Partial<Parameters<typeof runChannelUpdates>[0]> = {}) => {
    let log = initial;
    const saves: SentLog[] = [];
    const alerts: string[] = [];
    const lines: string[] = [];
    const f = fakeFetch(replies);
    const probes: string[] = [];
    let live = true;
    let clock = NOW;
    const run = (e: Record<string, string | undefined> = env) => runChannelUpdates({
      env: e, loadTrackers: () => trackers, loadSentLog: () => log,
      saveSentLog: (l) => { log = l; saves.push(l); }, alert: (m) => alerts.push(m),
      fetchFn: f.fetchFn, now: () => clock, log: (m) => lines.push(m), sleep: async () => {},
      isLive: async (url) => { probes.push(url); return live; },
      relevanceMin: 0, ...deps,
    });
    return { run, f, alerts, lines, saves, probes, setLive: (v: boolean) => { live = v; }, setNow: (d: Date) => { clock = d; }, get log() { return log; } };
  };

  it('posts each new hourly update once and a re-run posts nothing', async () => {
    const h = harness([
      tracker('iran-conflict', [breaking('2026-12-08T17:56:39Z', 'A')]),
      tracker('ukraine-war', [breaking('2026-12-08T17:56:36Z', 'B')]),
    ], [ok(11), ok(12)]);
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(2);
    expect(h.f.calls.every((c) => c.body.chat_id === '-100public')).toBe(true);
    expect(h.log.entries.map((e) => [e.key, e.status, e.telegramMessageId])).toEqual([
      ['hourly::iran-conflict::2026-12-08T17:56:39Z', 'sent', 11],
      ['hourly::ukraine-war::2026-12-08T17:56:36Z', 'sent', 12],
    ]);
    // Saved after each send, not once at the end.
    expect(h.saves).toHaveLength(2);
    expect(h.alerts).toEqual([]);

    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(2);
  });

  it('posts the same story once across trackers, in one run and in the next (ukraine / ukraine-war, 2026-12-18)', async () => {
    // Real digests: both trackers wrote the same summary 13 s apart.
    const ZEL = "Ukrainian President Zelensky called Trump's remark that Ukraine does not want a peace deal 'nonsense', BBC reported on 17 December 2026.";
    const bbc = 'https://www.bbc.com/news/articles/c0zelensky';
    const ev = (id: string) => ({ id, year: 'Dec 17, 2026', partitionDate: '2026-12-08', title: 'Zelensky calls Trump claim that Ukraine does not want a peace deal nonsense', sources: [{ name: 'BBC', url: bbc, tier: 2 }] });
    const ua = tracker('ukraine', [{ ...breaking('2026-12-08T18:00:30Z', ZEL), eventIds: ['zelensky-calls-trump-no-peace-deal-claim-nonsense'] }], { events: [ev('zelensky-calls-trump-no-peace-deal-claim-nonsense')] });
    const uw = tracker('ukraine-war', [{ ...breaking('2026-12-08T18:00:39Z', ZEL), eventIds: ['zelensky-rejects-trump-no-peace-deal-claim-dec-2026'] }], { events: [ev('zelensky-rejects-trump-no-peace-deal-claim-dec-2026')] });
    const h = harness([ua, uw], [ok(31), ok(32)]);
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(1);
    expect(h.log.entries.map((e) => e.status).sort()).toEqual(['duplicate', 'sent']);
    expect(h.log.entries.find((e) => e.status === 'duplicate')!.reason).toMatch(/^same story as hourly::/);

    // Next run: the sibling's later copy (another source URL, same words) is not posted either.
    const later = tracker('ukraine-war', [{ ...breaking('2026-12-08T18:20:00Z', ZEL) }]);
    const h2 = harness([later], [ok(33)], h.log);
    expect(await h2.run()).toBe(0);
    expect(h2.f.calls).toHaveLength(0);
    expect(h2.log.entries.at(-1)).toMatchObject({ status: 'duplicate' });

    // Under the bar: the original waits, so its copy waits too, not a
    // duplicate of something nobody saw (Saudi/Jazan, 2026-12-19).
    const full = { entries: Array.from({ length: 10 }, (_, i) => ({ key: `k${i}`, status: 'sent' as const, sentAt: NOW.toISOString() })) };
    const low = (t: TrackerLike) => ({ ...t, events: t.events!.map((e) => ({ ...e, sources: [{ name: 'Telegram channel', url: 'https://t.me/x/1', tier: 4 }] })) });
    const h4 = harness([low(ua), low(uw)], [], full, { relevanceMin: undefined });
    expect(await h4.run()).toBe(0);
    expect(h4.f.calls).toHaveLength(0);
    expect(h4.log.entries).toHaveLength(10);
    const h5 = harness([ua, uw], [ok(35)], full);
    expect(await h5.run()).toBe(0);
    expect(h5.log.entries.slice(10).map((e) => e.status).sort()).toEqual(['duplicate', 'sent']);

    // A different story of the sibling tracker still goes out.
    const other = tracker('ukraine-war', [{ ...breaking('2026-12-08T18:20:00Z', 'Ukraine reportedly struck the Ilsky oil refinery in southern Russia overnight, The Kyiv Independent reported.') }]);
    const h3 = harness([other], [ok(34)], h.log);
    expect(await h3.run()).toBe(0);
    expect(h3.f.calls).toHaveLength(1);
  });

  it('a rejected post is recorded, alerted privately, fails the run and is not retried', async () => {
    const h = harness([tracker('a', [breaking('2026-12-08T18:00:00Z')])], [{ status: 400, body: {} }, { status: 400, body: {} }]);
    expect(await h.run()).toBe(1);
    expect(h.log.entries[0]).toMatchObject({ status: 'rejected', reason: 'HTTP 400' });
    expect(h.alerts).toHaveLength(1);
    expect(h.alerts[0]).toMatch(/rejected.*\ba\b/);
    expect(h.lines.some((l) => l.startsWith('::error::'))).toBe(true);
    const calls = h.f.calls.length;
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(calls);
  });

  it('an unknown outcome is recorded as uncertain, alerted, and never retried', async () => {
    const h = harness([tracker('a', [breaking('2026-12-08T18:00:00Z')])], [new Error('ETIMEDOUT')]);
    expect(await h.run()).toBe(1);
    expect(h.log.entries[0]).toMatchObject({ status: 'unknown' });
    expect(h.alerts[0]).toMatch(/outcome unknown/);
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(1);
  });

  it('updates over the per-run cap wait for the next run instead of being dropped', async () => {
    const trackers = ['a', 'b', 'c', 'd', 'e'].map((s, i) => tracker(s, [breaking(`2026-12-08T17:5${i}:00Z`, `Distinct story number ${s} about ${s}${s}${s}`)]));
    const h = harness(trackers, []);
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(MAX_PER_RUN);
    expect(h.log.entries.filter((e) => e.status === 'capped')).toEqual([]);
    expect(h.lines.filter((l) => /\] waiting \(for room/.test(l))).toHaveLength(2);
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(5);
    expect(h.log.entries.map((e) => e.status)).toEqual(['sent', 'sent', 'sent', 'sent', 'sent']);
  });

  // Owner decision 2026-12-22: a relevance bar, no daily maximum. A tier 1-2
  // source alone no longer earns a post; what stays under the bar is in the
  // evening roundup, and a story other outlets pick up goes out on its own.
  it('posts what reaches the bar whatever the day already posted; the rest go to one evening roundup, best first', async () => {
    const mk = (slug: string, at: string, title: string, url: string, tier: number) => tracker(slug, [{ ...breaking(at, title), eventIds: [`${slug}-ev`] }], {
      events: [{ id: `${slug}-ev`, year: 'Dec 8, 2026', partitionDate: '2026-12-08', title, sources: [{ name: slug, tier, url }] }],
    });
    const trackers = [
      mk('yemen-conflict', '2026-12-08T17:10:00Z', 'Strike on a camp near Sanaa kills at least 60', 'https://apnews.com/y', 2),
      mk('spain', '2026-12-08T17:20:00Z', 'Vox confirms it will vote to make Feijoo prime minister', 'https://www.reuters.com/s', 2),
      mk('brazil', '2026-12-08T17:25:00Z', 'Lula names diplomat Audo Faleiro as foreign minister', 'https://www.reuters.com/b', 2),
      mk('germany', '2026-12-08T17:30:00Z', 'Germany arrests two men over planned arson attack', 'https://www.dw.com/g', 2),
    ];
    const busy = { entries: Array.from({ length: 60 }, (_, i) => ({ key: `k${i}`, status: 'sent' as const, sentAt: '2026-12-08T17:39:00Z' })) };
    const outlets = new Map([['brazil/brazil-ev', 1]]);
    const h = harness(trackers, [ok(70), ok(71), ok(72)], busy, { relevanceMin: undefined, countOutlets: () => outlets });
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(1);
    expect(String(h.f.calls[0].body.caption)).toContain('kills at least 60');
    expect(h.lines.some((l) => /waiting \(under the bar.*: spain .*relevance 0/.test(l))).toBe(true);
    // Nine outlets now carry the nomination: it gets its own post.
    outlets.set('brazil/brazil-ev', 9);
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(2);
    expect(String(h.f.calls[1].body.caption)).toContain('Lula names');
    h.setNow(new Date('2026-12-08T20:41:00Z'));
    expect(await h.run()).toBe(0);
    expect(h.f.calls.map((c) => c.method)).toEqual(['sendPhoto', 'sendPhoto', 'sendMessage']);
    const roundup = String(h.f.calls[2].body.text);
    // Without a sound: nothing in it was urgent.
    expect(h.f.calls[2].body.disable_notification).toBe(true);
    expect(h.f.calls[0].body.disable_notification).toBeUndefined();
    expect(roundup.indexOf('Germany arrests')).toBeGreaterThan(0);
    expect(roundup.indexOf('Vox confirms')).toBeGreaterThan(roundup.indexOf('Germany arrests'));
    expect(h.log.entries.slice(60).map((e) => [e.key.split('::')[1], e.status])).toEqual([
      ['yemen-conflict', 'sent'], ['brazil', 'sent'], ['2026-12-08', 'sent'], ['germany', 'roundup'], ['spain', 'roundup'],
    ]);
    // Once a day: a later run sends neither the roundup nor its items again.
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(3);
  });

  it('a failure to count outlets warns and falls back to the cited sources', async () => {
    const h = harness([tracker('a', [{ ...breaking('2026-12-08T17:00:00Z', 'Strike kills 60 people in the town'), eventIds: ['s'] }], {
      events: [{ id: 's', year: 'Dec 8, 2026', partitionDate: '2026-12-08', title: 'Strike kills 60 people in the town', sources: [{ name: 'AP', tier: 2, url: 'https://apnews.com/s' }] }],
    })], [ok(1)], { entries: [] },
      { relevanceMin: undefined, countOutlets: () => { throw new Error('no log'); } });
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(1);
    expect(h.lines.some((l) => l.startsWith('::warning::') && /count the outlets/.test(l))).toBe(true);
  });

  it('the same article is not posted again two days later; a similar summary may be', async () => {
    const mk = (url: string) => tracker('lebanon', [{ ...breaking('2026-12-08T17:00:00Z', 'Macron arrives in Lebanon to spend Christmas with French peacekeepers'), eventIds: ['m'] }], {
      events: [{ id: 'm', year: 'Dec 8, 2026', partitionDate: '2026-12-08', title: 'Macron arrives in Lebanon', sources: [{ name: 'AFP', tier: 2, url }] }],
    });
    const first = harness([mk('https://www.france24.com/en/middle-east/20261206-macron-arrives-in-lebanon')], [ok(1)]);
    await first.run();
    const old = { entries: [{ ...first.log.entries[0], key: 'hourly::lebanon::2026-12-06T17:00:00Z', sentAt: '2026-12-06T17:05:00Z', post: { ...first.log.entries[0].post!, touchedAt: '2026-12-06T17:05:00Z' } }] };
    const again = harness([mk('https://www.france24.com/en/middle-east/20261206-macron-arrives-in-lebanon')], [ok(2)], old);
    await again.run();
    expect(again.f.calls).toHaveLength(0);
    const other = harness([mk('https://www.lemonde.fr/en/international/article/2026/12/08/macron-meets-peacekeepers.html')], [ok(3)], old);
    await other.run();
    expect(other.f.calls).toHaveLength(1);
  });

  it('links the event page once it is deployed, the tracker page before', async () => {
    const withEvent = (slug: string, at: string) => tracker(slug, [{ ...breaking(at, 'Strike on depot'), eventIds: [`${slug}-depot`] }], {
      events: [{ id: `${slug}-depot`, year: 'Dec 8, 2026', partitionDate: '2026-12-08', title: 'Strike on depot', sources: [{ name: 'AP', tier: 2, url: 'https://apnews.com/x' }] }],
    });
    const h = harness([withEvent('a', '2026-12-08T18:00:00Z')], [ok(1)]);
    expect(await h.run()).toBe(0);
    expect(h.probes).toEqual(['https://watchboard.dev/a/events/2026-12-08-a-depot/?utm_source=telegram&utm_medium=channel&utm_campaign=tracker_update']);
    expect(h.f.calls[0].body.caption).toContain(`href="${h.probes[0]}"`);

    const g = harness([withEvent('b', '2026-12-08T18:00:00Z')], [ok(2)]);
    g.setLive(false);
    expect(await g.run()).toBe(0);
    expect(g.f.calls[0].body.caption).not.toContain('/events/');
    expect(g.f.calls[0].body.caption).toContain('href="https://watchboard.dev/b/?utm_source=telegram');
    expect(g.lines.some((l) => /not deployed yet/.test(l))).toBe(true);
    // Recorded as sent like any other post.
    expect(g.log.entries).toEqual([expect.objectContaining({ status: 'sent', telegramMessageId: 2 })]);
  });

  it('over the cap, posts the best-sourced updates instead of the newest', async () => {
    const at = (i: number) => `2026-12-08T17:5${i}:00Z`;
    const mk = (slug: string, i: number, tier: number, url: string) => tracker(slug, [{ ...breaking(at(i), `Story ${slug}`), eventIds: [slug] }], {
      events: [{ id: slug, year: 'Dec 8, 2026', partitionDate: '2026-12-08', title: `Story ${slug}`, sources: [{ name: slug, tier, url }] }],
    });
    // Newest first would be e, d, c; the tier-1 and tier-2 stories are older.
    const trackers = [
      mk('a', 0, 1, 'https://www.state.gov/x'), mk('b', 1, 2, 'https://apnews.com/x'), mk('c', 2, 4, 'https://news.google.com/x'),
      mk('d', 3, 4, 'https://x.com/x'), mk('e', 4, 2, 'https://www.reuters.com/x'),
    ];
    const h = harness(trackers, []);
    expect(await h.run()).toBe(0);
    expect(h.log.entries.filter((e) => e.status === 'sent').map((e) => e.key.split('::')[1]).sort()).toEqual(['a', 'b', 'e']);
    expect(h.lines.filter((l) => /\] waiting \(for room/.test(l)).map((l) => l.match(/: (\w) \(/)?.[1]).sort()).toEqual(['c', 'd']);
  });

  it('without secrets it warns and posts nothing', async () => {
    const h = harness([tracker('a', [breaking('2026-12-08T18:00:00Z')])], []);
    expect(await h.run({})).toBe(0);
    expect(h.f.calls).toHaveLength(0);
    expect(h.lines[0]).toMatch(/^::warning::.*not set/);
  });

  it('refuses to run when the ops chat and the public channel are the same chat', async () => {
    const h = harness([tracker('a', [breaking('2026-12-08T18:00:00Z')])], []);
    expect(await h.run({ ...env, TELEGRAM_ALERT_CHAT_ID: '-100public' })).toBe(1);
    expect(h.f.calls).toHaveLength(0);
  });
});

// ── Spanish channel (2026-12-15) ────────────────────────────────────────────

describe('Spanish channel: tracker updates', () => {
  const ES = 'Irán dispara misiles contra una base de EE. UU. en Qatar; el Pentágono reporta 1,200 muertos.';
  const withEs = (generatedAt: string, summary: string, summaryEs?: string) => ({ ...breaking(generatedAt, summary), ...(summaryEs ? { summaryEs } : {}) });

  it('hourlyUpdatesFor carries the Spanish summary when the digest has one', () => {
    const t = tracker('iran-conflict', [withEs('2026-12-08T17:56:39Z', 'Iran fires missiles at a US base in Qatar', ES), breaking('2026-12-08T17:00:00Z', 'No Spanish')]);
    const u = hourlyUpdatesFor(t, NOW);
    expect(u[0].summaryEs).toBe(ES);
    expect(u[1].summaryEs).toBeUndefined();
  });

  it('formats a Spanish message: Spanish labels, Spanish summary, /es/ tracker page, Spanish AI label, no English line', () => {
    const t = tracker('iran-conflict', [], { shortName: 'Iran', kpis: [] });
    const [u] = hourlyUpdatesFor(tracker('iran-conflict', [withEs('2026-12-08T17:56:39Z', 'Iran fires missiles at a US base in Qatar', ES)]), NOW);
    const html = formatUpdateMessageEs(u, t, { now: NOW });
    // The Spanish name, not the English short name (2026-12 audit: "Yemen Conflict" over Spanish text).
    expect(html.split('\n')[0]).toBe('⚔️ <b>Conflicto con Irán</b> · novedad del tema');
    expect(html).toContain(ES);
    expect(html).toContain('href="https://watchboard.dev/es/iran-conflict/?utm_source=telegram_es&utm_medium=channel&utm_campaign=tracker_update"');
    expect(html).toContain(disclosureLine({ format: 'html', locale: 'es' }));
    expect(html).not.toMatch(/tracker update|Timeline, sources|Source:|AI-generated/);
    expect(visibleLength(html)).toBeLessThanOrEqual(CAPTION_LIMIT);
  });

  it('the event page (English only) is marked as such, with Spanish source tiers', () => {
    const ev: EventLike = { id: 'iran-strikes-qatar', year: 'Dec 8, 2026', title: 'Iran fires missiles at US base in Qatar', partitionDate: '2026-12-08', sources: [{ name: 'Reuters', url: 'https://www.reuters.com/x', tier: 2 }] };
    const t = tracker('iran-conflict', [], { shortName: 'Iran', kpis: [], events: [ev] });
    const u: HourlyUpdate = { key: 'k', tracker: 'iran-conflict', generatedAt: '2026-12-08T17:56:39Z', date: '2026-12-08', summary: 'Iran fires missiles at a US base in Qatar', summaryEs: ES, eventIds: ['iran-strikes-qatar'] };
    const html = formatUpdateMessageEs(u, t, { now: NOW });
    expect(html).toContain('Fuente: Reuters · tier 2, medio importante');
    expect(html).toMatch(/<a href="https:\/\/watchboard\.dev\/iran-conflict\/events\/[^"]+utm_source=telegram_es[^"]*">Página del evento en Watchboard \(en inglés\): fuentes, tiers y cronología<\/a>/);
  });

  it('KPI lines only from the served Spanish translation, matched by id; none without it', () => {
    const en: KpiLike[] = [{ id: 'killed', label: 'Killed', value: '1,200', lastUpdated: '2026-12-08', deltaDetail: { value: 40 } }];
    expect(spanishKpis(en, null)).toEqual([]);
    expect(spanishKpis(en, [{ id: 'other', label: 'Otro', value: '1' }])).toEqual([]);
    const es: KpiLike[] = [{ id: 'killed', label: 'Muertos', value: '1,200', lastUpdated: '2026-12-08' }];
    expect(spanishKpis(en, es)).toEqual(es);
    const u: HourlyUpdate = { key: 'k', tracker: 'iran-conflict', generatedAt: '2026-12-08T17:56:39Z', summary: 'Pentagon says 1,200 killed', summaryEs: ES };
    const withServed = formatUpdateMessageEs(u, tracker('iran-conflict', [], { kpis: en, kpisEs: es }), { now: NOW });
    expect(withServed).toContain('Muertos: 1,200, al 8 dic');
    const without = formatUpdateMessageEs(u, tracker('iran-conflict', [], { kpis: en }), { now: NOW });
    expect(without).not.toMatch(/Killed|Muertos/);
  });

  it('cuts KPI labels at a space, never mid-word or at the "EE." of "EE. UU." (2026-12 audit)', () => {
    const label = 'Muertes acumuladas por ataques en territorio de EE. UU. y aliados';
    expect(clipAtSpace(label, 48)).toBe('Muertes acumuladas por ataques en territorio…');
    expect(clipAtSpace('Personas desplazadas internamente', 21)).toBe('Personas desplazadas…');
    expect(clipAtSpace('Ataques en EE. UU. y Canadá', 48)).toBe('Ataques en EE. UU. y Canadá');
    for (const n of [10, 15, 22, 30]) {
      const cut = clipAtSpace(label, n).replace(/…$/, '');
      expect(label.startsWith(cut) && (label.length === cut.length || label[cut.length] === ' '), `${n}: ${cut}`).toBe(true);
    }
  });

  it('shows no KPI whose value is English words (values are never translated)', () => {
    expect(valueIsLanguageNeutral('1,200 (per ministry)')).toBe(true);
    expect(valueIsLanguageNeutral('$5.1B')).toBe(true);
    expect(valueIsLanguageNeutral('23.5%')).toBe(true);
    expect(valueIsLanguageNeutral('18.3 million')).toBe(false);
    expect(valueIsLanguageNeutral('Ongoing')).toBe(false);
    const en: KpiLike[] = [
      { id: 'need', label: 'People in need', value: '18.3 million', lastUpdated: '2026-12-08' },
      { id: 'killed', label: 'Killed', value: '1,200', lastUpdated: '2026-12-08' },
    ];
    const es: KpiLike[] = [
      { id: 'need', label: 'Personas que necesitan ayuda', value: '18.3 million', lastUpdated: '2026-12-08' },
      { id: 'killed', label: 'Muertos', value: '1,200', lastUpdated: '2026-12-08' },
    ];
    expect(spanishKpis(en, es).map((k) => k.id)).toEqual(['killed']);
  });

  it('uses the Spanish tracker name, and the English short name for a tracker without one', () => {
    expect(displayNameEs({ slug: 'yemen-conflict', name: 'Yemen Conflict Tracker', shortName: 'Yemen Conflict' })).toBe('Conflicto en Yemen');
    expect(displayNameEs({ slug: 'saudi-arabia', shortName: 'Saudi Arabia' })).toBe('Arabia Saudita');
    expect(displayNameEs({ slug: 'brand-new-tracker', shortName: 'Brand New' })).toBe('Brand New');
  });

  const envEs = { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100public', TELEGRAM_CHANNEL_ID_ES: '-100publico', TELEGRAM_ALERT_CHAT_ID: '-100ops' };
  const runEs = (trackers: TrackerLike[], env: Record<string, string | undefined>, replies: Parameters<typeof fakeFetch>[0] = []) => {
    let log: SentLog = { entries: [] };
    const lines: string[] = [];
    const f = fakeFetch(replies);
    const go = () => runChannelUpdates({
      env, lang: 'es', loadTrackers: () => trackers, loadSentLog: () => log, saveSentLog: (l) => { log = l; },
      alert: () => {}, fetchFn: f.fetchFn, now: () => NOW, log: (m) => lines.push(m), sleep: async () => {}, isLive: async () => true, relevanceMin: 0,
    });
    return { go, f, lines, get log() { return log; } };
  };

  it('posts only updates with a Spanish summary, to the Spanish channel, in Spanish', async () => {
    const h = runEs([
      tracker('iran-conflict', [withEs('2026-12-08T17:56:39Z', 'Iran fires missiles at a US base in Qatar', ES)]),
      tracker('ukraine-war', [breaking('2026-12-08T17:56:36Z', 'English only update')]),
    ], envEs, [ok(21)]);
    expect(await h.go()).toBe(0);
    expect(h.f.calls).toHaveLength(1);
    expect(h.f.calls[0].body.chat_id).toBe('-100publico');
    expect(String(h.f.calls[0].body.caption ?? h.f.calls[0].body.text)).toContain(ES);
    expect(String(h.f.calls[0].body.caption ?? h.f.calls[0].body.text)).not.toContain('English only update');
    expect(h.log.entries.map((e) => e.key)).toEqual(['hourly::iran-conflict::2026-12-08T17:56:39Z']);
  });

  it('is a clean no-op with a warning without TELEGRAM_CHANNEL_ID_ES (never the English channel)', async () => {
    const h = runEs([tracker('a', [withEs('2026-12-08T18:00:00Z', 'x', ES)])], { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100public' });
    expect(await h.go()).toBe(0);
    expect(h.f.calls).toHaveLength(0);
    expect(h.log.entries).toEqual([]);
    expect(h.lines[0]).toMatch(/^::warning::TELEGRAM_CHANNEL_ID_ES not set/);
  });

  it('refuses a Spanish channel equal to the English channel or the ops chat', async () => {
    for (const bad of ['-100public', '-100ops']) {
      const h = runEs([tracker('a', [withEs('2026-12-08T18:00:00Z', 'x', ES)])], { ...envEs, TELEGRAM_CHANNEL_ID_ES: bad });
      expect(await h.go()).toBe(1);
      expect(h.f.calls).toHaveLength(0);
    }
  });

  it('the English run never posts the Spanish summary', async () => {
    let log: SentLog = { entries: [] };
    const f = fakeFetch([ok(1)]);
    await runChannelUpdates({
      env: envEs, loadTrackers: () => [tracker('a', [withEs('2026-12-08T18:00:00Z', 'Iran fires missiles at a US base in Qatar', ES)])],
      loadSentLog: () => log, saveSentLog: (l) => { log = l; }, alert: () => {}, fetchFn: f.fetchFn, now: () => NOW,
      log: () => {}, sleep: async () => {}, isLive: async () => true, relevanceMin: 0,
    });
    expect(f.calls[0].body.chat_id).toBe('-100public');
    expect(JSON.stringify(f.calls[0].body)).not.toContain('Irán');
  });

  it('keeps the same per-run limit as the English channel, on its own log', async () => {
    const trackers = ['a', 'b', 'c', 'd', 'e'].map((s, i) => tracker(s, [withEs(`2026-12-08T17:5${i}:00Z`, 'x', ES)]));
    const h = runEs(trackers, envEs, [ok(1), ok(2), ok(3)]);
    expect(await h.go()).toBe(0);
    expect(h.f.calls).toHaveLength(MAX_PER_RUN);
    expect(h.log.entries).toHaveLength(MAX_PER_RUN);
    expect(h.lines.filter((l) => /\] waiting \(for room/.test(l))).toHaveLength(5 - MAX_PER_RUN);
  });
});

// 2026-12-15: the verified update answers the light-scan alert of the same story.
describe('alertForUpdate: which alert an update confirms', () => {
  const at = '2026-12-08T18:00:00Z';
  const t = (sources: Array<{ name: string; url: string; tier?: number }> = [], title = 'Houthi missile strikes tanker in Red Sea') => tracker('yemen-war', [], {
    name: 'Yemen War', events: [{ id: 'ev1', year: 'Dec 8, 2026', partitionDate: '2026-12-08', title, sources }],
  });
  const u: HourlyUpdate = {
    key: updateKey('yemen-war', at), tracker: 'yemen-war', generatedAt: at, date: '2026-12-08',
    summary: 'A Houthi missile struck a Greek-owned tanker in the Red Sea, the UK maritime agency said.', eventIds: ['ev1'],
  };
  const alert = (over: Partial<AlertLike> = {}): AlertLike => ({
    tracker: 'yemen-war', topicKey: 'greek houthi missile red sea strike tanker', ts: '2026-12-08T15:00:00.000Z',
    url: 'https://www.reuters.com/world/middle-east/houthi-tanker-2026-12-08/', telegramMessageId: 501, ...over,
  });

  it('matches by the alerted URL among the event sources, ignoring tracking params and www', () => {
    const tr = t([{ name: 'Reuters', url: 'https://reuters.com/world/middle-east/houthi-tanker-2026-12-08?utm_source=rss' }]);
    expect(alertForUpdate(u, tr, [alert({ topicKey: 'unrelated words only here' })], 'en', NOW)).toEqual({ messageId: 501, how: 'url' });
  });

  it('else by topic, when the alert headline is clearly the same story', () => {
    expect(alertForUpdate(u, t(), [alert({ url: 'https://example.com/other' })], 'en', NOW)).toEqual({ messageId: 501, how: 'topic' });
  });

  it('no reply for a different story on the same tracker (shared words are only the topic)', () => {
    const other = alert({ topicKey: 'aden houthi saudi talk truce yemen', url: undefined });
    expect(alertForUpdate(u, t(), [other], 'en', NOW)).toBeNull();
  });

  it('no reply when two different alerts match the topic (ambiguous beats wrong)', () => {
    const a = alert({ url: undefined });
    const b = alert({ url: undefined, telegramMessageId: 502, ts: '2026-12-08T16:00:00.000Z' });
    expect(alertForUpdate(u, t(), [a, b], 'en', NOW)).toBeNull();
  });

  it('only the same tracker, the same channel language, with a message id, within the window', () => {
    const tr = t([{ name: 'Reuters', url: alert().url! }]);
    expect(alertForUpdate(u, tr, [alert({ tracker: 'gaza-war' })], 'en', NOW)).toBeNull();
    expect(alertForUpdate(u, tr, [alert({ lang: 'es' })], 'en', NOW)).toBeNull();
    expect(alertForUpdate(u, tr, [alert()], 'es', NOW)).toBeNull();
    expect(alertForUpdate(u, tr, [alert({ lang: 'es', telegramMessageId: 9 })], 'es', NOW)).toEqual({ messageId: 9, how: 'url' });
    expect(alertForUpdate(u, tr, [alert({ telegramMessageId: undefined, uncertain: true })], 'en', NOW)).toBeNull();
    const old = new Date(Date.parse(at) - (ALERT_REPLY_WINDOW_HOURS + 1) * 3_600_000).toISOString();
    expect(alertForUpdate(u, tr, [alert({ ts: old })], 'en', NOW)).toBeNull();
    // An "alert" stamped after now is not one this channel has shown.
    expect(alertForUpdate(u, tr, [alert({ ts: '2026-12-08T19:00:00.000Z' })], 'en', NOW)).toBeNull();
  });

  it('a live blog URL is no proof: it backs many stories', () => {
    const blog = 'https://www.aljazeera.com/news/liveblog/2026/12/8/live-red-sea';
    const tr = t([{ name: 'Al Jazeera', url: blog }], 'Saudi delegation lands in Sanaa');
    expect(alertForUpdate({ ...u, summary: 'Saudi delegation lands in Sanaa for talks.' }, tr, [alert({ url: blog })], 'en', NOW)).toBeNull();
  });
});

describe('runChannelUpdates: the alert of the same story becomes the update', () => {
  const env = { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100public', TELEGRAM_ALERT_CHAT_ID: '-100ops' };
  const url = 'https://apnews.com/article/depot-strike-1';
  const tr = tracker('a', [{ ...breaking('2026-12-08T18:00:00Z', 'Strike on depot'), eventIds: ['a-depot'] }], {
    events: [{ id: 'a-depot', year: 'Dec 8, 2026', partitionDate: '2026-12-08', title: 'Strike on depot', sources: [{ name: 'AP', tier: 2, url }] }],
  });
  const go = (alerts: AlertLike[] | (() => AlertLike[]), lang: 'en' | 'es' = 'en', replies = [ok(40)] as Parameters<typeof fakeFetch>[0]) => {
    let log: SentLog = { entries: [] };
    const f = fakeFetch(replies);
    const p = runChannelUpdates({
      env: { ...env, TELEGRAM_CHANNEL_ID_ES: '-100publico' }, lang, loadTrackers: () => [tr], loadSentLog: () => log, saveSentLog: (l) => { log = l; },
      alert: () => {}, fetchFn: f.fetchFn, now: () => NOW, log: () => {}, sleep: async () => {}, isLive: async () => true, relevanceMin: 0,
      loadAlerts: typeof alerts === 'function' ? alerts : () => alerts,
    });
    return { p, f, get log() { return log; } };
  };

  const alerted = { tracker: 'a', topicKey: 'depot strike', ts: '2026-12-08T16:00:00Z', url, telegramMessageId: 33 };
  it('writes the confirmed update into the alert: one message, nobody alerted twice', async () => {
    const h = go([alerted]);
    expect(await h.p).toBe(0);
    expect(h.f.calls).toHaveLength(1);
    expect(h.f.calls[0]).toMatchObject({ method: 'editMessageText', body: { message_id: 33 } });
    expect(String(h.f.calls[0].body.text)).toContain('Strike on depot');
    expect(h.log.entries).toEqual([expect.objectContaining({ status: 'merged', telegramMessageId: 33, reason: 'alert confirmed', post: expect.objectContaining({ viaPhoto: false }) })]);
  });

  it('when Telegram refuses the edit, the update is sent as a reply to the alert', async () => {
    const h = go([alerted], 'en', [{ status: 400, body: { ok: false, description: 'Bad Request: message to edit not found' } }, ok(40)]);
    expect(await h.p).toBe(0);
    expect(h.f.calls.map((c) => c.method)).toEqual(['editMessageText', 'sendPhoto']);
    expect(h.f.calls[1].body.reply_parameters).toEqual({ message_id: 33, allow_sending_without_reply: true });
    expect(h.log.entries[0]).toMatchObject({ status: 'sent', replyTo: 33 });
  });

  it('without a matching alert, or with unreadable alerts, it posts on its own', async () => {
    const h = go([]);
    await h.p;
    expect(h.f.calls[0].body.reply_parameters).toBeUndefined();
    const g = go(() => { throw new Error('bad json'); });
    expect(await g.p).toBe(0);
    expect(g.f.calls).toHaveLength(1);
    expect(g.f.calls[0].body.reply_parameters).toBeUndefined();
  });

  it('sendUpdate puts reply_parameters on the photo and on the text fallback', async () => {
    const f = fakeFetch([{ status: 400, body: { ok: false } }, ok(3)]);
    await sendUpdate({ token: 'T', chatId: 'c', text: 'x', photoUrl: 'p', fetchFn: f.fetchFn, replyTo: 12 });
    expect(f.calls.map((c) => c.body.reply_parameters)).toEqual([
      { message_id: 12, allow_sending_without_reply: true }, { message_id: 12, allow_sending_without_reply: true },
    ]);
  });
});

// 2026-12-15: post at once with the tracker link, edit to the event page once deployed.
describe('runChannelUpdates: event link edited in after the deploy', () => {
  const env = { TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHANNEL_ID: '-100public', TELEGRAM_ALERT_CHAT_ID: '-100ops' };
  const tr = tracker('b', [{ ...breaking('2026-12-08T18:00:00Z', 'Strike on depot'), eventIds: ['b-depot'] }], {
    events: [{ id: 'b-depot', year: 'Dec 8, 2026', partitionDate: '2026-12-08', title: 'Strike on depot', sources: [{ name: 'AP', tier: 2, url: 'https://apnews.com/x' }] }],
  });
  const evUrl = 'https://watchboard.dev/b/events/2026-12-08-b-depot/?utm_source=telegram&utm_medium=channel&utm_campaign=tracker_update';
  const setup = (replies: Parameters<typeof fakeFetch>[0]) => {
    let log: SentLog = { entries: [] };
    let live = false;
    let clock = NOW;
    const f = fakeFetch(replies);
    const lines: string[] = [];
    const run = () => runChannelUpdates({
      env, loadTrackers: () => [tr], loadSentLog: () => log, saveSentLog: (l) => { log = l; }, alert: () => {},
      fetchFn: f.fetchFn, now: () => clock, log: (m) => lines.push(m), sleep: async () => {}, isLive: async () => live, relevanceMin: 0,
    });
    return {
      run, f, lines, setLive: (v: boolean) => { live = v; }, setClock: (d: Date) => { clock = d; }, get log() { return log; },
    };
  };

  it('posts once with the tracker link, then edits that message to the event page, never posting again', async () => {
    const h = setup([ok(70), { status: 200, body: { ok: true, result: { message_id: 70 } } }]);
    expect(await h.run()).toBe(0);
    expect(h.f.calls[0].method).toBe('sendPhoto');
    expect(h.f.calls[0].body.caption).not.toContain('/events/');
    expect(h.log.entries[0].linkEdit).toMatchObject({ eventUrl: evUrl, viaPhoto: true });
    expect(h.log.entries[0].linkEdit!.text).toContain(`href="${evUrl}"`);

    // Next run before the deploy: nothing happens.
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(1);

    // After the deploy: the same message is edited, nothing new is sent.
    h.setLive(true);
    h.setClock(new Date(NOW.getTime() + 25 * 60_000));
    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(2);
    expect(h.f.calls[1]).toMatchObject({ method: 'editMessageCaption', body: { chat_id: '-100public', message_id: 70, parse_mode: 'HTML' } });
    expect(String(h.f.calls[1].body.caption)).toContain(`href="${evUrl}"`);
    expect(h.log.entries[0].linkEdit).toBeUndefined();
    expect(h.log.entries[0].linkEditedAt).toBeDefined();

    expect(await h.run()).toBe(0);
    expect(h.f.calls).toHaveLength(2);
  });

  it('gives up after the edit window: the tracker link stays', async () => {
    const h = setup([ok(71)]);
    await h.run();
    h.setLive(true);
    h.setClock(new Date(NOW.getTime() + (LINK_EDIT_WINDOW_MINUTES + 1) * 60_000));
    await h.run();
    expect(h.f.calls).toHaveLength(1);
    expect(h.log.entries[0].linkEdit).toBeUndefined();
    expect(h.log.entries[0].linkEditSkipped).toMatch(/edit window/);
  });

  it('an unknown edit outcome is retried next run; a rejected one is dropped', async () => {
    const h = setup([ok(72), { status: 502, body: null }, { status: 400, body: { ok: false, description: 'Bad Request: message to edit not found' } }]);
    await h.run();
    h.setLive(true);
    await h.run();
    expect(h.log.entries[0].linkEdit).toBeDefined();
    await h.run();
    expect(h.f.calls.map((c) => c.method)).toEqual(['sendPhoto', 'editMessageCaption', 'editMessageCaption']);
    expect(h.log.entries[0].linkEdit).toBeUndefined();
    expect(h.log.entries[0].linkEditSkipped).toMatch(/HTTP 400/);
  });

  it('a live event page at post time needs no edit', async () => {
    const h = setup([ok(73)]);
    h.setLive(true);
    await h.run();
    expect(h.f.calls[0].body.caption).toContain(`href="${evUrl}"`);
    expect(h.log.entries[0].linkEdit).toBeUndefined();
  });

  it('editUpdate: text posts use editMessageText; "not modified" counts as done', async () => {
    const f = fakeFetch([{ status: 400, body: { ok: false, description: 'Bad Request: message is not modified' } }]);
    expect(await editUpdate({ token: 'T', chatId: 'c', messageId: 5, text: 'x', viaPhoto: false, fetchFn: f.fetchFn })).toEqual({ status: 'edited' });
    expect(f.calls[0]).toMatchObject({ method: 'editMessageText', body: { message_id: 5, text: 'x', parse_mode: 'HTML' } });
  });
});

describe('trackerImageUrl', () => {
  it('versions the card by UTC hour so Telegram never serves its old copy', () => {
    const a = trackerImageUrl('ukraine-war', new Date('2026-12-20T03:11:00Z'));
    expect(a).toBe('https://watchboard.dev/og/ukraine-war.png?v=2026122003');
    expect(trackerImageUrl('ukraine-war', new Date('2026-12-20T03:59:59Z'))).toBe(a);
    expect(trackerImageUrl('ukraine-war', new Date('2026-12-20T04:00:00Z'))).not.toBe(a);
  });
});

describe('the message says what its page says (24 Dec 2026)', () => {
  const tankers: EventLike = {
    id: 'iran-tankers', partitionDate: '2026-12-24', year: 'Dec 24, 2026',
    title: 'Iran says four more oil tankers hit sea mines and caught fire in the Strait of Hormuz, Euronews reports',
    detail: 'Iran said four more oil tankers caught fire after hitting sea mines in the Strait of Hormuz, Euronews reported on December 24. The crews were evacuated.',
    sources: [{ name: 'Euronews', url: 'https://www.euronews.com/x', tier: 2 }],
  };
  const t: TrackerLike = {
    slug: 'iran-conflict', name: 'Iran Conflict Tracker', shortName: 'Iran Conflict', domain: 'conflict', status: 'active',
    digests: [], kpis: [], events: [tankers],
  };
  const chemist = {
    key: 'k', tracker: 'iran-conflict', generatedAt: '2026-12-24T11:50:00Z', date: '2026-12-24',
    summary: 'An Iranian chemist tied to a weapons programme was assassinated in Tehran, The Jerusalem Post reported.', eventIds: ['iran-tankers'],
  };

  it('a note about something else than the linked event is not the text', () => {
    const m = formatUpdateMessage(chemist, t);
    expect(m).not.toMatch(/chemist/i);
    expect(m).toContain('four more oil tankers caught fire after hitting sea mines');
    expect(m).toContain('/iran-conflict/events/');
  });

  it('a note that adds to an event we had keeps its own words', () => {
    const news = 'The United States urged the humanitarian release of Jimmy Lai, Reuters reported.';
    const lai = { ...tankers, title: 'Jailed Hong Kong media tycoon Jimmy Lai hospitalised', detail: 'Lai was admitted to Queen Mary Hospital, a source confirmed to AFP.' };
    expect(updateText(news, lai, true)).toBe(news);
  });

  it('nor does it reach the Spanish channel', () => {
    expect(summaryIsAbout(chemist.summary, tankers, topicWords(t))).toBe(false);
    expect(summaryIsAbout('Four oil tankers hit mines in the Strait of Hormuz, Iran says.', tankers, topicWords(t))).toBe(true);
  });

  it('the title goes before a text that does not repeat it', () => {
    expect(eventText({ title: 'Finland shoots down a suspected drone', detail: 'The Air Force said the minister authorised the shot.' }))
      .toBe('Finland shoots down a suspected drone. The Air Force said the minister authorised the shot.');
  });
});
