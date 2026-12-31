import { describe, expect, it } from 'vitest';
import { UpcomingSchema, type UpcomingItem } from './schemas';
import { calendarFile, calendarPath, dateRow, datesAhead, editionDates, lastDay, whenLabel } from './upcoming';

const TODAY = '2026-12-22';
const item = (over: Partial<UpcomingItem> = {}): UpcomingItem => ({
  id: 'mandate-ends', date: '2026-12-31', title: 'The mandate of the UN force in Lebanon ends', titleEs: 'Termina el mandato de la fuerza de la ONU en Líbano',
  sources: [{ name: 'Al Jazeera — UN votes on terms', url: 'https://www.aljazeera.com/x', tier: 2 }], ...over,
});

it('the schema takes a day or a month, and a last day only after a first', () => {
  const ok = (o: object) => UpcomingSchema.safeParse({ ...item(), ...o }).success;
  expect([ok({}), ok({ date: '2027-04' }), ok({ until: '2027-01-02' })]).toEqual([true, true, true]);
  expect([ok({ date: '2027-02-30' }), ok({ date: '2027-13' }), ok({ date: 'spring' }), ok({ until: '2026-12-31' }), ok({ date: '2027-04', until: '2027-04-30' }), ok({ sources: [] })]).toEqual(Array(6).fill(false));
});

describe('datesAhead', () => {
  const rows = [item({ id: 'month', date: '2026-12' }), item({ id: 'past', date: '2026-12-21' }), item({ id: 'today', date: TODAY }), item({ id: 'lasting', date: '2026-12-20', until: '2026-12-26' }), item({ id: 'far', date: '2027-04-18' })];
  it('leaves out what is over and orders by day, a bare month after its days', () => {
    expect(datesAhead(rows, TODAY).map((r) => r.id)).toEqual(['lasting', 'today', 'month', 'far']);
    expect(datesAhead(rows, '2027-01-01').map((r) => r.id)).toEqual(['far']);
  });
  it('a window holds days only', () => expect(datesAhead(rows, TODAY, 14).map((r) => r.id)).toEqual(['lasting', 'today']));
  it('a month lasts to its end', () => expect([lastDay({ date: '2027-02' }), lastDay({ date: '2028-02' })]).toEqual(['2027-02-28', '2028-02-29']));
});

it('writes when in the four languages', () => {
  const near = { date: '2026-12-24' };
  const range = { date: '2026-12-24', until: '2026-12-26' };
  const across = { date: '2026-12-31', until: '2027-01-02' };
  expect(whenLabel(near, 'en', TODAY)).toBe('Thu, Dec 24');
  expect(whenLabel(near, 'es', TODAY)).toBe('jue 24 dic');
  expect(whenLabel(range, 'en', TODAY)).toBe('Dec 24–26');
  expect(whenLabel(range, 'es', TODAY)).toBe('24–26 dic');
  expect(whenLabel(across, 'en', TODAY)).toBe('Dec 31 – Jan 2');
  expect(whenLabel({ date: '2027-01-16' }, 'en', TODAY)).toBe('Jan 16');
  expect(whenLabel({ date: '2027-06-06' }, 'es', TODAY)).toBe('6 jun 2027');
  expect(whenLabel({ date: '2027-04' }, 'es', TODAY)).toBe('abril de 2027');
  expect(whenLabel({ date: '2027-04' }, 'pt', TODAY)).toBe('abril de 2027');
  expect(whenLabel({ date: '2027-06-06' }, 'fr', TODAY)).toMatch(/^6 juin 2027$/);
});

describe('dateRow', () => {
  it('Spanish when the row has it, English marked otherwise, the outlet without the article title', () => {
    const o = { basePath: '/', today: TODAY };
    expect(dateRow('lebanon', item(), { ...o, locale: 'es' })).toMatchObject({ text: 'Termina el mandato de la fuerza de la ONU en Líbano', calendar: '/dates/lebanon/mandate-ends.es.ics', source: { name: 'Al Jazeera' } });
    expect(dateRow('lebanon', item(), { ...o, locale: 'fr' })).toMatchObject({ lang: 'en', calendar: '/dates/lebanon/mandate-ends.ics' });
    expect(dateRow('lebanon', item({ titleEs: undefined }), { ...o, locale: 'es' }).lang).toBe('en');
  });
  it('a month has no calendar file: there is no day to save', () => expect(calendarPath('germany', { id: 'x', date: '2027-04' }, 'en', '/')).toBeUndefined());
});

