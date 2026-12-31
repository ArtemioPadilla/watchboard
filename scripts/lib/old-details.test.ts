import { describe, expect, it } from 'vitest';
import { isSection, numbersOf, PAGE_MIN, readAgainst, sentencesOf } from './old-details';
import { replaceDetail } from '../settle-old-details';

const page = (s: string) => `${s} ${'the report and the rest of the page that comes with it from the desk '.repeat(40)}`;
const ev = (detail: string, year = 'Apr 4, 2026') => ({ title: 'report desk', year, detail });

describe('readAgainst', () => {
  it('takes out what no page prints and nothing else (Somalia, April 2026)', () => {
    const r = readAgainst(ev('WFP warned that food aid could halt by April. The plan needs $852 million, of which 76% remains unfunded. Support for mothers was cut from 400,000 to 90,000.'),
      [page('food aid could halt by April; cut from 400,000 to 90,000 mothers')])!;
    expect(r.kept).toBe('WFP warned that food aid could halt by April. Support for mothers was cut from 400,000 to 90,000.');
    expect(r.removed.map((x) => x.why)).toEqual(['no page prints 852, 76']);
  });

  it('a page that did not open, or a stub, proves nothing', () => {
    expect(readAgainst(ev('A thing happened. It cost 76 million.'), [page('x'), ''])).toBeNull();
    expect(readAgainst(ev('A thing happened. It cost 76 million.'), ['x'.repeat(PAGE_MIN - 1)])).toBeNull();
    expect(readAgainst(ev('A thing happened.'), [])).toBeNull();
  });

  it('never removes the first sentence nor one that counts victims: somebody reads those', () => {
    const r = readAgainst(ev('Strikes hit 14 towns. By the afternoon officials raised the toll to 37 killed. The port lost 88 cranes.'), [page('strikes hit the towns, 25 killed')])!;
    expect(r.kept).toBe('Strikes hit 14 towns. By the afternoon officials raised the toll to 37 killed.');
    expect(r.ask).toBe('no page prints 14');
  });

  it('a sentence that leans on the one taken out goes with it', () => {
    const r = readAgainst(ev('The bank held its rate. The average was 171 a month. This marks a stark reversal. Its governor spoke later.'), [page('the bank held its rate')])!;
    expect(r.kept).toBe('The bank held its rate. Its governor spoke later.');
  });

  it('reads numbers as they are written: words, separators, another language', () => {
    expect(numbersOf('1,400 homes, 3.5 million, 2,0 %, 1.234.567')).toEqual(['1400', '3.5', '2', '1234567']);
    expect(readAgainst(ev('It opened. It has 21 rooms and 1400 seats.'), [page('twenty-one rooms and 1 400 seats')])!.removed).toEqual([]);
    expect(readAgainst(ev('It opened. It has 19 rooms.'), ['dix-neuf chambres dans le nouveau bâtiment de la ville '.repeat(60)])!.removed).toEqual([]);
  });

  it('the day of a war and the name of a missile are not figures; a sum of money is', () => {
    const text = "Overnight, Day 1,555 of Russia's full-scale invasion, drones hit. Russia fired S8000 and Kh-101 missiles from a Tu-142. It lost US$75 million and $90B, and 40mm guns.";
    expect(readAgainst(ev(text), [page('drones hit, 40mm guns')])!.removed.map((x) => x.why)).toEqual(['no page prints 75, 90']);
    expect(readAgainst(ev(text), [page('drones hit')])!.ask).toBeUndefined();
  });

  it('a record and a quotation have to be on a page; an apostrophe opens none', () => {
    const p = [page('Russia keeps its conditions, "until its goals are achieved", he said')];
    expect(readAgainst(ev("He spoke. Russia's conditions are known and the city's port is open. He said it lasts 'until its goals are achieved'."), p)!.removed).toEqual([]);
    expect(readAgainst(ev("He spoke. It was the deadliest day since April. WHO said it would 'set back the response by weeks'."), p)!.removed).toHaveLength(2);
  });
});

describe('a page that proves nothing', () => {
  it('a section shows other stories by now', () => {
    for (const u of ['https://www.ukrinform.net/rubric-ato', 'https://kyivindependent.com/tag/war/', 'https://mod.gov.ua/en/', 'https://www.yesh-din.org/en/']) expect(isSection(u), u).toBe(true);
    for (const u of ['https://english.wafa.ps/Pages/Details/137855', 'https://www.aljazeera.com/news/2026/4/23/israeli-strike-kills-five', 'https://abcnews.go.com/International/story?id=132415778', 'https://kyivindependent.com/russian-oil-refinery-reportedly-struck/']) expect(isSection(u), u).toBe(false);
  });
  it('a page about something else takes nothing out: somebody reads it', () => {
    const e = { title: 'Drones strike Shostka railway station', year: 'May 30, 2026', detail: 'Drones hit it. It cost 76 million.' };
    expect(readAgainst(e, [page('grain prices rise in Chicago')])).toEqual({ kept: e.detail, removed: [], ask: 'the pages tell something else' });
  });
});

describe('the file', () => {
  it('an abbreviation does not end a sentence', () => {
    expect(sentencesOf('Gen. Dan Caine and the U.S. Navy met on Sept. 3 in port. Then they left.')).toHaveLength(2);
  });
  it('changes that text and no other byte, and only when it is there once', () => {
    const t = '[{"id":"a","detail": "Uno — dos."},{"id":"b","detail":"x"}]';
    expect(replaceDetail(t, 'Uno — dos.', 'Uno.')).toBe('[{"id":"a","detail": "Uno."},{"id":"b","detail":"x"}]');
    expect(replaceDetail(t.replace('"x"', '"Uno — dos."'), 'Uno — dos.', 'Uno.')).toBeNull();
  });
});
