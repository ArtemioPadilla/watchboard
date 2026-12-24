import { describe, expect, it } from 'vitest';
import { checkFigurePage, linkCandidates, saysFigure, usablePage, type CitingEvent, type FigureRow } from './figure-link';

const row = (over: Partial<FigureRow> = {}): FigureRow => ({ id: 'k', label: 'Palestinians Killed (Gaza)', value: '74,944', source: 'Gaza medical sources via WAFA (Dec 20, 2026)', lastUpdated: '2026-12-20', ...over });
const event = (over: Partial<CitingEvent> = {}): CitingEvent => ({ id: 'e', day: '2026-12-20', title: 'Gaza toll reaches 74,944', detail: 'Palestinians killed since 2023.', sources: [{ name: 'WAFA', url: 'https://english.wafa.ps/Pages/Details/177965' }], ...over });
const long = 'Words about nothing. '.repeat(100);

describe('saysFigure', () => {
  it('compares numbers, not strings', () => {
    expect(saysFigure('~2.4 million', 'some 2,412,000 people')).toBe(true);
    expect(saysFigure('~2.4 million', 'some 2.6 million people')).toBe(false);
    expect(saysFigure('$1.85 trillion USD', 'a GDP of $1.85T')).toBe(true);
    expect(saysFigure('3.75–4.00%', 'a range of 3.75% to 4.00%')).toBe(true);
    expect(saysFigure('41%', '41 people')).toBe(false);
    expect(saysFigure('74,944', 'On Dec 20, 74.944 muertos')).toBe(true);
  });
  it('does not read a date or a year as the figure', () => {
    expect(saysFigure('20', 'On December 20, 2026')).toBe(false);
    expect(saysFigure('Signed Sep 21', 'Sep 21')).toBe(false);
  });
  it('wants a word of the label near a figure any page may print', () => {
    expect(saysFigure('50%', `${long} 50% off all subscriptions`, 'Coral reefs bleached')).toBe(false);
    expect(saysFigure('50%', `${long} half, 50% of the coral reefs`, 'Coral reefs bleached')).toBe(true);
  });
});

describe('linkCandidates', () => {
  it('takes the page of the event that tells the number and cites the source named', () => {
    expect(linkCandidates(row(), [event()])).toEqual([{ url: 'https://english.wafa.ps/Pages/Details/177965', told: true }]);
  });
  it('takes none from another source, another number, another month, a live page or a list', () => {
    const src = (url: string) => event({ sources: [{ name: 'WAFA', url }] });
    for (const e of [src('https://www.bbc.com/news/12345'), src('https://english.wafa.ps/live-updates/12345'), src('https://english.wafa.ps/gaza'), event({ title: 'Gaza toll reaches 74,900' }), event({ day: '2026-11-01' })]) {
      expect(linkCandidates(row(), [e])).toEqual([]);
    }
  });
});

describe('checkFigurePage', () => {
  const wafa = 'https://english.wafa.ps/Pages/Details/177965';
  const from = (told: boolean) => ({ url: wafa, told });
  it('keeps a page that prints the figure, and one of the source named that could not be read', () => {
    expect(checkFigurePage(row(), 'https://example.com/news/2026', { status: 200, text: `${long} 74,944 killed` }).ok).toBe(true);
    expect(checkFigurePage(row(), wafa, { status: 403, text: '' }).ok).toBe(true);
    expect(checkFigurePage(row(), wafa, { status: 200, text: 'Loading' }).ok).toBe(true);
  });
  it('refuses a page read whole without the figure, a missing one and a refused one of somebody else', () => {
    expect(checkFigurePage(row(), wafa, { status: 200, text: long }).ok).toBe(false);
    expect(checkFigurePage(row(), wafa, { status: 404, text: '' }).ok).toBe(false);
    expect(checkFigurePage(row(), 'https://www.reuters.com/a', { status: 401, text: '' }).ok).toBe(false);
  });
  it('asks more of a page found through an event', () => {
    expect(checkFigurePage(row(), wafa, { status: 403, text: '' }, from(false)).ok).toBe(false);
    expect(checkFigurePage(row(), wafa, { status: 403, text: '' }, from(true)).ok).toBe(true);
    expect(checkFigurePage(row(), wafa, { status: 200, text: 'Loading' }, from(true)).ok).toBe(false);
  });
  it('is no source: an aggregator, a wiki, a front page', () => {
    for (const u of ['https://news.google.com/a/b', 'https://en.wikipedia.org/wiki/A', 'https://www.reuters.com/', 'javascript:alert(1)']) expect(usablePage(u).ok, u).toBe(false);
  });
});
