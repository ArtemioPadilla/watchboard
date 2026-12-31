import { describe, it, expect } from 'vitest';
import {
  publisherOf,
  isPublicAlert,
  countIndependentSources,
  guessAlertLang,
  formatTelegramAlert,
  formatBlueskyAlert,
  graphemeLength,
  splitOutletSuffix,
  cleanHeadline,
  fitHeadline,
  pickAlertContext,
  contextLine,
  BSKY_MAX_GRAPHEMES,
  RAW_TITLE_MAX,
  type AlertInput,
  type ContextKpi,
  type ContextEvent,
} from './alert-format';

const REUTERS_BSKY = { title: 'Iran fires missiles at US base in Qatar', url: 'https://bsky.app/profile/reuters.com/post/3abc', sourceTier: 2 as const };
const DISCLOSE_TG = { title: 'BREAKING: Explosion reported in Tel Aviv', url: 'https://t.me/disclosetv/12345', sourceTier: 3 as const };
const OSINT_BSKY = { title: 'Massive explosion in Tel Aviv', url: 'https://bsky.app/profile/osinttechnical.bsky.social/post/3x', sourceTier: 3 as const };
const GN_REUTERS = { title: 'Israel strikes Beirut suburb - Reuters', url: 'https://news.google.com/rss/articles/CBMixyz?oc=5', source: 'google-news-en', sourceTier: 2 as const };
const GN_ES = { title: 'Sheinbaum anuncia reforma tras la elección judicial - El Universal', url: 'https://news.google.com/rss/articles/CBMiabc?oc=5', source: 'google-news-mx', sourceTier: 2 as const };
const BBC = { title: 'Gaza ceasefire talks resume in Cairo', url: 'https://www.bbc.co.uk/news/articles/c123', source: 'bbc', sourceTier: 2 as const };

const NOW = new Date('2026-12-15T12:00:00Z');
const input = (c: { title: string; url: string; source?: string; sourceTier?: 1 | 2 | 3 }, extra: Partial<AlertInput> = {}): AlertInput => ({
  title: c.title,
  url: c.url,
  tracker: 'iran-conflict',
  trackerName: 'Iran Conflict Tracker',
  trackerShortName: 'Iran Conflict',
  icon: '🇮🇷',
  trackerDescription: 'Intelligence dashboard tracking the Iran conflict. Sourced timeline, figures and source tiers.',
  publisher: publisherOf(c),
  lang: guessAlertLang(c),
  now: NOW,
  ...extra,
});

describe('publisherOf: tier from src/lib/source-tiers.ts, never better than the feed hint', () => {
  it.each([
    [REUTERS_BSKY, 'Reuters', 2],
    // A listed outlet since 2026-12-20 (an unlisted domain is tier 3 now).
    [{ ...REUTERS_BSKY, url: 'https://bsky.app/profile/bnonews.com/post/3y' }, 'BNO News', 2],
    [{ ...REUTERS_BSKY, url: 'https://bsky.app/profile/someblog.net/post/3y' }, 'someblog.net', 3],
    [OSINT_BSKY, '@osinttechnical.bsky.social (Bluesky)', 4],
    [DISCLOSE_TG, '@disclosetv (Telegram)', 4],
    [{ title: 'x', url: 'https://t.me/insiderpaper/1', sourceTier: 3 as const }, '@insiderpaper (Telegram)', 4],
    [{ title: 'x', url: 'https://t.me/reuters/9', sourceTier: 2 as const }, 'Reuters (Telegram)', 2],
    [GN_REUTERS, 'Reuters', 2],
    [{ ...GN_REUTERS, title: 'Israel strikes Beirut suburb - Some Local Blog' }, 'Some Local Blog', 4],
    [{ ...GN_REUTERS, url: 'https://news.yahoo.com/israel-strikes-123.html' }, 'Reuters', 4],
    [BBC, 'BBC', 2],
    [{ title: 'GDACS Red earthquake alert', url: 'https://www.gdacs.org/report.aspx?eventid=1#red', source: 'gdacs', sourceTier: 1 as const }, 'GDACS', 1],
  ])('%#: %o → %s, tier %i', (c, name, tier) => {
    const p = publisherOf(c);
    expect(p.name).toBe(name);
    expect(p.tier).toBe(tier);
  });

  it('a curated tier-3 hint makes a tier-2 domain worse, never the reverse', () => {
    expect(publisherOf({ ...REUTERS_BSKY, sourceTier: 3 }).tier).toBe(3);
  });

  it('a Google News item is the listed outlet Google names, at its tier; other aggregators stay tier 4', () => {
    expect(publisherOf(GN_REUTERS)).toMatchObject({ name: 'Reuters', via: 'Google News', tier: 2, outletTier: 2, key: 'reuters' });
    // Real candidate withheld on 2026-12-18 08:31 as "Kyiv Post is tier 4".
    expect(publisherOf({
      title: 'Russia’s Kerch Bridge Reportedly Struck by Ukraine’s Neptune Missiles Overnight - Kyiv Post',
      url: 'https://news.google.com/rss/articles/CBMiqAFBVV95cUxQ?oc=5', source: 'google-news-en', sourceTier: 2,
    })).toMatchObject({ name: 'Kyiv Post', via: 'Google News', tier: 2 });
    expect(publisherOf({ ...GN_REUTERS, url: 'https://news.yahoo.com/x.html' })).toMatchObject({ name: 'Reuters', via: 'Yahoo News', tier: 4, outletTier: 2 });
    // The feed hint still caps it.
    expect(publisherOf({ ...GN_REUTERS, sourceTier: 3 }).tier).toBe(3);
  });
});

