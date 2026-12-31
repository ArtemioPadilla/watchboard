import { describe, it, expect } from 'vitest';
import { assessEvent, atTableTier, effectiveTier, isHighImpact, registrableDomain, reportsDeaths, sourceOrigin, sourceOrigins, statusFor } from './event-verification';
import { agentReason, clearableMark, corroboratedMark, renderVerificationRuleForPrompt, verificationStatus } from './event-verification';
import { TimelineEventSchema } from './schemas';

const ev = (title: string, sources: unknown[], extra: Record<string, unknown> = {}) => ({
  id: 'e',
  year: 'Dec 1, 2026',
  title,
  type: 'military',
  detail: 'd',
  sources,
  ...extra,
});

describe('reportsDeaths', () => {
  it('catches the usual ways a title reports deaths', () => {
    for (const t of [
      'Israeli strike kills 6 in Khan Younis',
      'Three killed in drone attack',
      'Ebola deaths surpass 4,100',
      'Death toll climbs to 74,000',
      'Flood leaves 23 dead',
      'Deadly strike on hospital',
      'Ataque deja 12 muertos en Sinaloa',
    ]) expect(reportsDeaths(t), t).toBe(true);
  });

  it('ignores phrases that only contain a death word', () => {
    for (const t of ['Court upholds death penalty for 2019 attack', 'Talks hit deadlock over Dead Sea water', 'Parliament passes the budget', 'Deadline for tariffs extended'])
      expect(reportsDeaths(t), t).toBe(false);
  });
});

describe('isHighImpact', () => {
  it('is breaking or deadly', () => {
    expect(isHighImpact(ev('Budget passes', []))).toBe(false);
    expect(isHighImpact(ev('Budget passes', []), { breaking: true })).toBe(true);
    expect(isHighImpact(ev('Budget passes', [], { breaking: true }))).toBe(true);
    expect(isHighImpact(ev('Strike kills 4', []))).toBe(true);
  });
});

