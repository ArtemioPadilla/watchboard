/**
 * When each story or scene starts, from the length of its narration — one
 * function for the composition, the CLI and the tests, so the picture, the
 * reported duration and the voice cannot drift apart.
 */
// No .js: the compositions import this file too, and Remotion's bundler does not map it to the .ts.
import { MONTHS } from './dates';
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
  const x = w.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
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

/**
 * Kokoro's speed. At 1.0 both voices read news copy at ~2.2 words a second
 * (measured on the 2026-12-18 deep dive and the 2026-12-21 brief), slower than
 * broadcast news (~2.5-2.8); 1.1 brings it to ~2.4 without sounding hurried.
 * KOKORO_SPEED overrides it.
 */
export const VOICE_SPEED = 1.1;

/** Measured Kokoro pace on news copy (am_michael, speed 1.0): ~14 characters a second. */
export const SILENT_CPS = 14;

/** A segment with no audio: timed by an estimate, so a plan renders (Studio, dry runs) before the voice exists. */
export function estimateSegment(text: string, speed = VOICE_SPEED): Segment {
  const duration = Math.max(1.2, text.length / (SILENT_CPS * speed));
  return { duration: round(duration), words: spreadWords(text, 0, duration) };
}

// ── Captions ─────────────────────────────────────────────────────────────────

/**
 * Caption rules, after the captions skill of fahniazz/claude-shorts-skills
 * (MIT): a few words at a time, a cut at every pause, never a line that ends
 * on a glue word ("…Qatar its", "…the UN Security Council the" in the
 * 2026-12-18 deep dive, one chunk in five), never a name split in two.
 */
export const CAPTION_RULES = { maxWords: 3, maxChars: 24, pause: 0.3, hold: 0.25 };

/** Words that cannot end a caption: the reader is left waiting for what they lead into. */
const GLUE = new Set(
  'a an the of to in on at for from by with into onto over under about as and or but nor so than that which who whose whom it he she they we its his her their our your my is are was were be been being has have had will would can could may might must shall should do does did not no this these those very more most such per via'.split(' '),
);

const GLUE_ES = new Set(
  'el la los las un una unos unas lo al del de a en con por para sin sobre entre desde hasta hacia tras ante bajo según contra durante y e o u ni que quien cuyo cuya donde cuando como si pero su sus se le les me te nos es son era eran fue fueron ha han había hay está están ser muy más menos este esta estos estas ese esa cada no'.split(' '),
);

const bare = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const endsPhrase = (w: string) => /[.,;:?!…)"”]$/.test(w);
const isGlue = (w: string, lang: 'en' | 'es') => !endsPhrase(w) && (lang === 'es' ? GLUE_ES : GLUE).has(bare(w).toLowerCase());
const MONTH = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?$/i;
/** A capitalised word inside a sentence (not after a full stop), or a day after its month ("October 7"): part of a name. */
const isNamePart = (w: string, prev?: string) =>
  !!prev && !/[.?!]$/.test(prev) && (/^\p{Lu}/u.test(bare(w)) || (/^\d{1,2}\b/.test(bare(w)) && MONTH.test(bare(prev))));

/**
 * Captions as chunks of words. Each chunk is at most maxWords words and
 * maxChars characters, except that a name (consecutive capitalised words)
 * may run two words over rather than be split; it never continues past a
 * pause (punctuation or a silence of `pause` seconds) and never ends on a
 * glue word, which moves to the next chunk instead.
 */
export function captionChunks(words: Word[], rules = CAPTION_RULES, lang: 'en' | 'es' = 'en'): Word[][] {
  const chunks: Word[][] = [];
  let cur: Word[] = [];
  const chars = (c: Word[]) => c.reduce((n, w) => n + w.w.length, 0) + Math.max(0, c.length - 1);
  const close = () => {
    if (!cur.length) return;
    // Hand trailing glue words to the next chunk, keeping at least one word.
    const carry: Word[] = [];
    while (cur.length > 1 && isGlue(cur[cur.length - 1].w, lang)) carry.unshift(cur.pop()!);
    chunks.push(cur);
    cur = carry;
  };
  words.forEach((w, i) => {
    const prev = words[i - 1];
    if (cur.length && prev && w.s - prev.e >= rules.pause) close();
    if (cur.length) {
      const over = cur.length + 1 > rules.maxWords || chars([...cur, w]) > rules.maxChars;
      const name = !!prev && /^\p{Lu}/u.test(bare(prev.w)) && !endsPhrase(prev.w) && isNamePart(w.w, prev.w);
      const tooFar = cur.length + 1 > rules.maxWords + 2 || chars([...cur, w]) > rules.maxChars + 14;
      if (over && (!name || tooFar)) close();
    }
    cur.push(w);
    if (endsPhrase(w.w)) close();
  });
  if (cur.length) chunks.push(cur);
  return chunks;
}

