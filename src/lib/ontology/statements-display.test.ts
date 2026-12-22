import { describe, expect, it } from 'vitest';
import { politicalNote } from './statements-display';
import type { RoleStatus } from './statements-roles';
import type { Period } from './statements';

const period: Period = {
  subject: 'Q801',
  property: 'headOfGovernment',
  value: { type: 'item', id: 'Q796885', label: 'Gadi Eisenkot' },
  validFrom: '2026-12-10',
  confirmedAt: '2026-12-10',
  statementIds: ['st-000000000001'],
  sources: [
    { url: 'https://www.aljazeera.com/x', name: 'Al Jazeera', tier: 2, tracker: 't', eventId: 'e' },
    { url: 'https://www.gov.il/x', name: 'Prime Minister\'s Office', tier: 1, tracker: 't', eventId: 'e' },
  ],
};
const claim = { office: 'prime minister' as const, property: 'headOfGovernment' as const, country: 'Q801', claim: 'explicit' as const };
const label = (q: string, l: string) => (q === 'Q801' ? (l === 'es' ? 'Israel' : 'Israel') : q);

describe('politicalNote', () => {
  it('former: badge, the holder with date, the best-tier source, in the page locale', () => {
    const st: RoleStatus = { kind: 'former', claim, country: 'Q801', period };
    expect(politicalNote(st, 'en', label)).toEqual({
      kind: 'former',
      badge: 'No longer in office',
      text: 'Head of government of Israel since Dec 10, 2026: Gadi Eisenkot',
      source: { name: "Prime Minister's Office", url: 'https://www.gov.il/x' },
      sourceLabel: 'Source',
    });
    expect(politicalNote(st, 'es', label)).toMatchObject({ badge: 'Ya no ocupa el cargo', text: expect.stringMatching(/^Jefatura de gobierno de Israel desde el 10 dic 2026: Gadi Eisenkot$/), sourceLabel: 'Fuente' });
  });
  it('current: since when; conflict and none: nothing', () => {
    expect(politicalNote({ kind: 'current', claim, country: 'Q801', period }, 'fr', label)).toMatchObject({ kind: 'current', text: 'En fonction depuis le 10 déc. 2026' });
    expect(politicalNote({ kind: 'conflict', claim, country: 'Q801', period, reason: 'x' }, 'en', label)).toBeNull();
    expect(politicalNote({ kind: 'none' }, 'en', label)).toBeNull();
  });
});
