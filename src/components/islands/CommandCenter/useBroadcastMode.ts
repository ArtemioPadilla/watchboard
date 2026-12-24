import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { sortByRelevance, snapshotTime } from '../../../lib/relevance';
import { useMotionPreference } from '../shared/useMotionPreference';

interface TourTopic {
  slug: string;
  headline?: string;
  mapCenter?: { lon: number; lat: number };
  lastUpdated: string;
  isBreaking?: boolean;
}

interface GlobeHandle {
  flyTo?: (lat: number, lng: number, altitude: number, durationMs: number) => void;
  setAutoRotate?: (enabled: boolean, speed?: number) => void;
}

/** idle: not begun, the first topic is on the card. moving: on its way. showing: there. */
export type TourPhase = 'idle' | 'moving' | 'showing';

export interface Tour<T> {
  topic: T | null;
  queue: T[];
  index: number;
  phase: TourPhase;
  paused: boolean;
  /** Stop where it is. Only the reader's button starts it again (audit F1). */
  pause: () => void;
  /** Go on from the topic on the card, flying back to it. */
  resume: () => void;
  /** Wait while the pointer rests on what the tour says; not a pause. */
  hold: (on: boolean) => void;
}

export const DWELL_MS = 8000;
const FLIGHT_MS = 2000;
const INITIAL_DELAY_MS = 3000;

/**
 * The topics of the tour as the server can compute them: the most relevant
 * first, with no follows (the server cannot read localStorage) and the recency
 * term pinned to the data's own newest timestamp rather than the wall clock —
 * the build runs hours before the page is opened, so Date.now() would rank
 * differently on each side and the first client render would not match the
 * HTML (React #418). The first card is in the server's HTML (F-07).
 */
export function tourQueue<T extends TourTopic>(trackers: T[], followedSlugs: string[] = []): T[] {
  return sortByRelevance(trackers.filter((x) => x.mapCenter && x.headline), followedSlugs, snapshotTime(trackers));
}

/**
 * The tour of the globe: it flies from topic to topic until the reader does
 * anything of their own. With the motion preference still it begins paused.
 */
export function useBroadcastMode<T extends TourTopic>(
  trackers: T[],
  globeRef: React.RefObject<GlobeHandle | null>,
  enabled: boolean,
  followedSlugs: string[] = [],
): Tour<T> {
  const { still, stillRef } = useMotionPreference();
  const queue = useMemo(() => tourQueue(trackers, followedSlugs), [trackers, followedSlugs]);
  const [slug, setSlug] = useState<string | undefined>(() => queue[0]?.slug);
  const [phase, setPhase] = useState<TourPhase>('idle');
  const [paused, setPaused] = useState(false);
  const [held, hold] = useState(false);
  const index = Math.max(0, queue.findIndex((x) => x.slug === slug));
  const topic = queue[index] ?? null;
  const here = useRef({ queue, index });
  here.current = { queue, index };

  const flyTo = useCallback((i: number) => {
    const next = here.current.queue[i];
    if (!next?.mapCenter) return;
    globeRef.current?.setAutoRotate?.(false);
    globeRef.current?.flyTo?.(next.mapCenter.lat, next.mapCenter.lon, 1.7, stillRef.current ? 0 : FLIGHT_MS);
    setSlug(next.slug);
    setPhase('moving');
  }, [globeRef, stillRef]);

  // One timer for whatever comes next; none while paused.
  useEffect(() => {
    if (!enabled || paused || held || !here.current.queue.length) return;
    const [wait, go] = phase === 'idle' ? [INITIAL_DELAY_MS, () => flyTo(here.current.index)]
      : phase === 'moving' ? [FLIGHT_MS + 200, () => { setPhase('showing'); if (!stillRef.current) globeRef.current?.setAutoRotate?.(true, 0.08); }]
      : [DWELL_MS, () => flyTo((here.current.index + 1) % here.current.queue.length)];
    const timer = setTimeout(go as () => void, wait as number);
    return () => clearTimeout(timer);
  }, [enabled, paused, held, phase, slug, flyTo, globeRef, stillRef]);

  const pause = useCallback(() => {
    setPaused(true);
    globeRef.current?.setAutoRotate?.(false);
  }, [globeRef]);
  const resume = useCallback(() => {
    setPaused(false);
    flyTo(here.current.index);
  }, [flyTo]);

  // The reader (or their system) asked for nothing to move by itself.
  useEffect(() => { if (still) pause(); }, [still, pause]);

  return { topic, queue, index, phase, paused, pause, resume, hold };
}
