import { describe, expect, it } from 'vitest';
import { dateConflicts, daysApart, pairKey, type DatedEvent } from './date-conflicts';

const ev = (tracker: string, year: string, title: string): DatedEvent => ({ tracker, id: title.toLowerCase().replace(/\W+/g, '-'), year, title });
// Titles that share no words with the pairs, so that a word in two titles is rare.
const others = Array.from({ length: 60 }, (_, i) => ev('filler', '2020', `Filler${String.fromCharCode(97 + (i % 26))}${i} subject${i} matter${i}`));

describe('daysApart', () => {
  it('is 0 when the two dates can be the same day', () => {
    expect(daysApart('Sep 2023', 'Sep 15, 2023')).toBe(0);
    expect(daysApart('Jul 25, 2023', 'Sep 15, 2023')).toBe(52);
    expect(daysApart('May 16–20, 2022', 'May 20, 2022')).toBe(0);
    expect(daysApart('551 BCE', '550 BCE')).toBe(0);
    expect(daysApart('someday', '2023')).toBe(0);
  });
});

describe('dateConflicts', () => {
  const a = ev('culiacanazo', 'Sep 15, 2023', 'Ovidio Guzmán López Extradited to United States');
  const b = ev('mx-political-history', 'Jul 25, 2023', 'Ovidio Guzmán, El Ratón, Extradited to the United States');
  it('finds one fact with two dates in two topics', () => {
    expect(dateConflicts([a, b, ...others])).toEqual([{ a, b, days: 52 }]);
  });
  it('is quiet on a pair already read, one topic, one day\'s difference and other figures', () => {
    expect(dateConflicts([a, b, ...others], new Set([pairKey(b, a)]))).toEqual([]);
    expect(dateConflicts([a, { ...b, tracker: a.tracker }, ...others])).toEqual([]);
    expect(dateConflicts([a, { ...b, year: 'Sep 16, 2023' }, ...others])).toEqual([]);
    expect(dateConflicts([ev('x', 'Aug 1, 2026', 'Ebola Outbreak Reaches 4,410 Cases'), ev('y', 'Aug 9, 2026', 'Ebola Outbreak Reaches 4,588 Cases'), ...others])).toEqual([]);
  });
});