describe('isPublicAlert (C-05): tier ≤ 2, or two independent publishers', () => {
  it('tier 1–2 alone is public', () => {
    expect(isPublicAlert(publisherOf(REUTERS_BSKY), 1)).toBe(true);
    expect(isPublicAlert(publisherOf(BBC), 1)).toBe(true);
  });
  it('tier 3–4 alone is queue-only', () => {
    expect(isPublicAlert(publisherOf(DISCLOSE_TG), 1)).toBe(false);
    expect(isPublicAlert(publisherOf(OSINT_BSKY), 1)).toBe(false);
    expect(isPublicAlert(publisherOf({ ...GN_REUTERS, url: 'https://news.yahoo.com/x.html' }), 1)).toBe(false);
  });
  it('tier 4 corroborated by a second independent publisher is public', () => {
    expect(isPublicAlert(publisherOf({ ...GN_REUTERS, url: 'https://news.yahoo.com/x.html' }), 2)).toBe(true);
  });
});

describe('countIndependentSources', () => {
  it('counts one outlet once, whichever channel carried it', () => {
    expect(countIndependentSources([GN_REUTERS, REUTERS_BSKY, { ...REUTERS_BSKY, url: 'https://t.me/reuters/1' }])).toBe(1);
  });
  it('ignores tier-4 publishers: two OSINT channels echoing each other are not corroboration', () => {
    expect(countIndependentSources([DISCLOSE_TG, OSINT_BSKY])).toBe(0);
  });
  it('two distinct outlets count as two', () => {
    expect(countIndependentSources([GN_REUTERS, BBC])).toBe(2);
  });
});

describe('guessAlertLang', () => {
  it('reads the feed and the headline', () => {
    expect(guessAlertLang(GN_ES)).toBe('es');
    expect(guessAlertLang({ title: 'Sheinbaum anuncia que la reforma sigue para el Senado' })).toBe('es');
    expect(guessAlertLang(REUTERS_BSKY)).toBe('en');
    expect(guessAlertLang({ title: 'Kyiv' })).toBe('en');
  });
});

describe('splitOutletSuffix', () => {
  it('splits the Google News " - Outlet" tail', () => {
    expect(splitOutletSuffix('Israel strikes Beirut suburb - Reuters')).toEqual({ headline: 'Israel strikes Beirut suburb', outlet: 'Reuters' });
    expect(splitOutletSuffix('No outlet here')).toEqual({ headline: 'No outlet here', outlet: null });
  });
});

/**
 * Real candidate titles from public/_hourly/triage-log*.json (Oct–Dec 2026),
 * copied verbatim: the sources the light scan actually alerts from.
 */
