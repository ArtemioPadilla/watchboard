/**
 * useWindowPlayback — the time window's playback, the same on the 2D map and
 * the globe (audit F4): one histogram bar per tick, `speed` ticks a second,
 * and a loop back to the start (time-window.ts stepWindow).
 */
import { useEffect, useRef } from 'react';
import { binDaysFor, daysBetween, stepWindow, type DateRange, type TimeWindow } from '../../../lib/time-window';

export function useWindowPlayback(
  playing: boolean,
  speed: number,
  range: DateRange,
  setWindow: (update: (prev: TimeWindow) => TimeWindow) => void,
): void {
  const rangeRef = useRef(range);
  rangeRef.current = range;
  useEffect(() => {
    if (!playing) return;
    const step = binDaysFor(daysBetween(rangeRef.current.min, rangeRef.current.max) + 1);
    // Whether it builds up or slides is settled by the window it starts with.
    let grows: boolean | undefined;
    const id = setInterval(() => setWindow(prev => stepWindow(prev, rangeRef.current, step, grows ??= prev.start <= rangeRef.current.min)), 1000 / Math.max(0.25, speed));
    return () => clearInterval(id);
  }, [playing, speed, range.min, range.max, setWindow]);
}
