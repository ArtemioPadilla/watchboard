import { useRef, useState, useCallback, useEffect } from 'react';
import { sortByRelevance, snapshotTime } from '../../../lib/relevance';
import { EMPTY_INTERESTS, type Interests } from '../../../lib/interests';
import { useMotionPreference } from '../shared/useMotionPreference';

interface TrackerForBroadcast {
  slug: string;
  shortName: string;
  icon?: string;
  headline?: string;
  digestSummary?: string;
  domain?: string;
  color?: string;
  mapCenter?: { lon: number; lat: number };
  lastUpdated: string;
  topKpis: Array<{ value: string; label: string }>;
  latestEventMedia?: { url: string; source: string; tier: number };
  eventImages?: Array<{ url: string; source: string; tier: number }>;
  dayCount?: number;
  isBreaking?: boolean;
  recentEventCount?: number;
  avgSourceTier?: number;
  sectionsUpdatedCount?: number;
}

export type BroadcastPhase = 'idle' | 'transitioning' | 'dwelling' | 'paused';

interface GlobeHandle {
  flyTo?: (lat: number, lng: number, altitude: number, durationMs: number) => void;
  setAutoRotate?: (enabled: boolean, speed?: number) => void;
}

interface BroadcastState<T = TrackerForBroadcast> {
  featuredTracker: T | null;
  phase: BroadcastPhase;
  progress: number;
  trackerQueue: T[];
  currentIndex: number;
  pause: () => void;
  resume: () => void;
  jumpTo: (slug: string) => void;
  goToNext: () => void;
  goToPrev: () => void;
  /** The visitor's pause: holds until userResume (the ▶ button), never on a timer (audit F1). */
  userPause: () => void;
  userResume: () => void;
  isUserPaused: boolean;
}

const DWELL_MS = 8000;
const TRANSITION_BASE_MS = 2000;
const INITIAL_DELAY_MS = 3000;

function angularDistance(a: { lon: number; lat: number }, b: { lon: number; lat: number }): number {
  const dLat = Math.abs(a.lat - b.lat);
  const dLon = Math.abs(a.lon - b.lon);
  return Math.sqrt(dLat * dLat + dLon * dLon);
}

function altitudeForDistance(dist: number): number {
  if (dist > 40) return 2.2 + Math.random() * 0.3;
  if (dist > 20) return 1.8 + Math.random() * 0.2;
  return 1.4 + Math.random() * 0.4;
}

/**
 * The broadcast queue as the server can compute it: eligible trackers in
 * relevance order, with no follows or interests (the server cannot read
 * localStorage) and the recency term pinned to the data's own newest
 * timestamp rather than the wall clock — the build runs hours before the
 * page is opened, so Date.now() would rank differently on each side and the
 * first client render would not match the HTML (React #418).
 *
 * The hook starts from this so the first lower-third and the ticker are in
 * the server-rendered HTML. They used to appear only after hydration plus
 * INITIAL_DELAY_MS, which made `.broadcast-lt-kpi-value` the home page's
 * LCP element at ~5 s (review 2026-12, F-07).
 */
export function initialBroadcastQueue<T extends TrackerForBroadcast>(
  trackers: T[],
  followedSlugs: string[] = [],
  interests: Interests = EMPTY_INTERESTS,
): T[] {
  const eligible = trackers.filter(t => t.mapCenter && t.headline);
  return sortByRelevance(eligible, followedSlugs, interests, snapshotTime(trackers));
}

