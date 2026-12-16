/**
 * When each story or scene starts, from the length of its narration — one
 * function for the composition, the CLI and the tests, so the picture, the
 * reported duration and the voice cannot drift apart.
 */
import type { Segment, Word } from './types.js';

export const FPS = 30;

export interface Timeline {
  /** Start of each segment's slot, plus the end of the video as the last entry. */
  starts: number[];
  /** When each segment's voice starts. */
  voice: number[];
  total: number;
}

/** Brief: a short lead-in, each later story waits for the camera hop; the outro holds a beat longer. */
export const BRIEF_TIMING = { lead: 0.15, later: 0.35, pad: 0.75, tail: 1.4, hop: 1.3 };

export function briefTimeline(segments: Pick<Segment, 'duration'>[]): Timeline {
  const starts: number[] = [];
  const voice: number[] = [];
  let t = 0;
  segments.forEach((s, i) => {
    starts.push(t);
    const lead = i === 0 ? BRIEF_TIMING.lead : BRIEF_TIMING.later;
    voice.push(t + lead);
    t += lead + s.duration + (i === segments.length - 1 ? BRIEF_TIMING.tail : BRIEF_TIMING.pad);
  });
  starts.push(t);
  return { starts, voice, total: t };
}

/** Deep dive: scenes back to back with a breath between them. */
export const DEEP_TIMING = { lead: 0.2, pad: 0.6, tail: 1.6 };

export function deepTimeline(segments: Pick<Segment, 'duration'>[]): Timeline {
  const starts: number[] = [];
  const voice: number[] = [];
  let t = 0;
  segments.forEach((s, i) => {
    starts.push(t);
    const lead = i === 0 ? DEEP_TIMING.lead : 0;
    voice.push(t + lead);
    t += lead + s.duration + (i === segments.length - 1 ? DEEP_TIMING.tail : DEEP_TIMING.pad);
  });
  starts.push(t);
  return { starts, voice, total: t };
}

export const framesOf = (seconds: number) => Math.max(1, Math.ceil(seconds * FPS));

/** Syllables of a word, roughly: what the voice spends its time on. */
export function syllables(w: string): number {
  const x = w.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^[0-9]+$/.test(x)) return Math.max(2, x.length);
  return Math.max(1, (x.match(/[aeiouy]+/g) ?? []).length);
}

/**
 * Word times spread over a stretch of speech by syllable weight, a pause
 * after commas. The voice step measures each sentence and calls this per
 * sentence, so the error stays inside one sentence.
 */
export function spreadWords(text: string, start: number, duration: number): Word[] {
  const ws = text.split(/\s+/).filter(Boolean);
  const weights = ws.map((w) => syllables(w) + (/[,;:]$/.test(w) ? 1.2 : 0));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  return ws.map((w, i) => {
    const s = start + (duration * acc) / total;
    acc += weights[i];
    return { w, s: round(s), e: round(start + (duration * acc) / total) };
  });
}

/** Measured Kokoro pace on news copy (am_michael, speed 1.0): ~14 characters a second. */
export const SILENT_CPS = 14;

/** A segment with no audio: timed by an estimate, so a plan renders (Studio, dry runs) before the voice exists. */
export function estimateSegment(text: string): Segment {
  const duration = Math.max(1.2, text.length / SILENT_CPS);
  return { duration: round(duration), words: spreadWords(text, 0, duration) };
}

const round = (x: number) => Math.round(x * 1000) / 1000;
