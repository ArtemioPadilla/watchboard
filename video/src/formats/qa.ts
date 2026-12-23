/**
 * The checks a video must pass before it is published. Nobody watches these
 * videos before they go out, so what a person would catch at a glance —
 * text cut off, two texts on top of each other, grey on grey, a black
 * stretch, a silent track — is measured.
 *
 * Two halves, both pure (cli.ts does the I/O): `layoutProblems` reads the
 * text boxes the browser measured on sample frames (LayoutProbe.tsx), and
 * `mediaProblems` the finished file. After qualixar/brief2mp4 and
 * dev-isaacmello/extreme-motion-design (MIT), found through
 * zhuyansen/awesome-claude-video-skills: a check that could not measure is a
 * failure, never a pass.
 */

import { readSeconds } from './beats';

/** Prefix of the console line LayoutProbe prints and the CLI reads. */
export const PROBE = 'WB_LAYOUT ';

export type Rect = { x: number; y: number; w: number; h: number };

/** One block of text as drawn on one frame. */
export type TextBox = {
  text: string;
  /** Its lines' rectangles, in frame pixels. */
  lines: Rect[];
  /** `map`: a place label, which follows the map and may sit near the edge; `ui`: everything else. */
  layer: 'map' | 'ui';
  fontSize: number;
  color: [number, number, number];
  /** Product of the opacities above it. */
  opacity: number;
  /** An ancestor with hidden overflow does not contain it. */
  clipped: boolean;
  /** Median colour of the frame's pixels behind it; added from the still. */
  behind?: [number, number, number];
};

export type Problem = { level: 'error' | 'warning'; rule: string; text: string };

export const QA = {
  width: 1080,
  height: 1920,
  /** theme.ts SAFE, with room for a line's descenders. */
  safe: { top: 262, bottom: 1376, left: 60, right: 974 },
  /** Below this opacity a text is arriving or leaving. */
  settled: 0.6,
  /** Share of a map label covered by another text before it counts. */
  overlap: 0.12,
  /** Two texts of the interface may not share even this many pixels: their lines are already measured without their slack. */
  touch: 2,
  minFont: 18,
  /** WCAG's floor for large text is 3; under 2 it cannot be read at all. */
  contrast: { error: 2, warning: 3 },
} as const;

const quote = (s: string) => `"${s.length > 48 ? `${s.slice(0, 47)}…` : s}"`;

export const areaOf = (r: Rect) => Math.max(0, r.w) * Math.max(0, r.h);
export function shared(a: Rect, b: Rect): number {
  return areaOf({ x: 0, y: 0, w: Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h: Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) });
}

