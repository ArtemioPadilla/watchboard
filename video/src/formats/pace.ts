/**
 * Where a finished video stands still. An editing aid, never a gate: a
 * reading hold is meant to be quiet, and the numbers cannot tell a held
 * headline from a forgotten one.
 *
 * After the tempo review in Leonxlnx/cinetic (MIT): pictures sampled every
 * 100 ms on a small preview, each compared with the one 200 ms earlier; a
 * pixel counts as changed when any channel moves by more than 16 code
 * values, so encoder grain does not count. A sample is quiet when under
 * QUIET of the frame changed. On 2026-12-21 the brief was quiet for 83 % of
 * its samples (each story held one framing for ~9 s) and the deep dive's
 * hook for its first 6 s.
 */

export const PACE = {
  /** Preview size and sampling: 10 pictures a second, compared 200 ms apart. */
  width: 108,
  height: 192,
  fps: 10,
  lag: 2,
  /** A channel change above this many code values counts; below is grain. */
  threshold: 16,
  /** A sample is quiet when less than this share of the frame changed. */
  quiet: 0.005,
  /** The closing card is meant to hold: leave its last seconds out. */
  tail: 1.5,
  /** Quiet runs at least this long are listed. */
  minRun: 2,
} as const;

/** Share of pixels (RGB, 3 bytes each) where some channel moved by more than `threshold`. */
export function changedShare(a: Uint8Array, b: Uint8Array, threshold: number = PACE.threshold): number {
  if (a.length !== b.length || a.length % 3) throw new Error('frames of different sizes');
  let changed = 0;
  for (let i = 0; i < a.length; i += 3) {
    if (Math.abs(a[i] - b[i]) > threshold || Math.abs(a[i + 1] - b[i + 1]) > threshold || Math.abs(a[i + 2] - b[i + 2]) > threshold) changed++;
  }
  return changed / (a.length / 3);
}

export type PaceSample = {t: number; area: number};

/** Samples from consecutive preview frames: frame i against frame i - lag, timed at frame i. */
export function paceSamples(frames: Uint8Array[], fps: number = PACE.fps, lag: number = PACE.lag): PaceSample[] {
  const out: PaceSample[] = [];
  for (let i = lag; i < frames.length; i++) out.push({t: i / fps, area: changedShare(frames[i - lag], frames[i])});
  return out;
}

export type PaceReport = {
  /** Seconds measured (the body: the tail left out). */
  seconds: number;
  /** Share of the body's samples that were quiet. */
  quietShare: number;
  /** Quiet runs of at least `minRun` seconds, longest first. */
  runs: {from: number; to: number}[];
};

export function paceReport(samples: PaceSample[], duration: number, opts: {tail?: number; quiet?: number; minRun?: number; window?: number} = {}): PaceReport {
  const {tail = PACE.tail, quiet = PACE.quiet, minRun = PACE.minRun, window = PACE.lag / PACE.fps} = opts;
  const body = samples.filter((s) => s.t <= duration - tail);
  if (!body.length) return {seconds: 0, quietShare: 0, runs: []};
  const runs: {from: number; to: number}[] = [];
  let start: number | null = null;
  const close = (end: number) => {
    // A sample describes the 200 ms before it; a run starts at its first sample's window.
    if (start !== null && end - start >= minRun) runs.push({from: round1(start), to: round1(end)});
    start = null;
  };
  let prev = body[0].t;
  for (const s of body) {
    if (s.area < quiet) {
      if (start === null) start = s.t - window;
    } else close(prev);
    prev = s.t;
  }
  close(prev);
  runs.sort((a, b) => b.to - b.from - (a.to - a.from));
  return {
    seconds: round1(body[body.length - 1].t),
    quietShare: body.filter((s) => s.area < quiet).length / body.length,
    runs,
  };
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/** Markdown lines for the step summary. */
export function paceLines(name: string, r: PaceReport): string[] {
  const top = r.runs.slice(0, 3).map((x) => `${x.from}–${x.to} s`);
  return [
    `**Pace** (${name}, an editing aid): ${(r.quietShare * 100).toFixed(0)} % of ${r.seconds} s quiet` +
      (top.length ? `; longest quiet passages ${top.join(', ')}` : '; no quiet passage of 2 s or more'),
  ];
}
