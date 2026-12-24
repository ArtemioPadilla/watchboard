import { describe, expect, it } from 'vitest';
import { RESOLUTION_MAX, settleNote } from '../scripts/settle-notes';

describe('notes that say how things are', () => {
  it('loses the plan whose day passed and keeps the rest', () => {
    const row = { id: 'k', deltaNote: 'Exports rose. A further round of talks is set for Sep 28–29.', lastUpdated: '2026-09-22' };
    expect(settleNote(row, 'kpis.json', '2026-12-24')).toHaveLength(1);
    expect(row.deltaNote).toBe('Exports rose.');
    const only = { id: 'k', deltaNote: 'Talks are set for Sep 28.', lastUpdated: '2026-09-22' };
    expect(settleNote(only, 'kpis.json', '2026-12-24')).toEqual([]);
  });
  it('an answer that became a log keeps two sentences and what it settled', () => {
    const row: Record<string, unknown> = { id: 'c', resolution: `Resolved by the Supreme Court. The tariffs ended. ${'Then more happened that day. '.repeat(40)}` };
    settleNote(row, 'claims.json', '2026-12-24');
    expect(row).toMatchObject({ resolution: 'Resolved by the Supreme Court. The tariffs ended.', status: 'resolved' });
    const short = { id: 'c', resolution: 'Talks go on. Nothing is signed. Both sides blame each other.' };
    expect(short.resolution.length).toBeLessThan(RESOLUTION_MAX);
    expect(settleNote(short, 'claims.json', '2026-12-24')).toEqual([]);
  });
});
