import { describe, it, expect } from 'vitest';
import {
  isNearDuplicateTitle,
  isStandingPage,
  lintEvent,
  normalizeUrl,
  resolveEventDateStrict,
  textHasFigure,
  titleFigures,
  toEventRef,
  urlDate,
  type EventRef,
  type LintContext,
  type SourceText,
} from './event-lint';

const NOW = new Date('2026-12-08T12:00:00Z');

type Ev = Record<string, unknown>;

/** Lint `ev` (new, in partition `date`) against `existing` events of the same tracker. */
function lint(
  ev: Ev,
  date: string | null,
  existing: Array<{ ev: Ev; date: string | null; isNew?: boolean }> = [],
  opts: { temporal?: 'live' | 'historical'; texts?: Map<string, SourceText>; breaking?: boolean } = {},
) {
  const refs: EventRef[] = existing.map((e, i) => ({
    ...toEventRef(e.ev, 'demo', e.date ? `trackers/demo/data/events/${e.date}.json` : 'trackers/demo/data/timeline.json', e.date, e.isNew ?? false),
    order: i,
  }));
  const file = date ? `trackers/demo/data/events/${date}.json` : 'trackers/demo/data/timeline.json';
  const self = { ...toEventRef(ev, 'demo', file, date, true), order: refs.length };
  const ctx: LintContext = {
    tracker: 'demo',
    temporal: opts.temporal ?? 'live',
    file,
    partitioned: date !== null,
    self,
    corpus: [...refs, self],
    now: NOW,
    sourceTexts: opts.texts,
    breaking: opts.breaking,
  };
  return lintEvent(ev, ctx).issues;
}

