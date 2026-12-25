/**
 * country-topics.ts — what other topics tell of a country (plan 4.3). Who
 * follows India wants to know of its conflict with Pakistan, and who follows
 * Mexico of its politics, though each is a topic of its own. Pure:
 * country-topics-node.ts reads the ontology.
 */
import type { TrackerConfig } from './tracker-config';

type Config = Pick<TrackerConfig, 'slug' | 'status' | 'country' | 'domain' | 'related'>;

/** Public life: whatever such a topic of a country tells is news of that country. A space telescope in Chile is not. */
const PUBLIC_LIFE: ReadonlySet<string> = new Set(['governance', 'conflict', 'security', 'disaster', 'human-rights']);

/** The open topics about the public life of the same country. `isOpen`: page-frame.ts topicOpen. */
export function sameCountry<C extends Config>(country: Config, all: readonly C[], isOpen: (t: C) => boolean): C[] {
  if (!country.country) return [];
  return all.filter((t) => t.slug !== country.slug && t.status === 'active' && t.country === country.country && PUBLIC_LIFE.has(t.domain ?? '') && isOpen(t));
}

/** The topics tied to it by a typed link, in either direction. */
export function linkedTopics<C extends Config>(topic: Config, all: readonly C[]): C[] {
  const mine = new Set((topic.related ?? []).map((r) => r.slug));
  return all.filter((t) => t.slug !== topic.slug && t.status === 'active' && (mine.has(t.slug) || (t.related ?? []).some((r) => r.slug === topic.slug)));
}

export interface CountryNews { tracker: string; id: string; day: string }

/**
 * The newest event of others that is about the country: any event of its own
 * topics, and of the linked ones only those that name it.
 */
export function newestAbout(
  home: readonly string[],
  linked: readonly string[],
  eventsOf: (slug: string) => readonly { id: string; day: string }[],
  names: (slug: string, event: string) => boolean,
): CountryNews | undefined {
  const own = new Set(home);
  let best: CountryNews | undefined;
  for (const tracker of new Set([...home, ...linked])) {
    const e = eventsOf(tracker).find((x) => own.has(tracker) || names(tracker, x.id));
    if (e && (!best || e.day > best.day)) best = { tracker, id: e.id, day: e.day };
  }
  return best;
}
