import { describe, it, expect } from 'vitest';
import { itemDay, militaryLists } from './military-list';
import type { Asset, StrikeItem } from './schemas';

const strike = (id: string, time: string, lastUpdated?: string): StrikeItem => ({ id, name: id, detail: 'd', icon: 'target', time, tier: 2, lastUpdated });
const asset: Asset = { id: 'a1', type: 'Air defence', name: 'Patriot', detail: 'd' };

describe('itemDay', () => {
  it.each([
    ['2026-05-10', '2026-05-10'], ['2026-05-10 07:00', '2026-05-10'], ['Apr 8, 2022', '2022-04-08'], ['March 16, 2022 — 4:30 AM', '2022-03-16'],
    ['Oct 2022', '2022-10-01'], ['2023–2025', '2023-01-01'], ['Mar 9–12, 2024', '2024-03-09'], ['Ongoing since Mar 2024', '2024-03-01'], ['627 CE, winter', '0627-01-01'],
  ])('%s', (time, day) => expect(itemDay(time)).toBe(day));

  it('an undated year is the last one that fits when it was written', () => {
    expect(itemDay('Jun 6, 07:00', '2026-07-01')).toBe('2026-06-06');
    expect(itemDay('Nov 20', '2026-02-03')).toBe('2025-11-20');
    expect(itemDay('Nov 20')).toBe('');
    expect(itemDay('Unknown')).toBe('');
  });
});

describe('militaryLists', () => {
  const data = { strikes: [strike('old', 'Feb 28, 08:10', '2026-03-01'), strike('new', '2026-06-06'), strike('undated', '—')], retaliation: [], assets: [asset] };

  it('newest first, undated last, and no list for what the topic does not have', () => {
    const lists = militaryLists(data, undefined, 'en');
    expect(lists.map((l) => l.kind)).toEqual(['strikes', 'assets']);
    expect(lists[0].rows.map((r) => r.id)).toEqual(['new', 'old', 'undated']);
    expect(lists[0].rows[0].when).toEqual({ text: 'Jun 6, 2026' });
    expect(lists[1].rows[0]).toMatchObject({ kind: { text: 'Air defence' } });
  });

  it("uses the topic's own headings, whatever ids it gave them", () => {
    const tabs = [{ id: 'exercises', label: 'Joint Exercises' }, { id: 'retaliation', label: 'X' }, { id: 'assets', label: 'Forces Deployed' }];
    expect(militaryLists(data, tabs, 'en').map((l) => l.label.text)).toEqual(['Joint Exercises', 'Forces Deployed']);
    // A list id elsewhere in the row names that list, not the one at its place.
    expect(militaryLists(data, [{ id: 'assets', label: 'Forces' }], 'en').map((l) => l.label.text)).toEqual(['Attacks', 'Forces']);
  });

  it("in another language, a heading of its own only when there is one in it: else the list's usual name", () => {
    const [strikes, assets] = militaryLists(data, [{ id: 'exercises', label: 'Zzyzx drills' }], 'es');
    expect(strikes.label).toEqual({ text: 'Ataques' });
    expect(assets.label.lang).toBeUndefined();
  });

  it('a date in words is said in Spanish when the rules can, and marked English in a language they do not know', () => {
    const rows = (locale: 'es' | 'fr') => militaryLists(data, undefined, locale)[0].rows;
    expect(rows('es')[0].when).toEqual({ text: '6 jun 2026' });
    expect(rows('es')[1].when).toEqual({ text: '28 feb, 08:10' });
    expect(rows('fr')[1].when).toEqual({ text: 'Feb 28, 08:10', lang: 'en' });
  });

  it('the text of a row says which language it is in', () => {
    const [list] = militaryLists({ ...data, strikes: [{ ...strike('a', '2026-06-06'), name: 'Zzyzx airbase raid of the night' }] }, undefined, 'es', { strikes: true });
    expect(list.rows[0].name).toEqual({ text: 'Zzyzx airbase raid of the night', lang: 'en' });
    const [served] = militaryLists({ ...data, strikes: [{ ...strike('a', '2026-06-06'), name: 'Ataque nocturno a la base' }] }, undefined, 'es');
    expect(served.rows[0].name).toEqual({ text: 'Ataque nocturno a la base' });
  });
});
