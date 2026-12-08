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
  BSKY_MAX_GRAPHEMES,
  type AlertInput,
} from './alert-format';

const REUTERS_BSKY = { title: 'Iran fires missiles at US base in Qatar', url: 'https://bsky.app/profile/reuters.com/post/3abc', sourceTier: 2 as const };
const DISCLOSE_TG = { title: 'BREAKING: Explosion reported in Tel Aviv', url: 'https://t.me/disclosetv/12345', sourceTier: 3 as const };
const OSINT_BSKY = { title: 'Massive explosion in Tel Aviv', url: 'https://bsky.app/profile/osinttechnical.bsky.social/post/3x', sourceTier: 3 as const };
const GN_REUTERS = { title: 'Israel strikes Beirut suburb - Reuters', url: 'https://news.google.com/rss/articles/CBMixyz?oc=5', source: 'google-news-en', sourceTier: 2 as const };
const GN_ES = { title: 'Sheinbaum anuncia reforma tras la elección judicial - El Universal', url: 'https://news.google.com/rss/articles/CBMiabc?oc=5', source: 'google-news-mx', sourceTier: 2 as const };
const BBC = { title: 'Gaza ceasefire talks resume in Cairo', url: 'https://www.bbc.co.uk/news/articles/c123', source: 'bbc', sourceTier: 2 as const };

const input = (c: typeof REUTERS_BSKY | typeof GN_ES | typeof DISCLOSE_TG, extra: Partial<AlertInput> = {}): AlertInput => ({
  title: c.title,
  url: c.url,
  tracker: 'iran-conflict',
  trackerName: 'Iran Conflict',
  publisher: publisherOf(c),
  lang: guessAlertLang(c),
  ...extra,
});

