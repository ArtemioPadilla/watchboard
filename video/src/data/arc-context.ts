/**
 * arc-context.ts — "Follows Dec 12: …" for a slide whose story is a step of
 * an arc (ontology plan ON-12; src/lib/ontology/arcs.ts).
 *
 * Only a step joined to the one before it by a typed relation (`causes`,
 * `respondsTo`, src/lib/ontology/relations.ts) gets the line: those are the
 * links measured right 41 times in 44 (ontology/relations/sample-labelled.json).
 * A `thread` link (same story, measured right 36 times in 42) or a shared
 * happening is not enough for a public "follows". Relations are recomputed
 * from the tracker's own events at render time, with the same rules as the
 * weekly ontology refresh, so today's events count.
 *
 * The line is the earlier event's title as written. When it does not fit
 * `maxChars` it is left out: a title is never cut to make it fit.
 */
import { activeArcs, followsLine, stepOf } from '../../../src/lib/ontology/arcs.js';
import { proposeRelations } from '../../../src/lib/ontology/relations.js';
import type { ArcSourceEvent } from '../../../src/lib/ontology/arcs-node.js';

export { loadTrackerEvents } from '../../../src/lib/ontology/arcs-node.js';

/**
 * The "Follows …" line for `eventId` of `slug` as of `today`, or null when
 * the event is not the later step of a relation in an active arc, or the
 * line is too long.
 */
export function arcContextFor(events: ArcSourceEvent[], slug: string, eventId: string, today: string, maxChars: number): string | null {
  const relations = proposeRelations(events).relations;
  const arcs = activeArcs({ events, relations }, today);
  const hit = stepOf(arcs, slug, eventId);
  if (!hit?.previous || !hit.step.link) return null;
  if (hit.step.link.kind !== 'causes' && hit.step.link.kind !== 'respondsTo') return null;
  return followsLine(hit.previous, maxChars);
}