const REAL: [title: string, url: string, expected: string][] = [
  ['Mexican influencer shot on livestream in latest attack on content creators reut.rs/3YuJUFp',
    'https://bsky.app/profile/reuters.com/post/3n4nrf6ww5w2o',
    'Mexican influencer shot on livestream in latest attack on content creators'],
  ['Houthi drone downed near Riyadh as fighting in Yemen’s Taiz intensifies https://aje.news/15f7df',
    'https://bsky.app/profile/aljazeera.com/post/3n4kqgrwhfs2h',
    'Houthi drone downed near Riyadh as fighting in Yemen’s Taiz intensifies'],
  ['Iran claims three oil tankers hit mines and caught fire in the Strait of Hormuz - CNBC',
    'https://news.google.com/rss/articles/CBMihgFBVV95cUxPNTZz?oc=5',
    'Iran claims three oil tankers hit mines and caught fire in the Strait of Hormuz'],
  ['Saudi Kingdom Tower damaged, 13 wounded in latest Houthi attack on a Riyadh landmark - Reuters',
    'https://news.google.com/rss/articles/CBMizgFBVV95cUxQWEV1?oc=5',
    'Saudi Kingdom Tower damaged, 13 wounded in latest Houthi attack on a Riyadh landmark'],
  ['OpenAI employee arrested for listening device communicated with Saudi royal, feds say - ABC News - Breaking News, Latest News and Videos',
    'https://news.google.com/rss/articles/x?oc=5',
    'OpenAI employee arrested for listening device communicated with Saudi royal, feds say'],
  ['Rodney Hinton Jr. found guilty of murdering Hamilton County deputy - FOX19 | Cincinnati',
    'https://news.google.com/rss/articles/y?oc=5',
    'Rodney Hinton Jr. found guilty of murdering Hamilton County deputy'],
  ['JUST IN - Rwandan opposition figure found beheaded in Uganda: Uganda police  READ:  https://insiderpaper.com/rwandan-opposition-figure-found-beheaded-in-uganda-uganda-police/   Follow  @InsiderPaper  for more news',
    'https://t.me/insiderpaper/1',
    'Rwandan opposition figure found beheaded in Uganda: Uganda police'],
  ['NEW   🚨    Elon Musk says he will give every child in the United States a share in his SpaceX rocket company  READ:  https://insiderpaper.com/elon-musk-says-will-give-spacex-share-to-every-kid-in-america/',
    'https://t.me/insiderpaper/2',
    'Elon Musk says he will give every child in the United States a share in his SpaceX rocket company'],
  ['ALERT   🚨   Russian satellite dangerously nears European spacecraft  READ:  https://t.co/puQ0FP3rCx   Follow  @InsiderPaper  for more news',
    'https://t.me/insiderpaper/3',
    'Russian satellite dangerously nears European spacecraft'],
  ['BREAKING: Romania shoots down two drones in its airspace over the Black Sea: defence ministry',
    'https://t.me/disclosetv/4',
    'Romania shoots down two drones in its airspace over the Black Sea: defence ministry'],
  ['NEW - Meta’s new commercial terms let it use web scrapers to crawl sites associated with business accounts, effective October 30.  Read here:  https://www.disclose.tv/id/mofiz3xz9v/    @disclosetv',
    'https://t.me/disclosetv/5',
    'Meta’s new commercial terms let it use web scrapers to crawl sites associated with business accounts, effective October 30.'],
  ['BREAKING: Meghan Markle’s estranged father, Thomas Markle, 82, cut off his ankle monitor days after his arrest over alleged possession of child sexual abuse material in California storage units, authorities said.  Follow',
    'https://t.me/insiderpaper/6',
    'Meghan Markle’s estranged father, Thomas Markle, 82, cut off his ankle monitor days after his arrest over alleged possession of child sexual abuse material in California storage units, authorities said.'],
  ['Firefighters try to bring a blaze under control in Kyiv, after a Russian airstrike that officials say killed three people.\n\nreut.rs/4zNr3TH\n',
    'https://bsky.app/profile/reuters.com/post/7',
    'Firefighters try to bring a blaze under control in Kyiv, after a Russian airstrike that officials say killed three people.'],
  ['Britain says it is expanding military support for Saudi Arabia against Houthis to include “defensive” air patrols by Royal Air Force jets.\n\nDefense Secretary Wes Streeting said the British planes won’t strike Houthi targets.',
    'https://bsky.app/profile/apnews.com/post/8',
    'Britain says it is expanding military support for Saudi Arabia against Houthis to include “defensive” air patrols by Royal Air Force jets.'],
  ['Tom Skerritt, the Emmy-winning actor who starred in “Top Gun,” “Picket Fences” and “Alien,” has died. He was 93.\n\n#TomSkerritt #TopGun #PicketFences #Alien',
    'https://bsky.app/profile/apnews.com/post/9',
    'Tom Skerritt, the Emmy-winning actor who starred in “Top Gun,” “Picket Fences” and “Alien,” has died. He was 93.'],
  ['🔊 A tanker carrying 40,000 metric tons of Russian diesel is heading to New York after an agreement between Moscow and President Trump. Listen to the Reuters World News podcast for the latest reut.rs/4zOaVRF',
    'https://bsky.app/profile/reuters.com/post/10',
    'A tanker carrying 40,000 metric tons of Russian diesel is heading to New York after an agreement between Moscow and President Trump. Listen to the Reuters World News podcast for the latest'],
  ['Ukraine says it hit Russian refinery | AP News', 'https://apnews.com/article/x', 'Ukraine says it hit Russian refinery'],
  // A dash that is part of the headline stays: only a named outlet is a suffix.
  ['Toxic algorithms wouldn\'t let them go - now Australia wants an off switch', 'https://www.bbc.co.uk/news/articles/c1',
    'Toxic algorithms wouldn\'t let them go - now Australia wants an off switch'],
  ['Putin tells G20 Ukraine war is not an invasion as Burnham urges him to \'end killing now\'', 'https://www.bbc.co.uk/news/articles/cwe9kepe14mdo',
    'Putin tells G20 Ukraine war is not an invasion as Burnham urges him to \'end killing now\''],
  ['New York bans horse-drawn carriages after more than 160 years', 'https://www.bbc.co.uk/news/articles/c2',
    'New York bans horse-drawn carriages after more than 160 years'],
  ['Inline #Ukraine strikes hit Russian fuel depots, officials say', 'https://www.bbc.co.uk/news/articles/c3',
    'Inline Ukraine strikes hit Russian fuel depots, officials say'],
];

