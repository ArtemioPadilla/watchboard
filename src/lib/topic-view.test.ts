import { describe, it, expect } from 'vitest';
import { SUPPORTED_LOCALES as LOCALES } from '../i18n/translations';
import type { KpiItem, Source } from './schemas';
import type { FlatEvent } from './timeline-utils';
import { caveatOf, domainName, figureViews, folded, isNewsChange, ownOpening, fold, headlineEvent, latestRows, openingBlock, plain, rowDay, SECTION_ANCHOR, sectionName, splitLead, TOPIC_SECTIONS, TOPIC_TEXT, topicSections } from './topic-view';

const src = (name: string, url: string, tier: 1 | 2 | 3 | 4 = 2): Source => ({ name, url, tier, pole: 'western' }) as Source;
const ev = (id: string, day: string, title = id, o: Partial<FlatEvent> = {}): FlatEvent => ({ id, year: day, title, type: 'military', detail: `About ${id}.`, sources: [src('Reuters', 'https://www.reuters.com/a')], resolvedDate: day, ...o }) as FlatEvent;
const NOW = new Date('2026-12-22T10:00:00Z');

describe('sections', () => {
  it('keeps the page order whatever the topic has', () => {
    expect(topicSections({ military: true, latest: true, figures: true })).toEqual(['latest', 'figures', 'military']);
    expect(TOPIC_SECTIONS.slice(0, 5)).toEqual(['latest', 'elsewhere', 'video', 'upcoming', 'storylines']);
  });

  it('keeps the addresses links across the site use', () => {
    expect(SECTION_ANCHOR.casualties).toBe('sec-humanitarian');
    expect(SECTION_ANCHOR.claims).toBe('sec-contested');
    expect(new Set(Object.values(SECTION_ANCHOR)).size).toBe(TOPIC_SECTIONS.length);
  });

  it("uses a topic's own section name, marked as English, and ours for the usual ones", () => {
    const nav = [{ id: 'sec-economic', label: 'The Money' }, { id: 'sec-military', label: 'Military' }];
    expect(sectionName('economic', nav, 'es')).toEqual({ label: 'The Money', lang: 'en' });
    expect(sectionName('economic', nav, 'es', {}, (text) => ({ text: `${text} (es)` }))).toEqual({ label: 'The Money (es)' });
    expect(sectionName('economic', nav, 'es', {}, (text) => ({ text, lang: 'en' }))).toEqual({ label: 'The Money', lang: 'en' });
    expect(sectionName('economic', nav, 'en')).toEqual({ label: 'The Money' });
    expect(sectionName('military', nav, 'es')).toEqual({ label: 'Operaciones militares' });
    // One the strings know, whichever topic uses it.
    expect(sectionName('economic', [{ id: 'economic', label: 'Market' }], 'es')).toEqual({ label: 'Mercado' });
    expect(sectionName('casualties', [], 'en')).toEqual({ label: 'Human toll' });
  });

  it('every language has every word', () => {
    const keys = Object.keys(TOPIC_TEXT.en).sort();
    for (const l of LOCALES) {
      expect(Object.keys(TOPIC_TEXT[l]).sort()).toEqual(keys);
      expect(Object.keys(TOPIC_TEXT[l].doubt).sort()).toEqual(Object.keys(TOPIC_TEXT.en.doubt).sort());
    }
    expect(domainName('human-rights', 'es')).toBe('Derechos humanos');
    expect(domainName('something new', 'es')).toBe('Tema');
  });
});

describe('splitLead', () => {
  const sentence = 'The agency said the talks would go on in Geneva for another week. ';
  it('a short text stays whole', () => expect(splitLead('Two sides met. They agreed.', 520)).toEqual({ lead: 'Two sides met. They agreed.', rest: '' }));
  it('cuts between sentences and loses nothing', () => {
    const { lead, rest } = splitLead(sentence.repeat(12), 300);
    expect(lead.length).toBeLessThanOrEqual(300);
    expect(lead.endsWith('week.')).toBe(true);
    expect(`${lead} ${rest}`).toBe(sentence.repeat(12).trim());
  });
  it('cuts one endless sentence at a word, and says so', () => {
    const { lead, rest } = splitLead('word '.repeat(200), 100);
    expect(lead).toMatch(/^word( word)*…$/);
    expect(rest.startsWith('…')).toBe(true);
  });
  it('reads the entities and tags old texts carry', () => expect(plain('A &amp; B<br/>&quot;C&quot;')).toBe('A & B "C"'));
});