const luminance = (c: readonly number[]) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(a: readonly number[], b: readonly number[]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** What is wrong with the text of one frame. */
export function layoutProblems(boxes: TextBox[], q = QA): Problem[] {
  const out: Problem[] = [];
  const on = boxes.filter((b) => b.opacity >= q.settled && b.text.trim() && b.lines.length);
  for (const b of on) {
    const x0 = Math.min(...b.lines.map((r) => r.x));
    const x1 = Math.max(...b.lines.map((r) => r.x + r.w));
    const y0 = Math.min(...b.lines.map((r) => r.y));
    const y1 = Math.max(...b.lines.map((r) => r.y + r.h));
    const offFrame = x0 < 0 || y0 < 0 || x1 > q.width || y1 > q.height;
    if (offFrame || b.clipped) out.push({ level: b.layer === 'ui' ? 'error' : 'warning', rule: 'cut-off', text: `${quote(b.text)} is cut off` });
    else if (b.layer === 'ui' && (x0 < q.safe.left || x1 > q.safe.right || y0 < q.safe.top || y1 > q.safe.bottom)) {
      out.push({ level: 'error', rule: 'safe-zone', text: `${quote(b.text)} reaches ${Math.round(x0)}–${Math.round(x1)} × ${Math.round(y0)}–${Math.round(y1)}, outside the area the apps leave free` });
    }
    if (b.fontSize < q.minFont) out.push({ level: 'warning', rule: 'small-text', text: `${quote(b.text)} is ${b.fontSize} px` });
    if (b.behind && b.opacity > 0.95) {
      const c = contrast(b.color, b.behind);
      if (c < q.contrast.warning) out.push({ level: c < q.contrast.error ? 'error' : 'warning', rule: 'contrast', text: `${quote(b.text)} has a contrast of ${c.toFixed(1)}:1` });
    }
  }
  // A lone mark (the big opening quote) has a box far larger than its ink.
  const written = on.filter((b) => /[\p{L}\p{N}]/u.test(b.text));
  for (let i = 0; i < written.length; i++) {
    for (let k = i + 1; k < written.length; k++) {
      const [a, b] = [written[i], written[k]];
      const ui = a.layer === 'ui' && b.layer === 'ui';
      const touching = ui && a.lines.some((x) => b.lines.some((y) =>
        Math.min(x.x + x.w, y.x + y.w) - Math.max(x.x, y.x) >= q.touch && Math.min(x.y + x.h, y.y + y.h) - Math.max(x.y, y.y) >= q.touch));
      const covered = a.lines.reduce((n, x) => n + b.lines.reduce((m, y) => m + shared(x, y), 0), 0);
      const smaller = Math.min(a.lines.reduce((n, r) => n + areaOf(r), 0), b.lines.reduce((n, r) => n + areaOf(r), 0));
      if (touching || (smaller > 0 && covered / smaller > q.overlap)) {
        out.push({ level: ui ? 'error' : 'warning', rule: 'overlap', text: `${quote(a.text)} and ${quote(b.text)} overlap` });
      }
    }
  }
  return out;
}

/** The first frame is the cover the apps show before anyone presses play: its headline must already be there. */
export function coverProblems(boxes: TextBox[]): Problem[] {
  const headline = boxes.some((b) => b.layer === 'ui' && b.fontSize >= 50 && b.opacity >= 0.95 && /\p{L}{3}/u.test(b.text));
  return headline ? [] : [{ level: 'error', rule: 'cover', text: 'the first frame, which posts show as the cover, has no headline' }];
}

/** Texts that leave the screen before they can be read. A warning: the voice usually says them too. */
export function readingProblems(texts: { text: string; from: number; to: number }[]): Problem[] {
  return texts.flatMap((x) => {
    const need = readSeconds(x.text);
    return x.to - x.from + 0.05 >= need ? [] : [{ level: 'warning' as const, rule: 'reading-time', text: `${quote(x.text)} shows for ${(x.to - x.from).toFixed(1)} s and takes ${need.toFixed(1)} s to read` }];
  });
}

/** Sample times of one segment's slot: the entrance done, the middle, and just before the next one. */
export const sampleTimes = (start: number, end: number): number[] => [start + Math.min(1.8, (end - start) * 0.4), (start + end) / 2 + 0.3, end - 0.65].map((t) => Math.round(t * 100) / 100);

// ── The finished file ────────────────────────────────────────────────────────

export type MediaFacts = {
  duration: number;
  /** What the plan lasts: another length means a cut render, or another plan's file. */
  expected: number;
  bytes: number;
  /** Brightest 1 % of each preview frame (0-255), `fps` a second. */
  bright: number[];
  fps: number;
  /** Integrated loudness (LUFS) and true peak (dBTP). */
  lufs: number | null;
  truePeak: number | null;
  /** Narrated segments: characters, seconds and level (dBFS RMS) of each. */
  voice: { chars: number; seconds: number; rms: number }[];
};

export const MEDIA = {
  duration: { min: 12, max: 175 }, // Bluesky takes up to 3 minutes
  drift: 0.5,
  maxBytes: 49_000_000, // a Telegram bot sends up to 50 MB
  black: { level: 40, seconds: 0.4 },
  lufs: { target: -14, tolerance: 2 },
  truePeak: -0.5,
  /** Characters a second Kokoro can read at our speed: outside, the audio was cut or stretched. */
  pace: { min: 7, max: 26 },
  voiceRms: -45,
} as const;

/** The summary ffmpeg's ebur128 filter prints last; null for what it did not say. */
export function parseLoudness(log: string): { lufs: number | null; truePeak: number | null } {
  const tail = log.slice(Math.max(0, log.lastIndexOf('Summary:')));
  const num = (re: RegExp) => {
    const m = tail.match(re);
    return m && Number.isFinite(Number(m[1])) ? Number(m[1]) : null;
  };
  return { lufs: num(/I:\s*(-?[\d.]+) LUFS/), truePeak: num(/Peak:\s*([+-]?[\d.]+) dBFS/) };
}

export function mediaProblems(f: MediaFacts, m = MEDIA): Problem[] {
  const out: Problem[] = [];
  const err = (rule: string, text: string) => out.push({ level: 'error', rule, text });
  if (!(f.duration >= m.duration.min && f.duration <= m.duration.max)) err('duration', `lasts ${f.duration.toFixed(1)} s (${m.duration.min}–${m.duration.max})`);
  if (!(Math.abs(f.duration - f.expected) <= m.drift)) err('duration', `lasts ${f.duration.toFixed(1)} s and its plan ${f.expected.toFixed(1)} s`);
  if (f.bytes > m.maxBytes) err('size', `${(f.bytes / 1e6).toFixed(1)} MB: Telegram takes 50`);
  if (!f.bright.length) err('black', 'no frame could be read');
  let from = -1;
  f.bright.concat(255).forEach((v, i) => {
    if (v < m.black.level && i < f.bright.length) from = from < 0 ? i : from;
    else {
      if (from >= 0 && (i - from) / f.fps >= m.black.seconds) err('black', `black from ${(from / f.fps).toFixed(1)} to ${(i / f.fps).toFixed(1)} s`);
      from = -1;
    }
  });
  if (f.lufs === null || f.truePeak === null) err('loudness', 'could not be measured');
  else {
    if (Math.abs(f.lufs - m.lufs.target) > m.lufs.tolerance) err('loudness', `${f.lufs.toFixed(1)} LUFS (target ${m.lufs.target})`);
    if (f.truePeak > m.truePeak) err('loudness', `true peak ${f.truePeak.toFixed(1)} dBTP`);
  }
  f.voice.forEach((v, i) => {
    const pace = v.chars / Math.max(0.01, v.seconds);
    if (v.rms < m.voiceRms) err('voice', `segment ${i + 1} is silent (${v.rms.toFixed(0)} dBFS)`);
    else if (pace < m.pace.min || pace > m.pace.max) err('voice', `segment ${i + 1} reads ${pace.toFixed(0)} characters a second: cut or stretched`);
  });
  return out;
}

/** The report's lines; the same problem on several frames is said once. */
export function qaLines(name: string, frames: { t: number; problems: Problem[] }[]): string[] {
  const seen = new Map<string, { p: Problem; at: number[] }>();
  for (const f of frames) for (const p of f.problems) {
    const key = `${p.level}|${p.rule}|${p.text.replace(/\d+(\.\d+)?/g, '#')}`;
    const hit = seen.get(key);
    if (hit) hit.at.push(f.t);
    else seen.set(key, { p, at: [f.t] });
  }
  const rows = [...seen.values()].sort((a, b) => a.p.level.localeCompare(b.p.level));
  const errors = rows.filter((r) => r.p.level === 'error').length;
  return [
    `**${name}**: ${errors ? `❌ ${errors} problem${errors === 1 ? '' : 's'}` : '✅ passed'}${rows.length > errors ? `, ${rows.length - errors} to look at` : ''}`,
    ...rows.map((r) => `- ${r.p.level === 'error' ? '❌' : '⚠️'} ${r.p.rule}: ${r.p.text}${r.at.some((t) => t >= 0) ? ` (at ${r.at.slice(0, 3).map((t) => `${t.toFixed(1)} s`).join(', ')})` : ''}`),
  ];
}