/**
 * When each chunk is on screen: from just before its first word until
 * `hold` seconds after its last, but never into the next chunk's time.
 */
export function captionWindows(chunks: Word[][], hold = CAPTION_RULES.hold): { from: number; to: number }[] {
  return chunks.map((c, i) => {
    const from = c[0].s - 0.05;
    const next = chunks[i + 1]?.[0].s;
    const to = c[c.length - 1].e + hold;
    return { from, to: next === undefined ? to : Math.min(to, next - 0.05) };
  });
}

// ── The deep dive's timeline ─────────────────────────────────────────────────

const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const plain = (w: string) => bare(w).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const monthOf = (w: string) => {
  const x = plain(w);
  const es = MONTHS_ES.indexOf(x);
  return es >= 0 ? es : MONTHS.findIndex((m) => x === m.toLowerCase() || (x.length >= 3 && x.length <= 4 && m.toLowerCase().startsWith(x)));
};

/**
 * When the voice names each milestone: its date ("December 18", "18 de
 * diciembre", or its month alone when no other milestone shares it), else
 * the words of its label inside one sentence. Null for one it never names, or
 * names out of order.
 */
export function saidTimes(words: Word[], items: { date: string; label: string }[]): (number | null)[] {
  const dates = words.flatMap((w, i) => {
    const month = monthOf(w.w);
    if (month < 0) return [];
    const near = [[i + 1, i], [i - 1, i - 1], ...(plain(words[i - 1]?.w ?? '') === 'de' ? [[i - 2, i - 2]] : [])];
    const hit = near.find(([k]) => /^\d{1,2}(st|nd|rd|th)?$/.test(plain(words[k]?.w ?? '')));
    return [{ month, day: hit ? parseInt(plain(words[hit[0]].w), 10) : null, at: words[hit ? hit[1] : i].s }];
  });
  const sentences: Word[][] = [[]];
  for (const w of words) {
    sentences[sentences.length - 1].push(w);
    if (/[.!?]["”]?$/.test(w.w)) sentences.push([]);
  }
  const byLabel = (label: string): number | null => {
    const stems = [...new Set(label.split(/\s+/).map(plain).filter((x) => x.length >= 4).map((x) => x.slice(0, 5)))];
    if (!stems.length) return null;
    for (const s of sentences) {
      const hits = stems.flatMap((x) => s.filter((w) => plain(w.w).startsWith(x)).slice(0, 1));
      if (hits.length >= Math.min(2, stems.length)) return Math.min(...hits.map((w) => w.s));
    }
    return null;
  };
  let last = -Infinity;
  return items.map((it, k) => {
    const [month, day] = [Number(it.date.slice(5, 7)) - 1, Number(it.date.slice(8, 10))];
    const twins = items.filter((x) => x.date === it.date);
    const label = byLabel(it.label);
    const dated = dates.find((d) => d.month === month && d.day === day)
      ?? (items.filter((x) => x.date.slice(0, 7) === it.date.slice(0, 7)).length === 1 ? dates.find((d) => d.month === month && d.day === null) : undefined);
    // Two milestones of one day: the date belongs to the first, unless the voice names one of them.
    const mine = twins.length === 1 || (items.findIndex((x) => x.date === it.date) === k && twins.every((x) => byLabel(x.label) === null));
    const at = mine && dated ? dated.at : label;
    if (at === null || at < last) return null;
    last = at;
    return at;
  });
}

/** A time for every milestone: when it is said, the others spread evenly between their neighbours. */
export function milestoneTimes(said: (number | null)[], from: number, to: number): number[] {
  const at = [...said];
  const n = at.length;
  if (at.every((x) => x === null)) return at.map((_, k) => from + ((to - from) * k) / Math.max(1, n - 1));
  for (let k = 0; k < n; k++) {
    if (at[k] !== null) continue;
    let end = k;
    while (end < n && at[end] === null) end++;
    const lo = k ? at[k - 1]! : from;
    const hi = end < n ? at[end]! : Math.max(lo, to);
    const step = (hi - lo) / (end - k + (k ? 1 : 0));
    for (let j = k; j < end; j++) at[j] = lo + step * (j - k + (k ? 1 : 0));
  }
  return at as number[];
}

const round = (x: number) => Math.round(x * 1000) / 1000;
