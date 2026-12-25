/**
 * edition-people.ts — who is in the day's stories (plan 8.3): the people and
 * the organisations their events name, as doors to their profiles. Countries
 * and places are left out: they are in every story and are nobody.
 *
 * Pure: edition-people-node.ts brings the editions and the ontology.
 */
import type { Edition } from './edition';

/** Names shown under an edition. */
export const PEOPLE_MAX = 6;
/** With this many people, organisations are left out: the question is who. */
const ENOUGH_PEOPLE = 3;

export interface Named { id: string; kind: string }
/** A name and the stories (0-based) that name it. */
export interface PersonOfDay extends Named { stories: number[] }

const RANK: Record<string, number> = { person: 0, organization: 1, armed_group: 1 };

/** People, and organisations when they are few; who is in more stories first, then the order of the stories. */
export function peopleOf(edition: Pick<Edition, 'stories'>, namedIn: (tracker: string, eventId: string) => readonly Named[]): PersonOfDay[] {
  const found = new Map<string, PersonOfDay>();
  edition.stories.forEach((s, i) => {
    for (const ref of [s, ...(s.alsoIn ?? [])]) {
      for (const e of namedIn(ref.tracker, ref.eventId)) {
        if (!(e.kind in RANK)) continue;
        const p = found.get(e.id) ?? { id: e.id, kind: e.kind, stories: [] };
        if (!p.stories.includes(i)) p.stories.push(i);
        found.set(e.id, p);
      }
    }
  });
  const all = [...found.values()];
  const people = all.filter((p) => p.kind === 'person');
  return (people.length >= ENOUGH_PEOPLE ? people : all).sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.stories.length - a.stories.length || a.stories[0] - b.stories[0]);
}
