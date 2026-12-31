import { useState, useEffect, useCallback, useMemo } from 'react';
import type { TrackerCardData } from '../../../lib/tracker-directory-utils';
import { sortByRelevance, snapshotTime } from '../../../lib/relevance';

const SEEN_STORAGE_KEY = 'watchboard:stories:seen';
const SEEN_TTL_MS = 24 * 3600_000;
/** How long a story stays on screen; the bar of mobile-stories.css takes the same. */
export const STORY_MS = 10_000;

/** Topic → when it was seen and with which data: an update makes it new again. */
type Seen = Record<string, { seenAt: number; dataVersion: string }>;

function readSeen(): Seen {
  try {
    const all = JSON.parse(localStorage.getItem(SEEN_STORAGE_KEY) ?? '{}') as Seen;
    return Object.fromEntries(Object.entries(all).filter(([, e]) => Date.now() - e?.seenAt < SEEN_TTL_MS));
  } catch {
    return {};
  }
}

export function filterAndSort(
  trackers: TrackerCardData[],
  followedSlugs: string[] = [],
  seenSlugs: Set<string> = new Set(),
): TrackerCardData[] {
  const eligible = trackers.filter((t) => t.status === 'active' && t.headline);
  // Rank against the data's own timestamp, never the wall clock. The carousel
  // is server-rendered at build time and hydrated whenever someone opens the
  // page; with Date.now() the recency term had decayed by then, two stories
  // swapped places, and React threw #418 and re-rendered the whole island
  // (reproduced with the client clock 2 h ahead of the server).
  const sorted = sortByRelevance(eligible, followedSlugs, snapshotTime(trackers));
  // What the reader follows first, as in the list; in each part, the ones already seen last.
  const follows = new Set(followedSlugs);
  const rank = (t: TrackerCardData) => (follows.has(t.slug) ? 0 : 2) + (seenSlugs.has(t.slug) ? 1 : 0);
  return [...sorted].sort((a, b) => rank(a) - rank(b));
}

interface Options {
  trackers: TrackerCardData[];
  followedSlugs: string[];
  /** The topic the reader chose on the globe or in the list: the card is its own, and nothing passes by itself. */
  selected?: TrackerCardData;
  /** The stories pass by themselves. */
  running: boolean;
  /** Slides of a topic: itself, then its latest stories once they have arrived. */
  slidesOf: (slug: string) => number;
}

/** Which story a phone shows under the globe, and which slide of it. */
export function useStoryState({ trackers, followedSlugs, selected, running, slidesOf }: Options) {
  // Read after mount: the server has no storage, and another order on the
  // first client render threw React #418 and dropped the painted card.
  const [seenBefore, setSeenBefore] = useState<ReadonlySet<string>>(new Set());
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const kept = readSeen();
    const valid = new Set(trackers.filter((x) => kept[x.slug]?.dataVersion === x.lastUpdated).map((x) => x.slug));
    setSeenBefore(valid);
    setSeen(valid);
  }, [trackers]);
  const eligible = useMemo(() => filterAndSort(trackers, followedSlugs, new Set(seenBefore)), [trackers, followedSlugs, seenBefore]);

  const [index, setIndex] = useState(0);
  const [slide, setSlide] = useState(0);
  const current = selected ?? eligible[index % Math.max(1, eligible.length)];
  useEffect(() => { setSlide(0); }, [selected?.slug]);

  // What was on screen is seen, also on the next visit.
  const storySlug = selected ? undefined : current?.slug;
  const version = current?.lastUpdated ?? '';
  useEffect(() => {
    if (!running || !storySlug) return;
    setSeen((prev) => (prev.has(storySlug) ? prev : new Set(prev).add(storySlug)));
    try {
      localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify({ ...readSeen(), [storySlug]: { seenAt: Date.now(), dataVersion: version } }));
    } catch { /* no storage: seen on this visit only */ }
  }, [running, storySlug, version]);

  const goTo = useCallback((i: number) => { setIndex((i + eligible.length) % Math.max(1, eligible.length)); setSlide(0); }, [eligible.length]);
  const skip = useCallback((step: 1 | -1) => goTo(index + step), [goTo, index]);
  const slides = current ? slidesOf(current.slug) : 1;
  const step = useCallback((by: 1 | -1) => {
    if (slide + by >= 0 && slide + by < slides) setSlide(slide + by);
    else if (!selected) skip(by);
  }, [slide, slides, selected, skip]);

  useEffect(() => {
    if (!running || selected) return;
    const timer = setTimeout(() => step(1), STORY_MS);
    return () => clearTimeout(timer);
  }, [running, selected, step]);

  return { eligible, current, index, slide, slides, seen, goTo, skip, step };
}
