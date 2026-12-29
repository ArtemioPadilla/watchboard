/**
 * network-proposals.ts — names the network says may deserve a topic of their
 * own, for the story queue (scripts/lib/story-queue.ts), where the owner
 * decides as with any other. Nothing here creates a topic or asks a model.
 *
 * The candidate is a name that several topics are telling pieces of and none
 * is about: in the two weeks to 29 Dec 2026, Romania was in 12 news items of
 * four topics, three times its share of the two months before. What is left
 * out, and why:
 *   - a name in very many topics (the UN, Mar-a-Lago) is where things happen,
 *     not a story;
 *   - one mostly told by a single topic already has its place;
 *   - one that a topic is about or is named after has its own.
 */
import { addDays } from '../../src/lib/time-window.js';
import { namesTopic } from '../../src/lib/ontology/explorer.js';
import { searchKey } from '../../src/lib/ontology/explorer-view.js';
import type { GraphEntityInput, GraphTrackerInput } from '../../src/lib/ontology/graph.js';
import type { Proposal } from './story-queue.js';

export const WINDOW_DAYS = 14;
export const BEFORE_DAYS = 56;
export const MIN_NEWS = 12;
export const MIN_TOPICS = 4;
export const MAX_TOPICS = 12;
/** Of its news, at most this share in one topic. */
export const MAX_IN_ONE = 0.6;
/** Its share of all mentions against the one it had before. */
export const MIN_RISE = 2;
export const MAX_PROPOSALS = 3;
const KINDS = new Set(['person', 'organization', 'armed_group', 'state']);

export interface Mention { entity: string; tracker: string; date: string }

/** The ISO week a day is in: a name still growing is one sighting a week, not one a day. */
function weekOf(day: string): string {
  const thursday = addDays(day, 3 - ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
  return `${thursday.slice(0, 4)}-W${String(Math.floor((Date.parse(thursday) - Date.parse(`${thursday.slice(0, 4)}-01-01`)) / 6048e5) + 1).padStart(2, '0')}`;
}

function hasTopic(e: GraphEntityInput, trackers: readonly GraphTrackerInput[]): boolean {
  const name = searchKey(e.labels.en);
  return trackers.some((t) => t.subject === e.id || namesTopic(e, t) || ` ${searchKey(`${t.slug} ${t.name}`)} `.includes(` ${name} `));
}

export function networkProposals({ mentions, entities, trackers, today }: { mentions: readonly Mention[]; entities: readonly (GraphEntityInput & { iso2?: string })[]; trackers: readonly GraphTrackerInput[]; today: string }): Proposal[] {
  const from = addDays(today, 1 - WINDOW_DAYS);
  const start = addDays(from, -BEFORE_DAYS);
  const now = new Map<string, Map<string, number>>();
  const before = new Map<string, number>();
  let [nowTotal, beforeTotal] = [0, 0];
  for (const { entity, tracker, date } of mentions) {
    if (date > today || date < start) continue;
    if (date < from) { before.set(entity, (before.get(entity) ?? 0) + 1); beforeTotal++; continue; }
    const by = now.get(entity) ?? new Map<string, number>();
    now.set(entity, by.set(tracker, (by.get(tracker) ?? 0) + 1));
    nowTotal++;
  }
  if (!beforeTotal) return [];
  const names = new Map(trackers.map((t) => [t.slug, t.shortName || t.name]));
  return entities.flatMap((e) => {
    const by = now.get(e.id);
    if (!by || !KINDS.has(e.kind) || by.size < MIN_TOPICS || by.size > MAX_TOPICS) return [];
    const news = [...by.values()].reduce((a, b) => a + b, 0);
    const told = [...by].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const rise = news / nowTotal / (((before.get(e.id) ?? 0) + 2) / (beforeTotal + 20));
    if (news < MIN_NEWS || told[0][1] / news > MAX_IN_ONE || rise < MIN_RISE || hasTopic(e, trackers)) return [];
    const slug = searchKey(e.labels.en).normalize('NFD').replace(/[^a-z0-9 ]/g, '').trim().replace(/ +/g, '-');
    const proposal: Proposal = {
      slug, name: e.labels.en,
      topic: `${e.labels.en} is in ${news} news items of ${by.size} topics in ${WINDOW_DAYS} days, ${rise.toFixed(1)} times its usual share, and no topic is about it: ${told.slice(0, 5).map(([t, n]) => `${names.get(t) ?? t} (${n})`).join(', ')}.`,
      ...(e.iso2 ? { country: e.iso2 } : {}),
      sighting: { at: `${today}T00:00:00Z`, source: 'network', ref: `${e.id}:${weekOf(today)}`, confidence: 0.5, tier12: 0 },
    };
    return [{ proposal, news }];
  }).sort((a, b) => b.news - a.news || a.proposal.slug.localeCompare(b.proposal.slug)).slice(0, MAX_PROPOSALS).map((x) => x.proposal);
}