describe('headlineEvent', () => {
  const events = [ev('a', '2026-12-20', 'Ukraine hits Crimea bridge again as Russian attacks kill seven'), ev('b', '2026-12-19', 'EU leaders agree new sanctions package')];
  it('finds the event the headline tells', () => expect(headlineEvent('Ukraine Hits Crimea Bridge Again as Russian Attacks Kill Seven', events)?.id).toBe('a'));
  it('matches the title the page shows, not the English one behind it', () => {
    const headline = 'Ucrania ataca de nuevo el puente de Crimea';
    expect(headlineEvent(headline, events)).toBeUndefined();
    expect(headlineEvent(headline, events, (e) => (e.id === 'a' ? headline : e.title))?.id).toBe('a');
  });
  it('finds none when the words differ', () => expect(headlineEvent('Winter offensive enters its third month', events)).toBeUndefined());
});

describe('latestRows', () => {
  const o = { slug: 'x', locale: 'en' as const, basePath: '/' };
  const events = [ev('a', '2026-12-20'), ev('b', '2026-12-19'), ev('c', '2026-12-18'), ev('d', '2026-12-17')];

  it('leaves out the event the headline already told', () => {
    expect(latestRows(events, { ...o, except: 'a' }).map((r) => r.id)).toEqual(['b', 'c', 'd']);
    // …but a list of three keeps it: leaving it out would empty the block.
    expect(latestRows(events.slice(0, 3), { ...o, except: 'a' })).toHaveLength(3);
  });

  it('links the event in English and opens it in place in other languages', () => {
    expect(latestRows(events, o)[0]).toMatchObject({ href: '/x/events/2026-12-20-a/' });
    const es = latestRows(events, { ...o, locale: 'es', english: new Set(['a']) });
    expect(es[0]).toMatchObject({ detail: 'About a.', lang: 'en' });
    expect(es[0].href).toBeUndefined();
    expect(es[1].lang).toBeUndefined();
  });

  it('says a title in the page\'s language by itself: the memory has it, or the day\'s edition told it', () => {
    const rows = latestRows(events, {
      ...o, locale: 'es', english: new Set(['a', 'b', 'c']),
      say: (text) => (text === 'b' ? { text: 'be' } : { text, lang: 'en' }), told: new Map([['a', { title: 'La a', text: 'Sobre la a.' }]]),
    });
    expect(rows[0]).toMatchObject({ title: 'La a', detail: 'Sobre la a.' });
    expect([rows[0].lang, rows[0].detailLang]).toEqual([undefined, undefined]);
    expect(rows[1]).toMatchObject({ title: 'be', detail: 'About b.', detailLang: 'en' });
    expect(rows[1].lang).toBeUndefined();
    expect(rows[2]).toMatchObject({ title: 'c', lang: 'en' });
  });

  it('in Spanish opens the event whose page exists in Spanish', () => {
    const es = latestRows(events, { ...o, locale: 'es', basePath: '/wb/', spanish: new Set(['b']) });
    expect(es[1]).toMatchObject({ href: '/wb/es/x/events/2026-12-19-b/' });
    expect(es[1].detail).toBeUndefined();
    expect(es[0].href).toBeUndefined();
    expect(latestRows(events, { ...o, locale: 'fr', spanish: new Set(['b']) })[1].href).toBeUndefined();
  });

  it('counts publishers, not links: one outlet twice is one', () => {
    const sources = [src('BBC (Bluesky)', 'https://bsky.app/profile/bbc.com/post/1', 4), src('BBC', 'https://www.bbc.com/news/1'), src('AP', 'https://apnews.com/1', 1)];
    expect(latestRows([ev('a', '2026-12-20', 'a', { sources })], o)[0].publisher).toBe('AP +1');
    expect(latestRows([ev('a', '2026-12-20', 'a', { sources: [] })], o)[0].publisher).toBeUndefined();
  });

  it('dates a row with its year once it is not this one', () => {
    expect(rowDay('2026-12-20', 'en', NOW)).not.toMatch(/2026/);
    expect(rowDay('2025-12-20', 'es', NOW)).toMatch(/2025/);
  });
});

