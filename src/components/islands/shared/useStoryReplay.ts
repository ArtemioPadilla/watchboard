/**
 * useStoryReplay — the state of "How it unfolded" (lib/story-replay.ts) for
 * the 2D map and the globe: which step is shown, whether it advances on its
 * own (every REPLAY_STEP_MS; never while the motion preference is still,
 * when the reader steps with Next), and the owner's hooks for showing a step
 * and for ending.
 *
 * The owner decides what a step does (select the item, move the window with
 * replayWindow, fly to it) in `onStep`, and puts back what the replay changed
 * in `onEnd`: the window the reader had and no selection.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { REPLAY_STEP_MS, type ReplayStep } from '../../../lib/story-replay';

interface Options {
  still: boolean;
  onStep: (step: ReplayStep, index: number, steps: readonly ReplayStep[]) => void;
  onEnd: () => void;
}

export interface StoryReplay {
  active: boolean;
  steps: readonly ReplayStep[];
  index: number;
  playing: boolean;
  start: (steps: ReplayStep[]) => void;
  stop: () => void;
  next: () => void;
  prev: () => void;
  toggle: () => void;
}

export function useStoryReplay({ still, onStep, onEnd }: Options): StoryReplay {
  const [state, setState] = useState<{ steps: ReplayStep[]; index: number; playing: boolean } | null>(null);
  const onStepRef = useRef(onStep);
  onStepRef.current = onStep;
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  const start = useCallback((steps: ReplayStep[]) => {
    if (steps.length === 0) return;
    setState({ steps, index: 0, playing: !still });
  }, [still]);
  const activeRef = useRef(false);
  activeRef.current = !!state;
  const stop = useCallback(() => {
    if (activeRef.current) onEndRef.current();
    activeRef.current = false;
    setState(null);
  }, []);
  const go = useCallback((delta: number) => {
    setState((prev) => {
      if (!prev) return prev;
      const index = Math.max(0, Math.min(prev.steps.length - 1, prev.index + delta));
      return index === prev.index ? { ...prev, playing: false } : { ...prev, index };
    });
  }, []);
  const next = useCallback(() => go(1), [go]);
  const prev = useCallback(() => go(-1), [go]);
  const toggle = useCallback(() => {
    setState((prev) => {
      if (!prev) return prev;
      // Play from the start again once the last step was reached.
      if (!prev.playing && prev.index === prev.steps.length - 1) return { ...prev, index: 0, playing: true };
      return { ...prev, playing: !prev.playing };
    });
  }, []);

  // Show each step once, when it becomes the current one.
  const shown = state ? state.steps[state.index] : undefined;
  useEffect(() => {
    if (state && shown) onStepRef.current(shown, state.index, state.steps);
  }, [shown]); // state is read for the step's index; the step alone decides

  // Advance on its own while playing; stop on the last step.
  const playing = !!state?.playing && !still;
  useEffect(() => {
    if (!state || !playing) return;
    if (state.index >= state.steps.length - 1) {
      const t = setTimeout(() => setState((p) => (p ? { ...p, playing: false } : p)), REPLAY_STEP_MS);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => go(1), REPLAY_STEP_MS);
    return () => clearTimeout(t);
  }, [state, playing, go]);

  return {
    active: !!state,
    steps: state?.steps ?? [],
    index: state?.index ?? 0,
    playing,
    start, stop, next, prev, toggle,
  };
}
