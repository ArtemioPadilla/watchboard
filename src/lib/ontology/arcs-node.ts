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

/**
 * `tracker/event` → happening id, from ontology/happenings/{YYYY-MM}.json
 * next to `trackersDir`. Event files carry no happening ids (derived data
 * stays in ontology/ since 2026-12-20); a missing or unreadable file means
 * fewer happening links, not a failure.
 */
export function happeningMembership(trackersDir: string): Map<string, string> {
  const dir = join(trackersDir, '..', 'ontology', 'happenings');
  const out = new Map<string, string>();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((x) => /^\d{4}-\d{2}\.json$/.test(x)).sort()) {
    try {
      const file = JSON.parse(readFileSync(join(dir, f), 'utf-8')) as { happenings?: { id?: unknown; members?: { tracker?: unknown; event?: unknown }[] }[] };
      for (const h of file.happenings ?? []) {
        if (typeof h?.id !== 'string') continue;
        for (const m of h.members ?? []) if (typeof m?.tracker === 'string' && typeof m?.event === 'string') out.set(`${m.tracker}/${m.event}`, h.id);
      }
    } catch {
      continue;
    }
  }
  return out;
}

/** Every event of a tracker's daily partitions, dated by its own `year` when that resolves to a day. */
export function loadTrackerEvents(slug: string, trackersDir: string, membership: Map<string, string> = happeningMembership(trackersDir)): ArcSourceEvent[] {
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
      const hp = membership.get(`${slug}/${e.id}`);
      out.push({
        tracker: slug,
        id: e.id,
        date: own && DAY.test(own) ? own : file.slice(0, 10),
        title: e.title.trim(),
        ...(typeof e.detail === 'string' ? { detail: e.detail } : {}),
        ...(hp ? { happening: hp } : {}),
      });
    }
  }
  return out;
}

/** Active arcs of `slugs` as of `today`, with the relations they were built from. */
export function activeArcsFromDisk(trackersDir: string, slugs: string[], today: string): { arcs: Arc[]; relations: EventRelation[]; events: ArcSourceEvent[] } {
  const membership = happeningMembership(trackersDir);
  const events = slugs.flatMap((s) => loadTrackerEvents(s, trackersDir, membership));
  const relations = proposeRelations(events).relations;
  return { arcs: activeArcs({ events, relations }, today), relations, events };
}