describe('figureViews', () => {
  const kpi = (o: Partial<KpiItem>): KpiItem => ({ id: 'k', label: 'L', value: '12', color: 'red', source: 'UN', contested: false, ...o }) as KpiItem;
  const view = (o: Partial<KpiItem>, temporal: 'live' | 'historical' = 'live') => figureViews([kpi(o)], { now: NOW, temporal, locale: 'en' })[0];

  it('an old figure of an open topic says so; a closed topic never does', () => {
    expect(view({ lastUpdated: '2026-08-01' })).toMatchObject({ old: true, date: 'Aug 1, 2026' });
    expect(view({ lastUpdated: '2026-08-01' }, 'historical').old).toBe(false);
    expect(view({ lastUpdated: '2026-12-20' }).old).toBe(false);
  });
  it('a day counter carries no date: it is computed today', () => expect(view({ dayCounter: { from: 'startDate' }, lastUpdated: '2026-01-01' }).date).toBeUndefined());
  it('makes room for what the value is', () => {
    expect(view({ value: '~1.6M' }).size).toBe('l');
    expect(view({ value: '19.26% (116,250 km²)' }).size).toBe('m');
    expect(view({ value: 'Ceasefire in force since 10 October, violated daily' }).size).toBe('s');
  });
  it('writes the change from its parts when nobody wrote it', () => {
    expect(view({ deltaDetail: { value: 1200, direction: 'up', period: '24 h' } })).toMatchObject({ change: '+1,200, 24 h' });
    expect(view({ deltaDetail: { value: 0, direction: 'flat', period: '24 h' } }).change).toBeUndefined();
    expect(view({ delta: '+3 today', deltaDetail: { value: 1, direction: 'up', period: 'x' } }).change).toBe('+3 today');
  });
  it('a change longer than a line keeps its first sentence and folds the rest', () => {
    const long = 'Up from 650 a week ago, on three missions. The 651st came on Aug 19 from Vandenberg, the 652nd and 653rd two days later, and the 654th on Aug 25 from Cape Canaveral.';
    const v = view({ delta: long });
    expect(v.change).toBe('Up from 650 a week ago, on three missions.');
    expect(v.changeRest).toMatch(/^The 651st.*Canaveral\.$/);
    expect(view({ delta: '+3 today' }).changeRest).toBeUndefined();
  });
  it('on a localized page each part is said in its language, or marked where it stays in English', () => {
    const say = {
      text: (text: string) => text === 'L' ? { text: 'Cerco' } : { text, lang: 'en' },
      value: (text: string) => text === '24 h' || !/[a-z]{3}/i.test(text) ? { text } : { text, lang: 'en' },
    };
    const es = (o: Partial<KpiItem>) => figureViews([kpi(o)], { now: NOW, temporal: 'live', locale: 'es', say })[0];
    expect(es({ value: 'Blockade reinstated', delta: '-2% from the peak' })).toMatchObject({ label: 'Cerco', valueLang: 'en', changeLang: 'en' });
    expect(es({ label: 'Zzyzx', contested: true, contestNote: 'Both sides differ' })).toMatchObject({ labelLang: 'en', note: { text: 'Both sides differ', lang: 'en' } });
    const plain = es({ value: '1,299 ha', deltaDetail: { value: 1200, direction: 'up', period: '24 h' } });
    expect(plain.change).toBe('+1,200, 24 h');
    for (const k of ['labelLang', 'valueLang', 'changeLang']) expect(plain).not.toHaveProperty(k);
    expect(view({ value: 'Blockade reinstated' })).not.toHaveProperty('valueLang');
  });
});

