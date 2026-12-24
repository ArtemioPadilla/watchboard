/**
 * storylines-node.ts — the stories several topics share, joined with the
 * trackers as they are at build time (plan 5.2). Read once per build. Apart
 * from storylines.ts because data.ts needs Vite.
 *
 * An event merged or withdrawn since the story was filed leaves it; a story
 * left with fewer than three steps has no page.
 */
import { join } from 'node:path';
import { loadTrackerData } from './data';
import { eventLink } from './event-link';
import { sourcing } from './event-view';
import { happeningMembership } from './ontology/arcs-node';
import type { StoryStep } from './ontology/story-links';
import { isOpen, MIN_STEPS, threadSteps } from './ontology/threads';
import { namedThreads } from './ontology/threads-node';
import type { Storyline, StorylineDeps, StorylineEvent, StorylineLocale } from './storylines';
import { flattenTimelineEvents } from './timeline-utils';
import { topicName } from './local-text';
import { loadAllTrackers } from './tracker-registry';
import { cachedMemory, lookup } from './translation-memory';

const key = (tracker: string, id: string): string => `${tracker}/${id}`;

interface Found { all: Storyline[]; byEvent: Map<string, { story: Storyline; n: number }> }
let memo: Found | null = null;

function found(): Found {
  if (memo) return memo;
  const threads = namedThreads();
  const today = new Date().toISOString().slice(0, 10);
  const wanted = new Set(threads.flatMap((t) => t.events));
  const membership = threads.length ? happeningMembership(join(process.cwd(), 'trackers')) : new Map<string, string>();
  const events = new Map<string, StorylineEvent>();
  const slugs = new Set(threads.flatMap((t) => t.trackers));
  for (const c of loadAllTrackers()) {
    if (!slugs.has(c.slug) || c.status === 'draft') continue;
    for (const e of flattenTimelineEvents(loadTrackerData(c.slug, c.eraLabel).timeline)) {
      const k = key(c.slug, e.id);
      if (!wanted.has(k)) continue;
      events.set(k, {
        tracker: c.slug, id: e.id, date: e.resolvedDate, title: e.title, detail: e.detail, outlets: sourcing(e.sources, 'en').publishers,
        ...(e.status === 'unverified' ? { unverified: true } : {}), ...(membership.has(k) ? { happening: membership.get(k) } : {}),
      });
    }
  }
  const all: Storyline[] = [];
  const byEvent: Found['byEvent'] = new Map();
  for (const t of threads) {
    const own = t.events.flatMap((k) => events.get(k) ?? []);
    const steps = threadSteps(own);
    if (steps.length < MIN_STEPS) continue;
    const end = own.reduce((d, e) => (e.date > d ? e.date : d), '');
    const story: Storyline = { id: t.id, ...(t.aliases?.length ? { aliases: t.aliases } : {}), title: t.title, intro: t.intro, trackers: byCount(own), start: steps[0][0].date, end, open: isOpen({ end }, today), steps };
    all.push(story);
    steps.forEach((step, i) => step.forEach((e) => { const k = key(e.tracker, e.id); if (!byEvent.has(k)) byEvent.set(k, { story, n: i + 1 }); }));
  }
  memo = { all: all.sort((a, b) => b.end.localeCompare(a.end) || a.id.localeCompare(b.id)), byEvent };
  return memo;
}

/** The topics of a story, the one that tells most of it first. */
function byCount(events: readonly StorylineEvent[]): string[] {
  const n = new Map<string, number>();
  for (const e of events) n.set(e.tracker, (n.get(e.tracker) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}

/** Every story with a page, the latest first. */
export const storylines = (): Storyline[] => found().all;
/** One page per story, and one more for each address it had before (`/storylines/{id}/`, `/es/hilos/{id}/`). */
export const storylinePaths = (): { params: { id: string }; props: { story: Storyline } }[] =>
  found().all.flatMap((story) => [story.id, ...(story.aliases ?? [])].map((id) => ({ params: { id }, props: { story } })));
/** The story an event is a step of, and which step. */
export const storylineOf = (tracker: string, id: string): { story: Storyline; n: number } | undefined => found().byEvent.get(key(tracker, id));
export const storylinesOfTopic = (slug: string): Storyline[] => found().all.filter((s) => s.trackers.includes(slug));

export function storylineDeps(locale: StorylineLocale, basePath: string): StorylineDeps {
  const memory = locale === 'es' ? cachedMemory('es') : null;
  return {
    basePath,
    topic: (slug) => {
      const t = loadAllTrackers().find((x) => x.slug === slug);
      return { name: topicName(slug, t?.shortName ?? slug, locale), ...(t?.icon ? { icon: t.icon } : {}) };
    },
    link: (e) => eventLink({ tracker: e.tracker, id: e.id, day: e.date }, locale, basePath),
    translate: (english) => (memory ? lookup(memory, english) : english),
  };
}

/** The steps on each side of an event in its story, as the event page lists them (story-links.ts). */
export function storylineNeighbours(at: { story: Storyline; n: number }, tracker: string, each = 3): { before: StoryStep[]; after: StoryStep[] } {
  const step = (s: StorylineEvent[]): StoryStep => {
    // The reader's own topic tells it when it can.
    const e = s.find((x) => x.tracker === tracker) ?? s[0];
    return { tracker: e.tracker, event: e.id, date: e.date, title: e.title };
  };
  const { steps } = at.story;
  return { before: steps.slice(Math.max(0, at.n - 1 - each), at.n - 1).map(step), after: steps.slice(at.n, at.n + each).map(step) };
}