export function useBroadcastMode<T extends TrackerForBroadcast>(
  trackers: T[],
  globeRef: React.RefObject<GlobeHandle | null>,
  enabled: boolean,
  onFeatureTracker?: (slug: string | null) => void,
  followedSlugs: string[] = [],
  interests: Interests = EMPTY_INTERESTS,
  /** The globe is out of view: hold, as the pause button does. */
  offScreen = false,
): BroadcastState<T> {
  // Lazy initialiser: computed once, identically on the server and in the
  // first client render (see initialBroadcastQueue).
  const [initialQueue] = useState<T[]>(() => initialBroadcastQueue(trackers));
  const queue = useRef<T[]>(initialQueue);
  // The ticker list starts empty on purpose and is filled by the effect
  // below, as before F-07: only the lower-third needs to be in the server
  // HTML for the LCP. A server-rendered, hydrated ticker put Chrome 145's
  // sequential-focus starting point after the ticker, so the first Tab on
  // the home page skipped the skip link and every control above it
  // (a11y-tour in CI; reproduced with that Chromium build, not with newer).
  const [trackerQueueState, setTrackerQueueState] = useState<T[]>([]);
  const indexRef = useRef(0);
  const phaseRef = useRef<BroadcastPhase>('idle');
  const phaseStartRef = useRef(0);
  const transitionDurationRef = useRef(TRANSITION_BASE_MS);
  const rafRef = useRef<number>(0);
  const mountedRef = useRef(true);
  const userPausedRef = useRef(false);
  // Reduced motion or the pause button: the broadcast shows one tracker and
  // holds it (no auto-cycle, no rotation, camera jumps instead of flying).
  // Next/previous and clicks still work — they are the visitor's own moves.
  const motion = useMotionPreference();
  const still = motion.still || offScreen;
  const stillRef = useRef(still);
  stillRef.current = still;
  const offScreenRef = useRef(offScreen);
  offScreenRef.current = offScreen;

  // The first tracker is featured from the first render (phase 'idle'), so
  // the lower-third is painted with the HTML. The first fly-to after
  // INITIAL_DELAY_MS lands on the same tracker for a visitor with no follows
  // or interests, and React leaves that DOM untouched.
  const [featuredTracker, setFeaturedTracker] = useState<T | null>(() => (enabled ? initialQueue[0] ?? null : null));
  const [phase, setPhase] = useState<BroadcastPhase>('idle');
  const [progress, setProgress] = useState(0);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isUserPaused, setIsUserPaused] = useState(false);

  // Build queue: active trackers with mapCenter, sorted by relevance
  useEffect(() => {
    const sorted = initialBroadcastQueue(trackers, followedSlugs, interests);
    queue.current = sorted;
    setTrackerQueueState(sorted);
  }, [trackers, followedSlugs, interests]);

  const setPhaseState = useCallback((p: BroadcastPhase) => {
    phaseRef.current = p;
    phaseStartRef.current = performance.now();
    if (mountedRef.current) setPhase(p);
  }, []);

  const flyToTracker = useCallback((tracker: T, prevTracker?: T) => {
    if (!tracker.mapCenter || !globeRef.current?.flyTo) return;

    const dist = prevTracker?.mapCenter
      ? angularDistance(prevTracker.mapCenter, tracker.mapCenter)
      : 30;

    const alt = altitudeForDistance(dist);
    // Held (reduced motion / pause button): jump, don't fly.
    const duration = stillRef.current ? 0 : dist > 40 ? TRANSITION_BASE_MS + 500 : TRANSITION_BASE_MS;
    transitionDurationRef.current = duration;

    globeRef.current.setAutoRotate?.(false);
    globeRef.current.flyTo(tracker.mapCenter.lat, tracker.mapCenter.lon, alt, duration);

    if (mountedRef.current) {
      setFeaturedTracker(tracker);
      setCurrentIndex(indexRef.current);
    }
    onFeatureTracker?.(tracker.slug);
    setPhaseState('transitioning');
  }, [globeRef, onFeatureTracker, setPhaseState, stillRef]);

  const advanceToNext = useCallback(() => {
    const q = queue.current;
    if (q.length === 0) return;

    const prevIndex = indexRef.current;
    indexRef.current = (prevIndex + 1) % q.length;
    flyToTracker(q[indexRef.current], q[prevIndex]);
  }, [flyToTracker]);

  const pause = useCallback(() => {
    setPhaseState('paused');
    globeRef.current?.setAutoRotate?.(false);
    onFeatureTracker?.(null);
  }, [globeRef, onFeatureTracker, setPhaseState]);

  const resume = useCallback(() => {
    if (queue.current.length === 0) return;
    advanceToNext();
  }, [advanceToNext]);

  const jumpTo = useCallback((slug: string) => {
    const q = queue.current;
    const idx = q.findIndex(t => t.slug === slug);
    if (idx === -1) return;
    indexRef.current = idx;
    const prev = idx > 0 ? q[idx - 1] : q[q.length - 1];
    flyToTracker(q[idx], prev);
  }, [flyToTracker]);

  const goToNext = useCallback(() => {
    const q = queue.current;
    if (q.length === 0) return;
    const prevIndex = indexRef.current;
    indexRef.current = (prevIndex + 1) % q.length;
    flyToTracker(q[indexRef.current], q[prevIndex]);
  }, [flyToTracker]);

  const goToPrev = useCallback(() => {
    const q = queue.current;
    if (q.length === 0) return;
    const prevIndex = indexRef.current;
    indexRef.current = (prevIndex - 1 + q.length) % q.length;
    flyToTracker(q[indexRef.current], q[prevIndex]);
  }, [flyToTracker]);

  const userResume = useCallback(() => {
    userPausedRef.current = false;
    if (mountedRef.current) setIsUserPaused(false);
    // Resume dwelling on the current tracker (restart dwell timer)
    // instead of advancing to the next one
    setPhaseState('dwelling');
    if (!stillRef.current) globeRef.current?.setAutoRotate?.(true, 0.08);
  }, [setPhaseState, globeRef, stillRef]);

  // Audit F1: the tour used to resume 15 s after any click, flying the
  // camera away from what the visitor had just selected. It now stops on
  // the first interaction and stays stopped until the ▶ button.
  const userPause = useCallback(() => {
    setPhaseState('paused');
    globeRef.current?.setAutoRotate?.(false);
    userPausedRef.current = true;
    if (mountedRef.current) setIsUserPaused(true);
  }, [setPhaseState, globeRef]);

  // Main RAF loop
  useEffect(() => {
    if (!enabled) {
      if (phaseRef.current !== 'paused') setPhaseState('paused');
      return;
    }

    const loop = () => {
      if (!mountedRef.current) return;

      const now = performance.now();
      const elapsed = now - phaseStartRef.current;

      switch (phaseRef.current) {
        case 'idle':
          if (userPausedRef.current) break;
          if (elapsed >= INITIAL_DELAY_MS && !offScreenRef.current && queue.current.length > 0) {
            indexRef.current = 0;
            flyToTracker(queue.current[0]);
          }
          break;

        case 'transitioning':
          if (elapsed >= transitionDurationRef.current + 200) {
            // Transition complete: dwell, or hold when the visitor paused
            // (a jump while paused flies there and stays, audit F1).
            if (userPausedRef.current) { setPhaseState('paused'); break; }
            setPhaseState('dwelling');
            if (!stillRef.current) globeRef.current?.setAutoRotate?.(true, 0.08);
          }
          break;

        case 'dwelling':
          if (userPausedRef.current) { setPhaseState('paused'); break; }
          // Held: stay on this tracker until the visitor moves on.
          if (stillRef.current) break;
          if (mountedRef.current) {
            setProgress(Math.min(elapsed / DWELL_MS, 1));
          }
          if (elapsed >= DWELL_MS) {
            setProgress(0);
            advanceToNext();
          }
          break;

        case 'paused':
          // Do nothing
          break;
      }

      rafRef.current = requestAnimationFrame(loop);
    };

    // Start. A re-run of this effect (a callback's identity changed) used to
    // reset a visitor's pause to 'idle', and the tour flew off again with
    // the resume button still on screen (audit F1).
    if (phaseRef.current === 'idle' || (phaseRef.current === 'paused' && !userPausedRef.current)) {
      setPhaseState('idle');
    }
    rafRef.current = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafRef.current);
    };
  }, [enabled, flyToTracker, advanceToNext, setPhaseState, globeRef, stillRef]);

  // Pause button / OS setting flipped mid-broadcast. Holding stops the
  // rotation and clears the progress bar; releasing restarts the dwell timer
  // from zero so the cycle does not jump straight to the next tracker.
  useEffect(() => {
    if (!enabled) return;
    if (still) {
      globeRef.current?.setAutoRotate?.(false);
      setProgress(0);
    } else if (phaseRef.current === 'dwelling') {
      phaseStartRef.current = performance.now();
      if (!userPausedRef.current) globeRef.current?.setAutoRotate?.(true, 0.08);
    }
  }, [still, enabled, globeRef]);

  // Cleanup
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  return {
    featuredTracker,
    phase,
    progress,
    trackerQueue: trackerQueueState,
    currentIndex,
    pause,
    resume,
    jumpTo,
    goToNext,
    goToPrev,
    userPause,
    userResume,
    isUserPaused,
  };
}