describe('publisherOf: tier from src/lib/source-tiers.ts, never better than the feed hint', () => {
  it.each([
    [REUTERS_BSKY, 'Reuters', 2],
    [{ ...REUTERS_BSKY, url: 'https://bsky.app/profile/bnonews.com/post/3y' }, 'bnonews.com', 2],
    [OSINT_BSKY, '@osinttechnical.bsky.social (Bluesky)', 4],
    [DISCLOSE_TG, '@disclosetv (Telegram)', 4],
    [{ title: 'x', url: 'https://t.me/insiderpaper/1', sourceTier: 3 as const }, '@insiderpaper (Telegram)', 4],
    [{ title: 'x', url: 'https://t.me/reuters/9', sourceTier: 2 as const }, 'Reuters (Telegram)', 2],
    [GN_REUTERS, 'Reuters', 4],
    [BBC, 'BBC', 2],
    [{ title: 'GDACS Red earthquake alert', url: 'https://www.gdacs.org/report.aspx?eventid=1#red', source: 'gdacs', sourceTier: 1 as const }, 'GDACS', 2],
  ])('%#: %o → %s, tier %i', (c, name, tier) => {
    const p = publisherOf(c);
    expect(p.name).toBe(name);
    expect(p.tier).toBe(tier);
  });

  it('a curated tier-3 hint makes a tier-2 domain worse, never the reverse', () => {
    expect(publisherOf({ ...REUTERS_BSKY, sourceTier: 3 }).tier).toBe(3);
  });

  it('an aggregator link is tier 4 but remembers the outlet it names', () => {
    const p = publisherOf(GN_REUTERS);
    expect(p).toMatchObject({ name: 'Reuters', via: 'Google News', tier: 4, outletTier: 2, key: 'reuters' });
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
    expect(isPublicAlert(publisherOf(GN_REUTERS), 1)).toBe(false);
  });
  it('tier 4 corroborated by a second independent publisher is public', () => {
    expect(isPublicAlert(publisherOf(GN_REUTERS), 2)).toBe(true);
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

describe('formatTelegramAlert: the public text (snapshot)', () => {
  it('English, tier 2', () => {
    expect(formatTelegramAlert(input(REUTERS_BSKY))).toMatchInlineSnapshot(`
      "⚠️ Unverified automated alert · Reuters · tier 2 (major outlet)
      Iran fires missiles at US base in Qatar

      Source: https://bsky.app/profile/reuters.com/post/3abc
      Tracker · Iran Conflict: https://watchboard.dev/iran-conflict/"
    `);
  });

  it('Spanish, aggregator, corroborated', () => {
    expect(formatTelegramAlert(input(GN_ES, { tracker: 'sheinbaum-presidency', trackerName: 'Presidencia de Sheinbaum', sources: 2 })))
      .toMatchInlineSnapshot(`
        "⚠️ Alerta automática sin verificar · El Universal vía Google News · tier 4 (baja confianza) · 2 fuentes
        Sheinbaum anuncia reforma tras la elección judicial

        Fuente: https://news.google.com/rss/articles/CBMiabc?oc=5
        Seguimiento · Presidencia de Sheinbaum: https://watchboard.dev/es/sheinbaum-presidency/"
      `);
  });

  it('never says "Breaking", never shows the score, never labels with the slug', () => {
    for (const c of [REUTERS_BSKY, DISCLOSE_TG, OSINT_BSKY, GN_REUTERS, GN_ES, BBC]) {
      const text = formatTelegramAlert(input(c, { tracker: 'mh17-shootdown', trackerName: 'MH17 Shootdown' }));
      expect(text).not.toMatch(/breaking \(|⚡/i);
      expect(text).not.toMatch(/score|0\.\d\d/);
      expect(text).not.toContain('(mh17-shootdown');
      expect(text.split('\n')[0]).toMatch(/^⚠️ (Unverified automated alert|Alerta automática sin verificar) · .+ · tier [1-4] /);
    }
  });

  it('a tier-4 source is labelled tier 4 even when the feed registry says 3', () => {
    expect(formatTelegramAlert(input(DISCLOSE_TG)).split('\n')[0])
      .toBe('⚠️ Unverified automated alert · @disclosetv (Telegram) · tier 4 (low confidence)');
  });

  it('flattens multi-line Telegram posts into one headline line', () => {
    const t = formatTelegramAlert(input({ ...DISCLOSE_TG, title: 'Line one\n\nline two' }));
    expect(t.split('\n')[1]).toBe('Line one line two');
  });
});

describe('formatBlueskyAlert', () => {
  const decode = (text: string, f: { index: { byteStart: number; byteEnd: number } }) =>
    new TextDecoder().decode(new TextEncoder().encode(text).slice(f.index.byteStart, f.index.byteEnd));

  it('links the source and the tracker as facets over their visible text, and sets langs', () => {
    const r = formatBlueskyAlert(input(REUTERS_BSKY));
    expect(r.langs).toEqual(['en']);
    expect(r.text.split('\n')[0]).toBe('⚠️ Unverified automated alert · Reuters · tier 2 (major outlet)');
    expect(r.facets.map((f) => decode(r.text, f))).toEqual(['bsky.app/profile/reuters.com/post/3abc', 'watchboard.dev/iran-conflict']);
    expect(r.facets.map((f) => f.features[0].uri)).toEqual([
      'https://bsky.app/profile/reuters.com/post/3abc',
      'https://watchboard.dev/iran-conflict/?utm_source=bluesky&utm_medium=alert',
    ]);
  });

  it('fits 300 graphemes with a 280-character headline, a long URL and multibyte text', () => {
    const long = { ...GN_ES, title: `${'Última hora: ñandú '.repeat(15).slice(0, 270)} - El Universal`, url: `https://news.google.com/rss/articles/${'x'.repeat(300)}` };
    const r = formatBlueskyAlert(input(long, { tracker: 'sheinbaum-presidency', trackerName: 'Presidencia de Claudia Sheinbaum Pardo', sources: 2 }));
    expect(graphemeLength(r.text)).toBeLessThanOrEqual(BSKY_MAX_GRAPHEMES);
    expect(r.text).toContain('…');
    expect(r.langs).toEqual(['es']);
    expect(decode(r.text, r.facets[1])).toBe('watchboard.dev/es/sheinbaum-presidency');
    expect(r.facets[0].features[0].uri).toBe(long.url);
  });
});
