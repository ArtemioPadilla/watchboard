/**
 * areas.ts — following a whole area: a field ("science") or a region ("south
 * america"). There is one list of what a reader likes, the topics they follow
 * (follows.ts): choosing an area follows its topics, so the home page, today's
 * edition, the list of topics and the map all know. Pure, but for the choices
 * of before 2026-12-25, which had a key of their own.
 */
import { followAll, loadFollows } from './follows';

/** The order of the chips. Written here because the home page asks for this file and not for the schema's library; a test compares them. */
export const FIELDS: readonly string[] = ['conflict', 'security', 'governance', 'disaster', 'human-rights', 'science', 'space', 'economy', 'culture', 'history'];
export const REGIONS: readonly string[] = ['north-america', 'central-america', 'south-america', 'europe', 'central-europe', 'middle-east', 'africa', 'central-asia', 'south-asia', 'east-asia', 'southeast-asia', 'oceania', 'global'];

export type AreaKind = 'domain' | 'region';
export interface Area { kind: AreaKind; value: string; slugs: string[] }
/** What an area needs to know of a topic. `open`: somebody still follows the story; a closed one brings no news. */
export interface AreaTopic { slug: string; domain?: string; region?: string; open: boolean }

/** Every area with an open topic, in the order of the lists above. */
export function areasOf(topics: readonly AreaTopic[]): Area[] {
  const of = (kind: AreaKind, values: readonly string[]): Area[] => values
    .map((value) => ({ kind, value, slugs: topics.filter((t) => t.open && t[kind] === value).map((t) => t.slug) }))
    .filter((a) => a.slugs.length > 0);
  return [...of('domain', FIELDS), ...of('region', REGIONS)];
}

/** An area is chosen while all its topics are followed. */
export function areaFollowed(area: Area, follows: readonly string[]): boolean {
  return area.slugs.every((s) => follows.includes(s));
}

/** The list after pressing an area. Leaving one keeps the topics another chosen area also has. */
export function toggleArea(area: Area, follows: readonly string[], areas: readonly Area[]): string[] {
  if (!areaFollowed(area, follows)) return [...new Set([...follows, ...area.slugs])];
  const kept = new Set(areas
    .filter((a) => (a.kind !== area.kind || a.value !== area.value) && a.slugs.length > 1 && areaFollowed(a, follows))
    .flatMap((a) => a.slugs));
  return follows.filter((s) => !area.slugs.includes(s) || kept.has(s));
}

export const INTERESTS_KEY = 'watchboard:interests-v1';

/** The topics of the areas saved under the old key. */
export function interestTopics(raw: string | null, areas: readonly Area[]): string[] {
  try {
    const old = JSON.parse(raw ?? '') as { domains?: string[]; regions?: string[] };
    return areas.filter((a) => (a.kind === 'domain' ? old.domains : old.regions)?.includes(a.value)).flatMap((a) => a.slugs);
  } catch {
    return [];
  }
}

/** Turns the interests saved until 2026-12-25 into followed topics, once. */
export function adoptInterests(areas: readonly Area[]): void {
  try {
    const raw = localStorage.getItem(INTERESTS_KEY);
    if (raw === null) return;
    localStorage.removeItem(INTERESTS_KEY);
    const topics = interestTopics(raw, areas);
    if (topics.length) followAll([...loadFollows(), ...topics]);
  } catch { /* no storage: nothing was saved */ }
}