describe('cleanHeadline: real triage-log titles', () => {
  it.each(REAL)('%#', (title, url, expected) => {
    expect(cleanHeadline(title, publisherOf({ title, url }))).toBe(expected);
  });

  it('a title the realtime poller cut at 280 characters loses its unfinished sentence', () => {
    const first = 'Haiti evacuated thousands of people from Carrefour, where security forces are battling gangs.';
    const title = `${first} ${'The second sentence goes on and on about the operation '.repeat(6)}`.slice(0, RAW_TITLE_MAX);
    expect(cleanHeadline(title)).toBe(first);
  });

  it('…or, with one sentence only, its unfinished last word, marked with an ellipsis', () => {
    const title = `${'Protesters marched through the capital demanding wages '.repeat(6)}`.slice(0, RAW_TITLE_MAX);
    const out = cleanHeadline(title);
    expect(out.endsWith('…')).toBe(true);
    const words = out.slice(0, -1).split(' ');
    for (const w of words) expect(title.split(/\s+/)).toContain(w);
  });

  it('a post that turns from the background to the news keeps the news (CNN, 24 Dec 2026)', () => {
    const cnn = 'Thousands of North Korean troops have been sent to fight alongside Russia in its war against Ukraine. \n\nNow, a monument in Russia is honoring those killed in fighting, a symbol of the growing military alliance between Moscow and Pyongyang. CNN’s Gage Goulding reports.';
    expect(cleanHeadline(cnn)).toMatch(/^Thousands of North Korean troops .* Now, a monument in Russia .* Pyongyang\.$/);
    expect(fitHeadline(cleanHeadline(cnn), 160)).toBe('Now, a monument in Russia is honoring those killed in fighting, a symbol of the growing military alliance between Moscow and Pyongyang.');
  });

  it('never returns an empty headline', () => {
    expect(cleanHeadline('https://insiderpaper.com/x')).toBe('https://insiderpaper.com/x');
  });
});

describe('fitHeadline: never cuts a word', () => {
  const h = 'Three Palestinians killed in a strike on a tent. Israeli attacks continue despite a year-old ceasefire.';
  it('keeps it whole when it fits', () => expect(fitHeadline(h, 200)).toBe(h));
  it('drops whole sentences first', () => expect(fitHeadline(h, 60)).toBe('Three Palestinians killed in a strike on a tent.'));
  it('then whole words, with an ellipsis', () => {
    const out = fitHeadline(h, 30);
    expect(out).toBe('Three Palestinians killed in…');
    expect(graphemeLength(out)).toBeLessThanOrEqual(30);
  });
});

