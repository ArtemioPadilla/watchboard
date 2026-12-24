import { describe, expect, it } from 'vitest';
import type { Edition } from './edition';
import { peopleOf, type Named } from './edition-people';

const story = (tracker: string, eventId: string, alsoIn: Array<{ tracker: string; eventId: string; day: string }> = []) => ({ tracker, eventId, alsoIn }) as unknown as Edition['stories'][number];
const NAMED: Record<string, Named[]> = {
  'a/1': [{ id: 'usa', kind: 'state' }, { id: 'un', kind: 'organization' }, { id: 'xi', kind: 'person' }],
  'b/2': [{ id: 'trump', kind: 'person' }, { id: 'un', kind: 'organization' }],
  'c/3': [{ id: 'trump', kind: 'person' }],
};
const people = (stories: Edition['stories']) => peopleOf({ stories }, (t, e) => NAMED[`${t}/${e}`] ?? []);

describe('who is in an edition', () => {
  it('people first, those of more stories before, and no country', () => {
    expect(people([story('a', '1'), story('b', '2'), story('c', '3')]).map((p) => [p.id, p.stories])).toEqual([['trump', [1, 2]], ['xi', [0]], ['un', [0, 1]]]);
  });
  it('people alone when there are enough of them', () => {
    const many = [...'abc'].map((id) => ({ id, kind: 'person' }));
    expect(peopleOf({ stories: [story('a', '1')] }, () => [...many, { id: 'un', kind: 'organization' }]).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });
  it('counts a story once however many topics tell it', () => {
    expect(people([story('b', '2', [{ tracker: 'c', eventId: '3', day: '2026-12-24' }])]).find((p) => p.id === 'trump')?.stories).toEqual([0]);
  });
  it('nobody for an edition whose events name nobody', () => {
    expect(people([story('z', '9')])).toEqual([]);
  });
});