describe('openingBlock', () => {
  it('never says nothing is recorded over events without a day', () => {
    expect(openingBlock({ frame: 'conflict', chapters: 4, dated: 0, recorded: 78 })).toBe('contents');
    expect(openingBlock({ frame: 'conflict', chapters: 2, dated: 0, recorded: 78 })).toBeUndefined();
    expect(openingBlock({ frame: 'conflict', chapters: 4, dated: 9, recorded: 78 })).toBe('latest');
    expect(openingBlock({ frame: 'history', chapters: 4, dated: 9, recorded: 78 })).toBe('contents');
    expect(openingBlock({ frame: 'country', chapters: 0, dated: 0, recorded: 0 })).toBe('latest');
  });
});

describe('fold', () => {
  it('never hides a single row', () => {
    expect(fold([1, 2, 3], 2)).toEqual({ first: [1, 2, 3], rest: [] });
    expect(fold([1, 2, 3, 4], 2)).toEqual({ first: [1, 2], rest: [3, 4] });
  });
});

describe('a page whose headline waits for its translation', () => {
  const say = (text: string) => (text.startsWith('T') ? { text: `pt ${text}` } : { text, lang: 'en' });
  const o = { locale: 'pt' as const, english: new Set(['a', 'b', 'c']), say };
  it('opens with the newest event it can tell in its language, whole when it can', () => {
    const events = [ev('a', '2026-12-30', 'English only'), ev('b', '2026-12-28', 'Title', { detail: 'Text' }), ev('d', '2026-12-20', 'Já traduzido')];
    expect(ownOpening(events, o)).toEqual({ event: events[1], title: 'pt Title', text: 'pt Text' });
    expect(ownOpening([events[0], ev('c', '2026-12-28', 'Title', { detail: 'English' })], o)).toEqual({ event: expect.objectContaining({ id: 'c' }), title: 'pt Title' });
  });
  it('and not with one of weeks before the news', () => {
    expect(ownOpening([ev('a', '2026-12-30', 'English only'), ev('d', '2026-12-10', 'Já traduzido')], o)).toBeUndefined();
    expect(ownOpening([], o)).toBeUndefined();
  });
});

describe('what a figure says beside its number', () => {
  const kpi = (more: Partial<KpiItem>): KpiItem => ({ id: 'k', label: 'K', value: '2', color: 'red', source: 'S', contested: false, lastUpdated: '2026-12-20', trend: 'up', ...more }) as KpiItem;
  const view = (more: Partial<KpiItem>) => figureViews([kpi(more)], { now: NOW, temporal: 'live', locale: 'en' })[0];
  it('the news of a day is not its change: it goes to the notes, and its arrow with it', () => {
    const v = view({ delta: "Sep 10: ICJ concludes hearings on Germany's bid" });
    expect([v.change, v.trend, v.changeNote?.text]).toEqual([undefined, undefined, "Sep 10: ICJ concludes hearings on Germany's bid"]);
    expect(isNewsChange('Up from 80+ countries in 2024')).toBe(false);
    expect(view({ delta: '+4 since Sep 8' })).toMatchObject({ change: '+4 since Sep 8', trend: 'up' });
  });
  it('says at once what it includes', () => {
    const note = 'Includes missing people declared dead by law: 3,915 earlier in December and 541 more.';
    expect(view({ contested: true, contestNote: note }).caveat?.text).toBe('Includes missing people declared dead by law');
    expect(caveatOf('Hamas gives another figure.', { text: 'x' })).toBeUndefined();
  });
  it('keeps the unit on the line of its number', () => {
    expect(view({ value: 'US$220,000 M' })).toMatchObject({ value: 'US$220,000\u00a0M', size: 'm' });
  });
  it('a fold names what it hides, as far as it fits', () => {
    expect(folded(['Gold, one ounce (price of the PAXG token)', 'Bitcoin', 'Ether'])).toBe(': Gold, Bitcoin, Ether');
    expect(folded(['A very long name of a figure that goes on', 'Another one just as long as that'])).toBe(': A very long name of a figure that goes on…');
  });
});
