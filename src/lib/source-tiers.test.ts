import { describe, it, expect } from 'vitest';
import {
  AGGREGATOR_HOSTS,
  blueskyDomainHandle,
  checkSourceTier,
  classifySource,
  hostOf,
  isOfficialHost,
  majorOutletForName,
  MAJOR_OUTLETS,
  renderTierTableForPrompt,
  speaksForItself,
} from './source-tiers';

/**
 * The fixed outlet → tier table (review item AI-06). The cases are the ones
 * the 2026-12 fact-check found mislabelled in production.
 */
describe('hostOf', () => {
  it('normalises www., m. and case', () => {
    expect(hostOf('https://WWW.Reuters.com/world/x')).toBe('reuters.com');
    expect(hostOf('https://m.dawn.com/news/1')).toBe('dawn.com');
  });
  it('returns null for non-http or unparseable input', () => {
    expect(hostOf('mailto:a@b.c')).toBeNull();
    expect(hostOf('not a url')).toBeNull();
    expect(hostOf(undefined)).toBeNull();
  });
});

describe('classifySource — the URL decides', () => {
  it('gives a Google News item the tier of the outlet it names, the same for every country', () => {
    const gn = (name: string) => classifySource({ name, url: 'https://news.google.com/rss/articles/CBMi123' });
    for (const n of ['The Jerusalem Post (via Google News)', 'Haaretz via Google News', 'UPI (via Google News)', 'Google News (Arab News listing)', 'Google News (relaying Politico)', 'Google News (Kyiv Independent report, original not resolved)']) expect(gn(n).bestTier, n).toBe(2);
    expect(gn('Khao Sod English (via Google News)').bestTier).toBe(3);
    // It names nobody, or hides that nobody opened the page.
    for (const n of ['Google News (aggregated headline)', 'Google News', 'Google News (multiple outlets)', 'Reuters']) expect(gn(n).bestTier, n).toBe(4);
  });

  it('knows a state outlet on its own government, whichever the government', () => {
    const says = (url: string, text: string) => speaksForItself({ name: 'x', url }, text);
    expect(says('https://www.ukrinform.net/a', "Zelensky says the FP-7 hit its target")).toBe(true);
    expect(says('https://tass.com/a', 'Bank of Russia holds its key rate')).toBe(true);
    expect(says('https://www.aljazeera.com/a', 'Qatar says talks resume in Doha')).toBe(true);
    expect(says('https://www.aljazeera.com/a', 'Israeli strike hits Khan Younis')).toBe(false);
    expect(says('https://www.timesofisrael.com/a', 'IDF kills Hamas officer')).toBe(false);
  });

  it('treats Yahoo, MSN and AllAfrica as aggregators', () => {
    for (const url of [
      'https://finance.yahoo.com/news/x.html',
      'https://www.msn.com/en-us/news/world/x',
      'https://allafrica.com/stories/202610120009.html',
      'https://live.libnanews.com/event/ev-1',
    ]) {
      expect(classifySource({ name: 'x', url }).bestTier, url).toBe(4);
    }
  });

  it('caps a news outlet at tier 2: Le Monde and Al Jazeera are not official sources', () => {
    expect(classifySource({ name: 'Le Monde', url: 'https://www.lemonde.fr/politique/article/2026/10/13/x.html' })).toMatchObject({ kind: 'major-outlet', bestTier: 2 });
    expect(classifySource({ name: 'Al Jazeera', url: 'https://www.aljazeera.com/video/newsfeed/2026/10/13/x' })).toMatchObject({ kind: 'major-outlet', bestTier: 2 });
  });

  it('allows tier 1 on official domains only', () => {
    for (const url of [
      'https://www.bankofengland.co.uk/monetary-policy-report/2026/november-2026',
      'https://www.interieur.gouv.fr/actualites/x',
      'https://www.state.gov/x',
      'https://news.un.org/en/story/2026/10/1',
      'https://www.who.int/news/item/x',
      'https://paho.org/en/news/17-11-2026-x',
      'https://www.gob.mx/presidencia/prensa/x',
      'https://www.mod.gov.ua/en/news/x',
      'https://www.idf.il/en/x',
      'https://www.kremlin.ru/events/president/news/1',
    ]) {
      expect(classifySource({ name: 'x', url }), url).toMatchObject({ kind: 'official', bestTier: 1 });
    }
  });

  it('does not mistake a .com that contains "gov" or "go" for a government domain', () => {
    expect(isOfficialHost('abcnews.go.com')).toBe(false);
    expect(isOfficialHost('govexec.com')).toBe(false);
    expect(isOfficialHost('reliefweb.int')).toBe(false); // republishes others' reports
  });

  it('caps an unlisted domain at tier 3 (2026-12-20 audit: unlisted sites cleared the high-impact bar alone)', () => {
    for (const url of ['https://riotimesonline.com/x', 'https://oilprice.com/Energy/x.html', 'https://www.lineadirectaportal.com/x']) {
      expect(classifySource({ name: 'x', url }), url).toMatchObject({ kind: 'unknown', bestTier: 3 });
      expect(checkSourceTier({ url, tier: 2 }), url).toMatchObject({ severity: 'warning' });
      expect(checkSourceTier({ url, tier: 3 }), url).toBeNull();
    }
  });

  it('lists established national and regional newsrooms at tier 2', () => {
    for (const url of [
      'https://www.premiumtimesng.com/news/x.html',
      'https://www.clarin.com/politica/x.html',
      'https://www.excelsior.com.mx/nacional/x/1',
      'https://www.philstar.com/headlines/2026/12/19/x',
      'https://www.gmanetwork.com/news/topstories/nation/1/x',
      'https://www.aa.com.tr/en/world/x/1',
      'https://www.radiookapi.net/2026/12/19/actualite/x',
      'https://english.aawsat.com/x',
      'https://english.alarabiya.net/News/x',
      'https://www.taipeitimes.com/News/x',
      'https://www.tribune.com.pk/story/1/x',
      'https://en.sedaily.com/x',
      'https://www.animalpolitico.com/x',
      'https://www.news24.com/x',
    ]) {
      expect(classifySource({ name: 'x', url }), url).toMatchObject({ kind: 'major-outlet', bestTier: 2 });
    }
    // Name only, no URL.
    expect(classifySource({ name: 'Clarín' })).toMatchObject({ kind: 'major-outlet', bestTier: 2 });
    expect(classifySource({ name: 'Anadolu Agency' })).toMatchObject({ kind: 'major-outlet', bestTier: 2 });
  });

  it('keeps advocacy and anonymous sites off the outlet list', () => {
    for (const url of ['https://www.middleeastmonitor.com/x', 'https://imemc.org/x', 'https://riotimesonline.com/x', 'https://www.telesurtv.net/x']) {
      expect(classifySource({ url }).kind, url).toBe('unknown');
    }
  });

  it('puts ReliefWeb at the institutional tier, never official', () => {
    expect(classifySource({ url: 'https://reliefweb.int/report/yemen/x' })).toMatchObject({ kind: 'institutional', bestTier: 3 });
  });

  it('every listed outlet host classifies as that outlet (no host shadowed by another rule)', () => {
    for (const o of MAJOR_OUTLETS) {
      for (const h of o.hosts) expect(classifySource({ url: `https://${h}/x/y` }).kind, h).toBe('major-outlet');
    }
  });

  it('puts wikis and social platforms at tier 4', () => {
    expect(classifySource({ name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/X' }).bestTier).toBe(4);
    expect(classifySource({ name: 'DG ISPR', url: 'https://x.com/OfficialDGISPR/status/1' }).bestTier).toBe(4);
    expect(classifySource({ name: 'BNO', url: 'https://t.me/BNONews/4057' }).bestTier).toBe(4);
  });

  it('rates a Bluesky post by a listed outlet\'s domain handle at the outlet\'s tier (2026-12 audit: 100 citations shown as tier 4)', () => {
    // Real citations of 10-19 December.
    for (const url of [
      'https://bsky.app/profile/reuters.com/post/3n4seegyvc52p',
      'https://bsky.app/profile/apnews.com/post/3n4rxbnq2rs2x',
      'https://bsky.app/profile/aljazeera.com/post/3n4t7z524gu2s',
    ]) {
      const c = classifySource({ name: 'Reuters', url });
      expect(c, url).toMatchObject({ kind: 'major-outlet', bestTier: 2 });
      expect(c.rule).toMatch(/domain-verified handle/);
      expect(checkSourceTier({ url, tier: 2 })).toBeNull();
    }
    expect(classifySource({ url: 'https://bsky.app/profile/hrw.org/post/x' })).toMatchObject({ kind: 'institutional', bestTier: 3 });
    expect(classifySource({ url: 'https://bsky.app/profile/un.org/post/x' })).toMatchObject({ kind: 'official', bestTier: 1 });
  });

  it('keeps every other Bluesky account at tier 4', () => {
    for (const url of [
      'https://bsky.app/profile/someone.bsky.social/post/x',
      'https://bsky.app/profile/random-blog.net/post/x',
      'https://bsky.app/profile/did:plc:abc123/post/x',
      'https://bsky.app/profile/reuters/post/x',
      'https://bsky.app/search?q=reuters.com',
    ]) expect(classifySource({ url }), url).toMatchObject({ kind: 'social', bestTier: 4 });
    expect(checkSourceTier({ url: 'https://bsky.app/profile/someone.bsky.social/post/x', tier: 2 })?.severity).toBe('error');
    expect(blueskyDomainHandle('https://bsky.app/profile/Reuters.com/post/x')).toBe('reuters.com');
    expect(blueskyDomainHandle('https://example.com/profile/reuters.com/post/x')).toBeNull();
  });
});

describe('classifySource — the name decides only without a URL', () => {
  it('recognises aggregator names', () => {
    expect(classifySource({ name: 'Google News (aggregated)' }).kind).toBe('aggregator');
    expect(classifySource({ name: 'Yahoo News' }).kind).toBe('aggregator');
  });
  it('recognises major outlets by their leading name', () => {
    expect(majorOutletForName('Reuters / AP')?.name).toBe('Reuters');
    expect(classifySource({ name: 'Al Jazeera' })).toMatchObject({ kind: 'major-outlet', bestTier: 2 });
  });
  it('lets a Le Monde URL win over a "Google News" label', () => {
    expect(classifySource({ name: 'Google News', url: 'https://www.lemonde.fr/x/article/2026/10/13/y.html' }).kind).toBe('major-outlet');
  });
  it('tells the Telegram app from a historical telegram', () => {
    expect(classifySource({ name: 'Prigozhin Telegram statements, June 2023' }).kind).toBe('social');
    expect(classifySource({ name: 'Rybar (Telegram)' }).kind).toBe('social');
    for (const name of ['Barbara Tuchman, The Zimmermann Telegram (1958)', 'Gary Bass, The Blood Telegram (Knopf, 2013)', 'German blank cheque telegram, July 5, 1914 (Bundesarchiv)']) {
      expect(classifySource({ name }).kind, name).not.toBe('social');
    }
  });
  it('does not guess about an unrecognised name without a URL', () => {
    expect(classifySource({ name: 'IDF statement' })).toMatchObject({ by: 'none', bestTier: 1 });
  });
});

describe('checkSourceTier', () => {
  it('rejects "Google News" at tier 2 (fact-check general #13, #28)', () => {
    const v = checkSourceTier({ name: 'Google News', tier: 2, url: 'https://news.google.com/rss/articles/CBMiW0' });
    expect(v?.severity).toBe('error');
    expect(v?.message).toMatch(/tier 4/);
  });
  it('rejects an aggregator at tier 3 too: the table says 4', () => {
    expect(checkSourceTier({ name: 'Google News', tier: 3, url: 'https://news.google.com/rss/articles/x' })?.severity).toBe('error');
  });
  it('accepts an aggregator honestly labelled tier 4', () => {
    expect(checkSourceTier({ name: 'Google News (headline)', tier: 4, url: 'https://news.google.com/rss/articles/x' })).toBeNull();
  });
  it('rejects Le Monde at tier 1 (fact-check general #24, #37)', () => {
    expect(checkSourceTier({ name: 'Le Monde', tier: 1, url: 'https://www.lemonde.fr/societe/live/2026/10/13/x' })?.severity).toBe('error');
  });
  it('only warns on tier 1 for an unlisted domain: it may be an official site the list lacks', () => {
    expect(checkSourceTier({ name: 'Rubin forum', tier: 1, url: 'https://www.rubin.community/t/x/1' })?.severity).toBe('warning');
  });
  it('never complains about under-claiming', () => {
    expect(checkSourceTier({ name: 'Bank of England', tier: 2, url: 'https://www.bankofengland.co.uk/x' })).toBeNull();
    expect(checkSourceTier({ name: 'Reuters', tier: 3, url: 'https://www.reuters.com/x' })).toBeNull();
  });
  it('ignores entries without a valid tier', () => {
    expect(checkSourceTier({ name: 'Google News', url: 'https://news.google.com/x' })).toBeNull();
  });
});

describe('renderTierTableForPrompt', () => {
  it('names the scale and the aggregator domains the checks enforce', () => {
    const text = renderTierTableForPrompt();
    expect(text).toMatch(/Tier 1/);
    expect(text).toMatch(/Tier 4/);
    expect(text).toContain('news.google.com');
    for (const h of AGGREGATOR_HOSTS.filter((h) => h !== 'google.com')) expect(text).toContain(h);
  });

  it('lists the tier-2 outlets and says any other domain is tier 3', () => {
    const text = renderTierTableForPrompt();
    for (const o of MAJOR_OUTLETS) expect(text).toContain(o.hosts[0]);
    expect(text).toMatch(/NOT listed above is also tier 3 at best/);
  });

  it('states the Bluesky outlet-account rule the checks apply', () => {
    expect(renderTierTableForPrompt()).toMatch(/bsky\.app\/profile\/reuters\.com.*outlet's tier.*\*\.bsky\.social.*tier 4/);
  });
});

// The BBC serves its RSS from feeds.bbci.co.uk and pictures from ichef.bbci.co.uk:
// since unknown hosts default to tier 3 (2026-12-20), that host must be the BBC's.
describe('BBC hosts', () => {
  it('feeds.bbci.co.uk is the BBC (tier 2)', () => {
    expect(classifySource({ url: 'https://feeds.bbci.co.uk/news/world/rss.xml', name: '' }).bestTier).toBe(2);
  });
});


describe("an issuer's own release (reader, 2026-12-31)", () => {
  it('is tier 3 on a release wire and on its newsroom, never official', () => {
    for (const url of ['https://www.globenewswire.com/news-release/2026/x.html', 'https://ir.intelliatx.com/news/x', 'https://newsroom.ibm.com/x']) {
      expect(classifySource({ name: 'Intellia', url }), url).toMatchObject({ kind: 'institutional', bestTier: 3 });
    }
  });
  it('leaves official pages on such subdomains, and papers, at tier 1', () => {
    for (const url of ['https://press.un.org/en/2026/x.htm', 'https://ir.usembassy.gov/x/', 'https://www.nature.com/articles/x', 'https://www.government.nl/x']) {
      expect(classifySource({ name: 'x', url }).bestTier, url).toBe(1);
    }
  });
});