describe('pickAlertContext: only the tracker\'s own data, never invented', () => {
  const kpis: ContextKpi[] = [
    { label: 'Days of Conflict', value: '132', lastUpdated: '2026-12-14', dayCounter: { from: 'startDate' } },
    { label: 'Yemen Conflict Intensity', value: 'High', lastUpdated: '2026-12-14' },
    { label: 'Civilians Killed in Saudi Strikes', value: '1,240', lastUpdated: '2026-12-12', contested: true },
    { label: 'Hospital Attacks Recorded', value: '31', lastUpdated: '2026-10-01' },
  ];
  const events: ContextEvent[] = [
    { date: '2026-12-13', title: 'Houthi drone downed near Riyadh' },
    { date: '2026-12-14', title: 'Unconfirmed report of Saudi ground incursion', status: 'unverified' },
    { date: '2026-12-14', title: 'UK-made munition apparently used in deadly Saudi airstrike on Yemen, Guardian reports' },
    { date: '2026-11-20', title: 'Too old to be context' },
  ];
  const base = { trackerWords: ['yemen-conflict', 'Yemen Conflict Tracker', 'Yemen Conflict'], kpis, events, now: NOW };

  it('a KPI sharing a word with the headline wins, with its as-of date and contested flag', () => {
    const c = pickAlertContext({ ...base, headline: 'Yemen\'s Houthis say Saudi strike on Hodeidah hospital kills seven people' });
    expect(c).toEqual({ kind: 'kpi', label: 'Civilians Killed in Saudi Strikes', value: '1,240', asOf: '2026-12-12', contested: true });
    expect(contextLine(c!, NOW)).toBe('On the tracker: Civilians Killed in Saudi Strikes: 1,240, as of Dec 12 (contested)');
  });

  it('the tracker\'s own name words, calendar counters and stale KPIs do not match', () => {
    const c = pickAlertContext({ ...base, headline: 'Yemen conflict: hospital days of talks' });
    expect(c).toBeUndefined();
  });

  it('otherwise the newest verified event of the window that is not this story', () => {
    const c = pickAlertContext({ ...base, headline: 'Houthis say a second drone was lost near Riyadh', isSameStory: (t) => t.startsWith('UK-made') });
    expect(c).toEqual({ kind: 'event', date: '2026-12-13', title: 'Houthi drone downed near Riyadh' });
    expect(contextLine(c!, NOW)).toBe('Previously on the tracker (Dec 13): Houthi drone downed near Riyadh');
  });

  it('skips unverified events and picks the newest day', () => {
    const c = pickAlertContext({ ...base, headline: 'Report on the British munition used against a wedding' });
    expect(c).toEqual({ kind: 'event', date: '2026-12-14', title: 'UK-made munition apparently used in deadly Saudi airstrike on Yemen, Guardian reports' });
  });

  it('the newest event is not context when it is about something else', () => {
    expect(pickAlertContext({ ...base, headline: 'Oil prices climb in Aden' })).toBeUndefined();
  });

  it('one word of a long label is no reason to show a figure', () => {
    const cost: ContextKpi[] = [{ label: 'Annual Cost of Violence to the Economy', value: '$220B', lastUpdated: '2026-12-14' }];
    expect(pickAlertContext({ ...base, events: [], kpis: cost, headline: 'Violence flares after a football match' })).toBeUndefined();
  });

  it('nothing reliable → no context line', () => {
    expect(pickAlertContext({ ...base, headline: 'Houthis claim attacks on Jeddah port', events: [events[1], events[3]], kpis: [] })).toBeUndefined();
  });
});

