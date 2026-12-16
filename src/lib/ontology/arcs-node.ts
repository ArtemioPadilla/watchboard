/**
 * ontology/arcs-node.ts — read trackers' daily event partitions from disk and
 * compute the active arcs (arcs.ts) with relations recomputed on the spot
 * (relations.ts), for the social queue and the video brief. Relations are
 * recomputed rather than read from ontology/relations/ because that file is
 * refreshed weekly and today's events are the ones that matter here.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { activeArcs, type Arc } from './arcs';
import { proposeRelations, type EventRelation } from './relations';
import { resolveEventDate } from '../timeline-utils';

export interface ArcSourceEvent {
  tracker: string;
  id: string;
  date: string | null;
  title: string;
  detail?: string;
  happening?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Every event of a tracker's daily partitions, dated by its own `year` when that resolves to a day. */
export function loadTrackerEvents(slug: string, trackersDir: string): ArcSourceEvent[] {
  const dir = join(trackersDir, slug, 'data', 'events');
  if (!existsSync(dir)) return [];
  const out: ArcSourceEvent[] = [];
  for (const file of readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()) {
    let events: unknown;
    try {
      events = JSON.parse(readFileSync(join(dir, file), 'utf-8'));
    } catch {
      continue; // an unreadable partition is fewer events, not a failure
    }
    if (!Array.isArray(events)) continue;
    for (const e of events as Array<Record<string, unknown>>) {
      if (typeof e?.id !== 'string' || typeof e?.title !== 'string' || !e.title.trim()) continue;
      const own = typeof e.year === 'string' ? resolveEventDate(e.year) : null;
      out.push({
        tracker: slug,
        id: e.id,
        date: own && DAY.test(own) ? own : file.slice(0, 10),
        title: e.title.trim(),
        ...(typeof e.detail === 'string' ? { detail: e.detail } : {}),
        ...(typeof e.happening === 'string' ? { happening: e.happening } : {}),
      });
    }
  }
  return out;
}

/** Active arcs of `slugs` as of `today`, with the relations they were built from. */
export function activeArcsFromDisk(trackersDir: string, slugs: string[], today: string): { arcs: Arc[]; relations: EventRelation[]; events: ArcSourceEvent[] } {
  const events = slugs.flatMap((s) => loadTrackerEvents(s, trackersDir));
  const relations = proposeRelations(events).relations;
  return { arcs: activeArcs({ events, relations }, today), relations, events };
}
