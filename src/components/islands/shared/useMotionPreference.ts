import { useEffect, useRef, useSyncExternalStore } from 'react';
import { applyMotionAttribute, getMotionSnapshot, subscribeMotion, toggleMotion } from '../../../lib/motion';

// The server cannot know the visitor's setting, so it renders "moving";
// React re-renders with the client snapshot right after hydration instead
// of throwing a mismatch (#418).
const getServerSnapshot = () => false;

/**
 * `still` is true when the page must not move on its own: the OS asks for
 * reduced motion or the visitor pressed pause (see src/lib/motion.ts).
 * `stillRef` is the same value for rAF loops and imperative handles that
 * must not re-bind on every change.
 */
export function useMotionPreference() {
  const still = useSyncExternalStore(subscribeMotion, getMotionSnapshot, getServerSnapshot);
  const stillRef = useRef(still);
  stillRef.current = still;
  useEffect(() => { applyMotionAttribute(still); }, [still]);
  return { still, stillRef, toggle: toggleMotion };
}