describe('formatTelegramAlert: headline first, context, tracker, honesty line last', () => {
  it('English, tier 2, with an event context (snapshot)', () => {
    const m = formatTelegramAlert(input(REUTERS_BSKY, { context: { kind: 'event', date: '2026-12-13', title: 'Iran warns Gulf states over US bases' } }));
    expect(m.html).toMatchInlineSnapshot(`
      "<b>🇮🇷 Iran fires missiles at US base in Qatar</b>

      Previously on the tracker (Dec 13): Iran warns Gulf states over US bases
      <a href="https://watchboard.dev/iran-conflict/?utm_source=telegram&amp;utm_medium=alert">Iran Conflict tracker on Watchboard: what came before</a>

      <i>Automated alert, not yet verified · Reuters (tier 2) · <a href="https://bsky.app/profile/reuters.com/post/3abc">source</a></i>"
    `);
    expect(m.previewUrl).toMatch(/^https:\/\/watchboard\.dev\/iran-conflict\/\?utm_source=telegram&utm_medium=alert&v=\d{8}$/);
  });

  it('aggregator, corroborated, Spanish headline: Spanish all round, the /es/ tracker page (Spanish channel only)', () => {
    const m = formatTelegramAlert(input(GN_ES, { tracker: 'sheinbaum-presidency', trackerShortName: 'Sheinbaum', icon: undefined, sources: 2 }));
    expect(m.html).toMatchInlineSnapshot(`
      "<b>Sheinbaum anuncia reforma tras la elección judicial</b>

      <a href="https://watchboard.dev/es/sheinbaum-presidency/?utm_source=telegram_es&amp;utm_medium=alert">Tracker de Sheinbaum en Watchboard: lo que venía de antes</a>

      <i>Alerta automática, sin verificar · El Universal vía Google News (tier 2) · 2 fuentes · <a href="https://news.google.com/rss/articles/CBMiabc?oc=5">fuente</a></i>"
    `);
    expect(m.previewUrl).toMatch(/^https:\/\/watchboard\.dev\/es\/sheinbaum-presidency\/\?utm_source=telegram_es&utm_medium=alert&v=\d{8}$/);
  });

  it('a Spanish context line is Spanish (KPI from a served Spanish translation)', () => {
    const m = formatTelegramAlert(input(GN_ES, {
      tracker: 'sheinbaum-presidency', trackerShortName: 'Sheinbaum', icon: '🇲🇽',
      context: { kind: 'kpi', label: 'Aprobación presidencial', value: '68%', asOf: '2026-12-10', contested: true },
    }));
    expect(m.html.split('\n')[2]).toBe('En el tracker: Aprobación presidencial: 68%, al 10 dic (en disputa)');
    expect(m.html).not.toMatch(/On the tracker|as of|Automated alert|tracker on Watchboard/);
  });

  it('escapes HTML in everything it did not write', () => {
    const m = formatTelegramAlert(input({ ...BBC, title: 'Tariffs <25%> hit A&B "imports"', url: 'https://www.bbc.co.uk/a?x=1&y="2"' }));
    expect(m.html).toContain('<b>🇮🇷 Tariffs &lt;25%&gt; hit A&amp;B "imports"</b>');
    expect(m.html).toContain('href="https://www.bbc.co.uk/a?x=1&amp;y=&quot;2&quot;"');
  });

  it('never says "Breaking", never shows the score, never labels with the slug, always ends with the honesty line', () => {
    for (const c of [REUTERS_BSKY, DISCLOSE_TG, OSINT_BSKY, GN_REUTERS, GN_ES, BBC]) {
      const { html } = formatTelegramAlert(input(c, { tracker: 'mh17-shootdown', trackerShortName: 'MH17' }));
      expect(html).not.toMatch(/breaking|⚡|⚠️/i);
      expect(html).not.toMatch(/score|0\.\d\d/);
      expect(html).not.toContain('(mh17-shootdown');
      expect(html.split('\n').pop()).toMatch(c === GN_ES
        ? /^<i>Alerta automática, sin verificar · .+ \(tier [1-4]\) · /
        : /^<i>Automated alert, not yet verified · .+ \(tier [1-4]\) · /);
    }
  });

  it('a tier-4 source is labelled tier 4 even when the feed registry says 3', () => {
    expect(formatTelegramAlert(input(DISCLOSE_TG)).html).toContain('· @disclosetv (Telegram) (tier 4) ·');
  });
});