const base = (over: Ev = {}): Ev => ({
  id: 'e1',
  year: 'Dec 5, 2026',
  title: 'Parliament passes the budget',
  type: 'political',
  detail: 'x',
  sources: [{ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/world/budget-passes-2026-12-05/' }],
  ...over,
});

const rules = (issues: ReturnType<typeof lint>, severity?: 'error' | 'warning') =>
  issues.filter((i) => !severity || i.severity === severity).map((i) => i.rule);

describe('a clean event', () => {
  it('produces no issues', () => {
    expect(lint(base(), '2026-12-05')).toEqual([]);
  });
});

describe('source-tier', () => {
  it('rejects a Google News link that names nobody labelled tier 2', () => {
    const ev = base({ sources: [{ name: 'Google News (aggregated headline)', tier: 2, url: 'https://news.google.com/rss/articles/CBMi1' }] });
    // Its only source is tier 4 by the table, so the one "unverified" rule also wants the mark.
    expect(rules(lint(ev, '2026-12-05'), 'error')).toEqual(['source-tier', 'unverified-high-impact']);
    expect(rules(lint({ ...ev, status: 'unverified' }, '2026-12-05'), 'error')).toEqual(['source-tier']);
  });
});

describe('internal-text (2026-12-20 audit: 178 of 435 December files)', () => {
  it('rejects pipeline notes in the reader\'s text, not in confidenceReason', () => {
    const note = 'The article could not be opened (HTTP 403), so the details are not confirmed.';
    expect(rules(lint(base({ detail: `Talks resumed in Doha. ${note}` }), '2026-12-05'), 'error')).toEqual(['internal-text']);
    expect(rules(lint(base({ detail: 'Talks resumed in Doha, per a feed summary.' }), '2026-12-05'), 'error')).toEqual(['internal-text']);
    expect(rules(lint(base({ detail: 'Details were not confirmed by Watchboard.' }), '2026-12-05'), 'error')).toEqual(['internal-text']);
    expect(rules(lint(base({ detail: 'Talks resumed in Doha.', confidenceReason: note }), '2026-12-05'))).toEqual([]);
  });

  it('leaves news text alone', () => {
    for (const detail of [
      'The dispute could not be resolved before the deadline.',
      'Automated search flags 6,200 new asteroid candidates.',
      'The tracker of shipping data showed 12 tankers.',
      'The opposition candidate could not be reached for comment.',
    ]) expect(rules(lint(base({ detail }), '2026-12-05')), detail).toEqual([]);
  });
});

describe('unverified-high-impact', () => {
  const lone = [{ name: 'Vanguard', tier: 4, url: 'https://news.google.com/rss/articles/CBMi1' }];
  it('rejects a deadly event backed by one tier 4 source unless it is marked unverified', () => {
    const ev = base({ title: 'Gunmen kill 20 in Plateau State', sources: lone });
    expect(rules(lint(ev, '2026-12-05'), 'error')).toEqual(['unverified-high-impact']);
    // The day of a headline is the report's: the linter asks for it in words.
    expect(rules(lint({ ...ev, status: 'unverified' }, '2026-12-05'))).toEqual(['report-date']);
    expect(rules(lint({ ...ev, status: 'unverified', detail: 'Vanguard reported on December 5 that gunmen killed 20 people.' }, '2026-12-05'))).toEqual([]);
  });
  it('treats every event of a breaking run as high impact', () => {
    const ev = base({ sources: [{ name: 'Blog', tier: 3, url: 'https://blog.example/a' }] });
    expect(rules(lint(ev, '2026-12-05'))).toEqual([]);
    expect(rules(lint(ev, '2026-12-05', [], { breaking: true }), 'error')).toEqual(['unverified-high-impact']);
  });
  it('accepts a deadly event with a tier 2 source', () => {
    expect(lint(base({ title: 'Strike kills 4 in Gaza' }), '2026-12-05')).toEqual([]);
  });
});

describe('thumbnail-is-page', () => {
  it('rejects the article URL used as thumbnail', () => {
    const url = 'https://invezz.com/news/2026/12/05/oil-prices-today/';
    const ev = base({ sources: [{ name: 'Invezz', tier: 2, url }], media: [{ type: 'article', url, thumbnail: url }] });
    expect(rules(lint(ev, '2026-12-05'), 'error')).toContain('thumbnail-is-page');
  });
  it('rejects it when it only differs by tracking parameters', () => {
    const ev = base({ media: [{ type: 'article', url: 'https://a.com/x', thumbnail: 'https://www.reuters.com/world/budget-passes-2026-12-05?utm_source=rss' }] });
    expect(rules(lint(ev, '2026-12-05'))).toContain('thumbnail-is-page');
  });
  it('accepts a real image URL', () => {
    const ev = base({ media: [{ type: 'image', url: 'https://www.reuters.com/world/budget-passes-2026-12-05/', thumbnail: 'https://cdn.reuters.com/img/budget.jpg' }] });
    expect(rules(lint(ev, '2026-12-05'))).not.toContain('thumbnail-is-page');
  });
});

describe('year-imprecise', () => {
  it('rejects a bare year in a daily partition and suggests the partition date', () => {
    const issues = lint(base({ year: '2026' }), '2026-12-05');
    expect(rules(issues, 'error')).toEqual(['year-imprecise']);
    expect(issues[0].message).toContain('Dec 5, 2026');
  });
  it('rejects "Mon D" without a year and "Mon YYYY" without a day', () => {
    expect(rules(lint(base({ year: 'Dec 5' }), '2026-12-05'))).toContain('year-imprecise');
    expect(rules(lint(base({ year: 'Dec 2026' }), '2026-12-05'))).toContain('year-imprecise');
  });
  it('accepts full month names and ISO dates', () => {
    expect(lint(base({ year: 'December 5, 2026' }), '2026-12-05')).toEqual([]);
    expect(lint(base({ year: '2026-12-05' }), '2026-12-05')).toEqual([]);
  });
  it('in timeline.json, rejects a current-year bare year only on live trackers', () => {
    expect(rules(lint(base({ year: '2026' }), null))).toContain('year-imprecise');
    expect(rules(lint(base({ year: '2026' }), null, [], { temporal: 'historical' }))).not.toContain('year-imprecise');
    expect(rules(lint(base({ year: '1979' }), null))).not.toContain('year-imprecise');
  });
});

describe('url-already-cited', () => {
  const article = 'https://www.thehindu.com/news/national/indian-crew-attacked-in-mt-on-peace-vessel/article1.ece';
  const first = { id: 'crew-oct6', year: 'Oct 6, 2026', title: '11 Indian Crew Members Injured as Vessel Struck by Projectile in Strait of Hormuz', sources: [{ name: 'The Hindu', tier: 2, url: article }] };

  it('rejects old news: every source already backed an event days earlier', () => {
    const again = { id: 'crew-oct16', year: 'Oct 16, 2026', title: '11 Indian Crew Injured as Ship Hit by Projectile in Strait of Hormuz', sources: [{ name: 'The Hindu', tier: 2, url: `${article}?utm_source=x` }] };
    const issues = lint(again, '2026-10-16', [{ ev: first, date: '2026-10-06' }]);
    expect(issues.find((i) => i.rule === 'url-already-cited')).toMatchObject({ severity: 'error' });
    expect(issues.find((i) => i.rule === 'url-already-cited')!.message).toMatch(/old news.*10 days/);
  });

  it('rejects a same-day duplicate when the title says the same thing', () => {
    const dup = { ...first, id: 'crew-oct6-b', title: '11 Indian Crew Injured by Projectile in Hormuz' };
    expect(lint(dup, '2026-10-06', [{ ev: first, date: '2026-10-06' }]).find((i) => i.rule === 'url-already-cited')?.severity).toBe('error');
  });

  it('only warns when one roundup article backs two different events', () => {
    const other = { ...first, id: 'port-closed', title: 'Oman Closes Duqm Port to Tankers' };
    expect(lint(other, '2026-10-06', [{ ev: first, date: '2026-10-06' }]).find((i) => i.rule === 'url-already-cited')?.severity).toBe('warning');
  });

  it('does not count a fresh source alongside a reused one as old news', () => {
    const mixed = { ...first, id: 'crew-oct16', sources: [...first.sources, { name: 'Reuters', tier: 2, url: 'https://www.reuters.com/world/hormuz-2026-10-16/' }] };
    expect(rules(lint(mixed, '2026-10-16', [{ ev: first, date: '2026-10-06' }]), 'error')).not.toContain('url-already-cited');
  });

  it('ignores live blogs and standing official pages', () => {
    const live = 'https://www.aljazeera.com/news/liveblog/2026/11/13/live-x';
    const cdc = 'https://www.cdc.gov/ebola/situation-summary/index.html';
    const a = { ...first, sources: [{ name: 'AJ', tier: 2, url: live }, { name: 'CDC', tier: 1, url: cdc }] };
    const b = { ...a, id: 'later', title: 'Something else entirely happened' };
    expect(rules(lint(b, '2026-11-20', [{ ev: a, date: '2026-11-13' }]))).not.toContain('url-already-cited');
  });

  it('compares a new event with earlier new events of the same run, not later ones', () => {
    const twin = { ...first, id: 'crew-oct6-twin' };
    // `first` is new too and sorts before `twin`: only `twin` is reported.
    expect(rules(lint(twin, '2026-10-06', [{ ev: first, date: '2026-10-06', isNew: true }]))).toContain('url-already-cited');
  });
});

describe('possible-duplicate', () => {
  it('warns on a re-filed story within ±14 days', () => {
    const a = { id: 'dv-1', year: 'Nov 8, 2026', title: 'Trump suspends Diversity Visa (green card lottery) program', sources: [] };
    const b = { id: 'dv-2', year: 'Nov 19, 2026', title: 'Trump suspends Diversity Visa (green card lottery) program after Brown shooting', sources: [] };
    expect(lint(b, '2026-11-19', [{ ev: a, date: '2026-11-08' }]).map((i) => [i.rule, i.severity])).toEqual([['possible-duplicate', 'warning']]);
  });
  it('does not flag weekly updates with different figures', () => {
    expect(isNearDuplicateTitle('CDC weekly update: 4,410 confirmed measles cases in 2026', 'CDC weekly update: 4,588 confirmed measles cases in 2026')).toBe(false);
  });
  it('does not flag the same title outside the window', () => {
    const a = { id: 'a', year: 'Oct 1, 2026', title: 'Trump suspends Diversity Visa (green card lottery) program', sources: [] };
    expect(rules(lint({ ...a, id: 'b' }, '2026-11-01', [{ ev: a, date: '2026-10-01' }]))).not.toContain('possible-duplicate');
  });
});

describe('stale-source', () => {
  it('rejects an event dated two or more days after its only dated source (fact-check conflicto #14 shape)', () => {
    const ev = base({ sources: [{ name: 'Euronews', tier: 2, url: 'https://www.euronews.com/2026/11/17/us-criticises-ukraines-deep-strike-campaign' }] });
    const issues = lint(ev, '2026-11-19');
    expect(issues.map((i) => [i.rule, i.severity])).toEqual([['stale-source', 'error']]);
    expect(issues[0].message).toContain('2026-11-17');
  });
  it('accepts one day of drift (UTC partitions)', () => {
    const ev = base({ sources: [{ name: 'Euronews', tier: 2, url: 'https://www.euronews.com/2026/11/18/x' }] });
    expect(lint(ev, '2026-11-19')).toEqual([]);
  });
  it('accepts an old background link when a fresh source is also cited', () => {
    const ev = base({
      sources: [
        { name: 'AJ', tier: 2, url: 'https://www.aljazeera.com/features/2026/5/5/background' },
        { name: 'AJ', tier: 2, url: 'https://www.aljazeera.com/news/2026/6/2/today' },
      ],
    });
    expect(lint(ev, '2026-06-02')).toEqual([]);
  });
  it('uses a fetched publication date when there is one (fact-check general #29: The Hindu, published Oct 5, filed Oct 16)', () => {
    const url = 'https://www.thehindu.com/news/international/russia-says-it-hit-kyiv-bridge-two-vessels-in-black-sea/article71544840.ece';
    const ev = base({ sources: [{ name: 'The Hindu', tier: 2, url }] });
    expect(lint(ev, '2026-10-16')).toEqual([]); // offline: nothing to go on
    const texts = new Map<string, SourceText>([[normalizeUrl(url)!, { publishedAt: '2026-10-05', origin: 'fetch' }]]);
    expect(rules(lint(ev, '2026-10-16', [], { texts }), 'error')).toEqual(['stale-source']);
  });
});

describe('title-style', () => {
  it('warns about Title Case and about a title no opening text can take', () => {
    expect(rules(lint(base({ title: 'Oil Tanker Traffic Through Hormuz Falls After Three Attacks' }), '2026-11-06'), 'warning')).toContain('title-style');
    expect(rules(lint(base({ title: `Ships ${'avoid the strait '.repeat(9)}` }), '2026-11-06'), 'warning')).toContain('title-style');
    expect(rules(lint(base({ title: 'Oil tanker traffic through Hormuz falls after three attacks' }), '2026-11-06'), 'warning')).not.toContain('title-style');
  });
});

describe('figure-not-in-source', () => {
  const url = 'https://invezz.com/news/2026/11/06/oil-prices-today-brent-weekly-slump/';
  const ev = base({ title: 'Brent back above $100 after 3 tanker incidents', sources: [{ name: 'Invezz', tier: 3, url }] });
  it('warns when a title figure is absent from the available source text', () => {
    const texts = new Map<string, SourceText>([[normalizeUrl(url)!, { title: 'Brent nears $99 as weekly slump deepens', origin: 'triage-log' }]]);
    expect(lint(ev, '2026-11-06', [], { texts }).map((i) => [i.rule, i.severity])).toEqual([['figure-not-in-source', 'warning']]);
  });
  it('is silent when the figure is there, and when there is no text to check', () => {
    const texts = new Map<string, SourceText>([[normalizeUrl(url)!, { title: 'Brent tops $100 again', origin: 'triage-log' }]]);
    expect(lint(ev, '2026-11-06', [], { texts })).toEqual([]);
    expect(lint(ev, '2026-11-06')).toEqual([]);
  });
});

describe('duplicate-id', () => {
  it('rejects an id another file of the tracker already uses', () => {
    const a = base({ id: 'same' });
    expect(rules(lint({ ...a, title: 'Other' }, '2026-12-06', [{ ev: a, date: null }]))).toContain('duplicate-id');
  });
});

describe('helpers', () => {
  it('urlDate reads the common URL date shapes', () => {
    expect(urlDate('https://www.aljazeera.com/news/2026/10/9/x')).toBe('2026-10-09');
    expect(urlDate('https://www.bloomberg.com/news/articles/2026-10-03/x')).toBe('2026-10-03');
    expect(urlDate('https://www.france24.com/en/video/20261009-kenya-red-cross')).toBe('2026-10-09');
    expect(urlDate('https://turnto10.com/news/local/soldier-identified-massachusetts-november-4-2026')).toBe('2026-11-04');
    expect(urlDate('https://allafrica.com/stories/202610120009.html')).toBeNull();
    expect(urlDate('https://news.google.com/rss/articles/2026/10/09/x')).toBeNull();
    expect(urlDate('https://example.com/2026/02/30/x')).toBeNull();
    expect(urlDate('https://example.com/2026/10/09/%E0%A4%A')).toBe('2026-10-09'); // malformed escape does not throw
  });
  it('normalizeUrl drops tracking parameters, www and trailing slashes but keeps real query ids', () => {
    expect(normalizeUrl('https://www.bbc.co.uk/news/articles/c64?at_medium=RSS&at_campaign=rss')).toBe('bbc.co.uk/news/articles/c64');
    expect(normalizeUrl('https://example.com/story/?id=7&utm_source=x')).toBe('example.com/story?id=7');
  });
  it('isStandingPage', () => {
    expect(isStandingPage('aljazeera.com/news/liveblog/2026/11/13/x')).toBe(true);
    expect(isStandingPage('cdc.gov/ebola/situation-summary/index.html')).toBe(true);
    expect(isStandingPage('thehindu.com/news/national/article1.ece')).toBe(false);
  });
  it('titleFigures skips years and days of the month', () => {
    expect(titleFigures('Russian Missiles and 149 Drones Hit Ukraine on Oct 9, 2026')).toEqual(['149']);
    expect(titleFigures('US Has Lost 81 Aircraft; Cost Reaches $44 Billion, 3.5% of budget')).toEqual(['81', '44', '3.5']);
  });
  it('textHasFigure ignores thousands separators', () => {
    expect(textHasFigure('Russia lost 54,400 troops', '54400')).toBe(true);
    expect(textHasFigure('lost 1540 troops', '54')).toBe(false);
  });
  it('resolveEventDateStrict never assumes a year', () => {
    expect(resolveEventDateStrict('Mar 1')).toBeNull();
    expect(resolveEventDateStrict('Sept 5, 2026')).toBe('2026-09-05');
    expect(resolveEventDateStrict('2026')).toBeNull();
  });
});

describe('unmapped-type (ON-01)', () => {
  it('is an error on a new event whose type is neither a vocabulary id nor an alias (2026-12-20)', () => {
    const issues = lint(base({ type: 'brand-new-kind-of-thing' }), '2026-12-05');
    const hit = issues.filter((i) => i.rule === 'unmapped-type');
    expect(hit).toHaveLength(1);
    expect(hit[0].severity).toBe('error');
    expect(hit[0].message).toContain('ontology/event-types.json');
  });

  it('accepts every word the prompt fragment offers', async () => {
    const { wordsByType, auditCounts } = await import('../prompts/event-types');
    const { EVENT_TYPES } = await import('../../src/lib/ontology/event-types');
    const words = [...wordsByType(EVENT_TYPES, auditCounts()).values()].flat();
    expect(words.length).toBeGreaterThan(40);
    for (const type of [...words, ...EVENT_TYPES.types.map((t) => t.id)]) expect(rules(lint(base({ type }), '2026-12-05')), type).not.toContain('unmapped-type');
  });

  it('is silent for a mapped raw type in any case or spacing, and for a vocabulary id', () => {
    for (const type of ['political', '  Political ', 'DIPLOMATIC', 'conflict.assault']) {
      expect(rules(lint(base({ type }), '2026-12-05')), type).not.toContain('unmapped-type');
    }
  });
});