describe('calendarFile', () => {
  const file = (row: UpcomingItem, locale: 'en' | 'es' = 'en') => calendarFile({ slug: 'lebanon', topic: 'Lebanon', row, locale, url: 'https://watchboard.dev/lebanon/#sec-upcoming', stamp: '2026-12-22T10:00:00Z' });
  it('is an all-day entry that ends the day after its last day', () => {
    expect(file(item())).toContain('DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\n');
    expect(file(item({ date: '2026-12-24', until: '2026-12-26' }))).toContain('DTSTART;VALUE=DATE:20261224\r\nDTEND;VALUE=DATE:20261227\r\n');
  });
  it('escapes, folds at 75 octets and speaks the reader’s language', () => {
    const text = file(item({ titleEs: `Votación, primera; ${'á'.repeat(60)}`, tentative: true }), 'es');
    expect(text.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    const whole = text.replace(/\r\n /g, '');
    expect(whole).toContain(`SUMMARY:Votación\\, primera\\; ${'á'.repeat(60)}\r\n`);
    expect(whole).toContain('STATUS:TENTATIVE');
    expect(whole).toContain('Al Jazeera — UN votes on terms: https://www.aljazeera.com/x\\nhttps://watchboard.dev/lebanon/#sec-upcoming');
  });
});

describe('editionDates', () => {
  const o = { locale: 'en' as const, today: TODAY };
  const ahead = [
    { slug: 'nigeria', row: dateRow('nigeria', item({ id: 'vote', date: '2027-01-05' }), { ...o, basePath: '/' }) },
    { slug: 'lebanon', row: dateRow('lebanon', item(), { ...o, basePath: '/' }) },
  ];
  const next = [{ day: '2026-12-31', text: { text: 'The UN force leaves Lebanon.' }, href: '/lebanon/events/x/', topic: { slug: 'lebanon', name: 'Lebanon', href: '/lebanon/' } }];
  it('the edition’s own line wins and takes the calendar file of the same topic and day', () => {
    const rows = editionDates(next, ahead, o);
    expect(rows.map((r) => [r.day, r.text, r.calendar])).toEqual([
      ['2026-12-31', 'The UN force leaves Lebanon.', '/dates/lebanon/mandate-ends.ics'],
      ['2027-01-05', 'The mandate of the UN force in Lebanon ends', '/dates/nigeria/vote.ics'],
    ]);
  });
  it('a date of several topics is told once', () => {
    const twice = [...ahead, { slug: 'lebanon-war-2026', row: { ...ahead[1].row, topic: { name: 'War', href: '/lebanon-war-2026/' } } }];
    expect(editionDates([], twice, o)).toHaveLength(2);
    expect(editionDates(next, twice, o)).toHaveLength(2);
  });
  it('and once too when each tells it in its own words, with every topic named', () => {
    const row = (slug: string, title: string) => ({ slug, row: dateRow(slug, item({ id: slug, title }), { ...o, basePath: '/', topic: { name: slug, href: `/${slug}/` } }) });
    const rows = editionDates([], [
      row('russia', 'New Year truce between Russia and Ukraine, until 23:01 Kyiv time on the second day'),
      row('peace', 'Second holiday truce between Russia and Ukraine, for New Year'),
      { ...row('ukraine', 'The New Year truce between Russia and Ukraine begins at 23:01 Kyiv time on the first day'), until: TODAY },
      row('niger', 'Deadline set by Niger for its Mahamid Arab community to leave the country'),
    ], o);
    // One that ends another day is another date.
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => [r.topic?.name, r.also?.map((a) => a.name)])).toEqual([['russia', ['peace', 'ukraine']], ['niger', undefined]]);
  });
  it('without a line of its own, the edition still has the dates', () => expect(editionDates([], ahead, o).map((r) => r.day)).toEqual(['2026-12-31', '2027-01-05']));
  it('a line whose day has passed is not ahead', () => expect(editionDates(next, [], { ...o, today: '2027-01-02' })).toEqual([]));
  it('is one list by day: what is on today comes before the edition’s own later date', () => {
    const truce = { slug: 'ukraine-war', row: dateRow('ukraine-war', item({ id: 'truce', date: '2026-12-21', until: '2026-12-23' }), { ...o, basePath: '/' }) };
    expect(editionDates(next, [...ahead, truce], o).map((r) => r.day)).toEqual(['2026-12-21', '2026-12-31', '2027-01-05']);
  });
});