describe('formatBlueskyAlert', () => {
  const decode = (text: string, f: { index: { byteStart: number; byteEnd: number } }) =>
    new TextDecoder().decode(new TextEncoder().encode(text).slice(f.index.byteStart, f.index.byteEnd));

  it('headline first, context, honesty line last; the source as a facet, the tracker as a card', () => {
    const r = formatBlueskyAlert(input(REUTERS_BSKY, { context: { kind: 'kpi', label: 'US Bases Struck', value: '4', asOf: '2026-12-14', contested: false } }));
    expect(r.text).toMatchInlineSnapshot(`
      "🇮🇷 Iran fires missiles at US base in Qatar

      On the tracker: US Bases Struck: 4, as of Dec 14

      Automated alert, not yet verified · Reuters (tier 2) · source"
    `);
    expect(r.langs).toEqual(['en']);
    expect(r.facets.map((f) => decode(r.text, f))).toEqual(['source']);
    expect(r.facets[0].features[0].uri).toBe(REUTERS_BSKY.url);
    expect(r.card).toEqual({
      uri: 'https://watchboard.dev/iran-conflict/?utm_source=bluesky&utm_medium=alert',
      title: 'Iran Conflict Tracker · Watchboard',
      description: 'Intelligence dashboard tracking the Iran conflict. Sourced timeline, figures and source tiers.',
      thumbUrl: 'https://watchboard.dev/og/iran-conflict.png',
    });
  });

  it('a Spanish alert is Spanish only: langs [es], the /es/ page as its card, a Spanish card description', () => {
    const r = formatBlueskyAlert(input(GN_ES, { tracker: 'sheinbaum-presidency', trackerName: 'Sheinbaum Presidency' }));
    expect(r.langs).toEqual(['es']);
    expect(r.card?.uri).toBe('https://watchboard.dev/es/sheinbaum-presidency/?utm_source=bluesky_es&utm_medium=alert');
    expect(r.card?.description).toBe('Tema en vivo con cronología, cifras y el nivel de cada fuente.');
    expect(r.text).not.toMatch(/Automated|source$/);
  });

  it('drops the context line before it shortens the headline', () => {
    const title = 'Iran says its air defences intercepted several drones over Isfahan overnight as regional tensions rise again after a week of strikes and counter-strikes across the Gulf, officials say';
    const context = { kind: 'event' as const, date: '2026-12-13', title: 'Iran warns Gulf states over US bases hosting American aircraft and tankers in the region, foreign ministry says' };
    const r = formatBlueskyAlert(input({ ...REUTERS_BSKY, title }, { context }));
    expect(r.text).not.toContain('Previously on the tracker');
    expect(r.text).toContain(title);
    expect(graphemeLength(r.text)).toBeLessThanOrEqual(BSKY_MAX_GRAPHEMES);
  });

  it('fits 300 graphemes with a 280-character multibyte headline, by whole words, honesty line intact', () => {
    const long = { ...GN_ES, title: `${'Última hora ñandú corre por la pampa '.repeat(8).slice(0, 270).trim()} - El Universal` };
    const r = formatBlueskyAlert(input(long, { sources: 2, context: { kind: 'event', date: '2026-12-14', title: 'x' } }));
    expect(graphemeLength(r.text)).toBeLessThanOrEqual(BSKY_MAX_GRAPHEMES);
    const head = r.text.split('\n')[0];
    expect(head.endsWith('…')).toBe(true);
    for (const w of head.slice('🇮🇷 '.length, -1).split(' ')) expect(long.title.split(' ')).toContain(w);
    expect(r.text.split('\n').pop()).toBe('Alerta automática, sin verificar · El Universal vía Google News (tier 2) · 2 fuentes · fuente');
    expect(decode(r.text, r.facets[0])).toBe('fuente');
  });

  it('every real title fits both channels with the footer intact and no word cut', () => {
    for (const [title, url] of REAL) {
      const context = { kind: 'event' as const, date: '2026-12-14', title: 'UK-made munition apparently used in deadly Saudi airstrike on Yemen, Guardian reports' };
      const r = formatBlueskyAlert(input({ title, url }, { context }));
      expect(graphemeLength(r.text)).toBeLessThanOrEqual(BSKY_MAX_GRAPHEMES);
      expect(r.text.split('\n').pop()).toMatch(/^Automated alert, not yet verified · /);
      const head = r.text.split('\n')[0].replace(/^🇮🇷 /, '').replace(/…$/, '');
      expect(cleanHeadline(title, publisherOf({ title, url })).startsWith(head)).toBe(true);
    }
  });
});