describe('effectiveTier / sourceOrigin', () => {
  it('uses the table, not the declared tier', () => {
    expect(effectiveTier({ name: 'Reuters', tier: 2, url: 'https://news.google.com/rss/articles/X' })).toBe(4);
    expect(effectiveTier({ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/x' })).toBe(2);
    expect(effectiveTier({ name: 'Reuters', tier: 1 })).toBe(2);
    expect(effectiveTier({ name: 'Local Paper', tier: 3 })).toBe(3);
  });

  it('groups subdomains and second-level registries into one publisher', () => {
    expect(registrableDomain('news.bbc.co.uk')).toBe('bbc.co.uk');
    expect(registrableDomain('edition.cnn.com')).toBe('cnn.com');
    expect(sourceOrigin({ url: 'https://finance.yahoo.com/x' })).toBe(sourceOrigin({ url: 'https://news.yahoo.com/y' }));
    expect(sourceOrigin({ name: 'Ukrainian General Staff via Ukrinform' })).toBe('ukrainian general staff');
  });
});

describe('one bar for the outlets of every country (audit h4a 6, h1b 32)', () => {
  const gn = (name: string) => ({ name: `${name} (via Google News)`, tier: 2, url: 'https://news.google.com/rss/articles/CBMi9' });
  it('an outlet named by Google News meets the bar its own link would meet', () => {
    expect(statusFor(ev('Rocket kills 3 in the north', [gn('The Times of Israel')]))).toBeUndefined();
    expect(statusFor(ev('Rocket kills 3 in the north', [{ name: 'Al Jazeera', tier: 2, url: 'https://www.aljazeera.com/a' }]))).toBeUndefined();
    // and is unverified by the same rule when nobody could read the page.
    expect(verificationStatus(ev('Rocket kills 3', [gn('The Times of Israel')], { confidenceReason: 'The page could not be opened.' })).rule).toBe('not-read');
  });
  it('a state agency on its own government is not a second voice, nor enough alone', () => {
    const ukr = { name: 'Ukrinform', tier: 2, url: 'https://www.ukrinform.net/a' };
    const local = { name: 'Local site', tier: 3, url: 'https://local.example/a' };
    expect(assessEvent(ev('Zelensky says strike killed 20', [ukr, local])).independentSources).toBe(1);
    expect(statusFor(ev('Zelensky says strike killed 20', [ukr]))).toBe('unverified');
    expect(statusFor(ev('Flood kills 20 in Peru', [ukr]))).toBeUndefined();
  });
  it('one outlet under two domains, or through Google News, is one publisher', () => {
    const abc = ['https://abcnews.go.com/a', 'https://abcnews.com/a'].map((url) => sourceOrigin({ name: 'ABC News', url }));
    expect(new Set([...abc, sourceOrigin(gn('ABC News'))]).size).toBe(1);
  });
});

describe('assessEvent / statusFor — E4-09 acceptance', () => {
  it('marks a deadly event with a single tier 4 source unverified', () => {
    const e = ev('Gunmen kill 20 in Plateau State', [{ name: 'Google News', tier: 4, url: 'https://news.google.com/rss/articles/X' }]);
    expect(assessEvent(e).verified).toBe(false);
    expect(statusFor(e)).toBe('unverified');
  });

  it('marks a breaking event whose only source is an aggregator mislabelled tier 2', () => {
    const e = ev('Hamas military wing chief named', [{ name: 'Reuters', tier: 2, url: 'https://news.google.com/rss/articles/X' }]);
    expect(statusFor(e, { breaking: true })).toBe('unverified');
  });

  it('accepts one tier ≤ 2 source', () => {
    expect(statusFor(ev('Strike kills 4', [{ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/x' }]))).toBeUndefined();
  });

  it('accepts two independent tier ≤ 3 sources but not two from one publisher or two tier 4', () => {
    const two = [
      { name: 'HRW', tier: 3, url: 'https://www.hrw.org/x' },
      { name: 'ACLED', tier: 3, url: 'https://acleddata.com/y' },
    ];
    expect(statusFor(ev('Strike kills 4', two))).toBeUndefined();
    const samePublisher = [
      { name: 'Local A', tier: 3, url: 'https://paper.example/a' },
      { name: 'Local B', tier: 3, url: 'https://www.paper.example/b' },
    ];
    expect(statusFor(ev('Strike kills 4', samePublisher))).toBe('unverified');
    const twoTier4 = [
      { name: 'X post', tier: 4, url: 'https://x.com/a/status/1' },
      { name: 'Telegram', tier: 4, url: 'https://t.me/b/2' },
    ];
    expect(statusFor(ev('Strike kills 4', twoTier4))).toBe('unverified');
  });

  it('never marks an event that is not high impact', () => {
    expect(statusFor(ev('Budget passes', [{ name: 'Blog', tier: 4, url: 'https://x.blogspot.com/a' }]))).toBeUndefined();
  });
});

describe('schema', () => {
  it('accepts status "unverified" and rejects other values', () => {
    const base = ev('Strike kills 4', [{ name: 'Google News', tier: 4 }]);
    expect(TimelineEventSchema.safeParse({ ...base, status: 'unverified' }).success).toBe(true);
    expect(TimelineEventSchema.safeParse(base).success).toBe(true);
    expect(TimelineEventSchema.safeParse({ ...base, status: 'verified' }).success).toBe(false);
  });
});

describe('the one "unverified" rule (2026-12-20, round-3 audit)', () => {
  const reuters = { name: 'Reuters', tier: 2, url: 'https://www.reuters.com/world/x-2026-12-19/' };
  const gn = { name: 'Google News', tier: 4, url: 'https://news.google.com/rss/articles/CBMi9' };
  const deadly = (extra: Record<string, unknown> = {}) => ({ title: 'Strike kills 12 in Sanaa', sources: [reuters], ...extra });

  it('marks a high-impact event below the bar, and an all-tier-4 partition event whatever its impact', () => {
    expect(verificationStatus({ title: 'Strike kills 12', sources: [gn] })).toMatchObject({ status: 'unverified', rule: 'bar' });
    expect(verificationStatus({ title: 'Talks resume in Doha', sources: [gn] })).toMatchObject({ status: 'unverified', rule: 'tier4-only' });
    expect(verificationStatus({ title: 'Talks resume in Doha', sources: [gn] }, { scope: 'timeline' }).status).toBeUndefined();
    expect(verificationStatus(deadly()).status).toBeUndefined();
  });

  it('treats an unread source the same in any wording (verb-independent)', () => {
    for (const confidenceReason of [
      'The Reuters page could not be opened.',
      'The article could not be read when this was written.',
      'Google News link could not be resolved to the original.',
      'Article body could not be retrieved.',
      'Fetch failed (HTTP 403).',
      'Paywalled; headline only.',
      'Details come from the feed summary only.',
      'We were unable to access the page.',
    ]) {
      expect(verificationStatus(deadly({ confidenceReason })), confidenceReason).toMatchObject({ status: 'unverified', rule: 'not-read' });
      expect(clearableMark(deadly({ confidenceReason, status: 'unverified' })), confidenceReason).toBe(false);
    }
  });

  it('a read failure on a quiet event is not high impact, except in a breaking run', () => {
    const quiet = { title: 'Court blocks Harvard student ban', sources: [reuters], confidenceReason: 'The full article could not be read.' };
    expect(verificationStatus(quiet).status).toBeUndefined();
    expect(verificationStatus(quiet, { breaking: true })).toMatchObject({ status: 'unverified', rule: 'not-read' });
  });

  it('clears only marks whose reason blames a source tier, never a doubt about the claim', () => {
    const bsky = { name: 'Reuters', tier: 2, url: 'https://bsky.app/profile/reuters.com/post/3n4' };
    expect(clearableMark(deadly({ sources: [bsky], status: 'unverified', confidenceReason: 'Only source is a Bluesky post (tier 4).' }))).toBe(true);
    expect(clearableMark(deadly({ status: 'unverified', confidenceReason: 'Houthi claim, not independently confirmed.' }))).toBe(false);
    expect(clearableMark(deadly({ status: 'unverified' }))).toBe(true);
    expect(clearableMark(deadly())).toBe(false); // nothing to clear
  });

  it('agentReason separates the three kinds of reason', () => {
    expect(agentReason({ confidenceReason: 'Bluesky social post, tier 4' })).toMatchObject({ tierOnly: true, readFailure: false, claimDoubt: false });
    expect(agentReason({ confidenceReason: 'could not be opened' })).toMatchObject({ readFailure: true, tierOnly: false });
    expect(agentReason({ confidenceReason: 'Ministry denies the report' })).toMatchObject({ claimDoubt: true });
    expect(agentReason({})).toMatchObject({ readFailure: false, claimDoubt: false, tierOnly: false, text: '' });
  });

  it('renders the rule for prompts with all three conditions', () => {
    const t = renderVerificationRuleForPrompt({ breaking: true });
    expect(t).toMatch(/every event is HIGH IMPACT/);
    expect(t).toMatch(/every source is tier 4/);
    expect(t).toMatch(/could not read/);
    expect(renderVerificationRuleForPrompt()).toMatch(/title that reports deaths/);
  });
});

describe('corroboratedMark: the note spoke of the earlier sources (nightly of 2026-12-22)', () => {
  const src = (name: string, tier: number, url: string) => ({ name, tier, url });
  const efe = src('ABC Color (EFE)', 3, 'https://www.abc.com.py/a');
  const aj = src('Al Jazeera', 2, 'https://www.aljazeera.com/news/b');
  const starnews = src('Starnews Korea', 3, 'https://www.starnewskorea.com/c');
  const inquirer = src('Inquirer', 2, 'https://entertainment.inquirer.net/d');
  const ev = (sources: unknown[], confidenceReason?: string) => ({ title: 'Baby dies of hypothermia in Gaza', status: 'unverified', sources, ...(confidenceReason ? { confidenceReason } : {}) });
  const single = 'Single tier-3 source (EFE via ABC Color, not a listed tier-2 outlet).';
  const unread = 'The Inquirer page could not be opened; only its feed summary was available.';

  it('lifts the mark when the added source meets the bar, though the old note is still there', () => {
    expect(clearableMark(ev([efe, aj], single))).toBe(false);
    expect(corroboratedMark(ev([efe, aj], single), ev([efe], single))).toBe(true);
    expect(corroboratedMark(ev([efe, starnews], single), ev([efe], single))).toBe(true); // two independent tier 3
  });

  it('does not count a source the old note says nobody read', () => {
    expect(corroboratedMark(ev([inquirer, starnews], unread), ev([inquirer], unread))).toBe(false);
    expect(corroboratedMark(ev([inquirer, aj], unread), ev([inquirer], unread))).toBe(true);
  });

  it('keeps it for a doubt about the claim, a new note that a page could not be read, or no new source', () => {
    const claim = "Allegation of Indian involvement is Pakistan's own claim; India rejected it. Pages read.";
    expect(corroboratedMark(ev([efe, aj], claim), ev([efe], single))).toBe(false);
    expect(corroboratedMark(ev([efe, aj], 'The Al Jazeera page could not be opened.'), ev([efe], single))).toBe(false);
    expect(corroboratedMark(ev([efe, aj], single), ev([aj, efe], single))).toBe(false);
  });
});

describe('sourceOrigins (reader, 2026-12-31)', () => {
  const gn = 'https://news.google.com/rss/articles/CBMi1';
  it('does not count an outlet again for its Google News link', () => {
    const own = { name: 'Vanguardia', url: 'https://vanguardia.com.mx/a', tier: 3 };
    expect(new Set(sourceOrigins([own, { name: 'Vanguardia (via Google News)', url: gn, tier: 3 }])).size).toBe(1);
    expect(new Set(sourceOrigins([own, { name: 'El Horizonte (via Google News)', url: gn, tier: 3 }])).size).toBe(2);
  });
});

describe('atTableTier', () => {
  it('lowers a tier the table does not allow and raises none', () => {
    expect(atTableTier([
      { name: 'Quantinuum', url: 'https://www.quantinuum.com/x', tier: 1 },
      { name: 'Reuters', url: 'https://www.reuters.com/x', tier: 3 },
      { name: 'NASA', url: 'https://www.nasa.gov/x', tier: 1 },
    ]).map((s) => s.tier)).toEqual([3, 3, 1]);
  });
});
