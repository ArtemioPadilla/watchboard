/**
 * captions.ts — burned-in subtitles for the daily brief, timed by the voice.
 *
 * Most short video is watched muted, so the narration only reached viewers who
 * turned the sound on (docs/proposals/video-tools.md, improvement 1). ElevenLabs'
 * `/with-timestamps` endpoint returns the start and end time of every character
 * it spoke, for the same characters it bills anyway, so the captions are the
 * exact words at the exact moment — no transcription, no Whisper.
 *
 * Pipeline (all pure, unit-tested in captions.test.ts):
 *
 *   alignment  → alignmentToWords()   words with absolute ms (lead-in added)
 *              → joinSpokenDomain()   "watchboard dot dev" → "watchboard.dev"
 *              → paginate()           pages of ≤ 2 short lines
 *              → fitToVideo()         nothing before the voice, nothing past the end
 *              → toAss()              an ASS file ffmpeg's libass burns in
 *
 * Why ASS + ffmpeg and not a Remotion component: the narration is written
 * after the render, because its character budget comes from the rendered
 * duration (budgetForSeconds / narrationDelaySeconds in
 * scripts/narrate-elevenlabs.ts). Burning captions in a pass after the mix
 * keeps that order, the single render per day, and both cuts untouched, and
 * the Spanish post gets Spanish captions by burning the Spanish alignment into
 * the Spanish file. See video/burn-captions.sh.
 */

/** ElevenLabs `alignment` object: one entry per character of the text sent. */
export interface Alignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

export interface CaptionWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface CaptionPage {
  lines: CaptionWord[][];
  startMs: number;
  endMs: number;
}

export interface PaginateOptions {
  /** Characters per line. ~20 at 68 px bold fills 900 px of a 1080 px frame. */
  maxCharsPerLine?: number;
  maxLines?: number;
  /** A silence this long (a `<break>` in the script) starts a new page. */
  maxGapMs?: number;
  /** How long a page stays up after its last word when nothing follows at once. */
  holdMs?: number;
}

export const DEFAULT_MAX_CHARS_PER_LINE = 20;
export const DEFAULT_MAX_LINES = 2;
export const DEFAULT_MAX_GAP_MS = 450;
export const DEFAULT_HOLD_MS = 400;

/** Shape check for what the API returned; anything else is not used. */
export function isAlignment(x: unknown): x is Alignment {
  if (!x || typeof x !== 'object') return false;
  const a = x as Record<string, unknown>;
  const chars = a.characters;
  const starts = a.character_start_times_seconds;
  const ends = a.character_end_times_seconds;
  if (!Array.isArray(chars) || !Array.isArray(starts) || !Array.isArray(ends)) return false;
  if (chars.length === 0 || chars.length !== starts.length || chars.length !== ends.length) return false;
  return (
    chars.every((c) => typeof c === 'string') &&
    starts.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0) &&
    ends.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)
  );
}

const isSpace = (c: string) => /\s/.test(c);
const isPunctuationOnly = (s: string) => /^[^\p{L}\p{N}]+$/u.test(s);

/**
 * Characters → words, in absolute video time.
 *
 * The script carries `<break time="0.6s" />` pause tags. Whether the API
 * echoes their characters in the alignment or not, they are never shown: any
 * `<…>` span is skipped and counts as a word boundary. A word starts at its
 * first character's start and ends at its last character's end; `offsetMs` is
 * the lead-in the mix delays the voice by (the `.delay-ms` sidecar), so the
 * caption appears when the word is heard, not 3 s early.
 *
 * Punctuation left on its own (a "." after a tag) is glued to the word before.
 */
export function alignmentToWords(a: Alignment, offsetMs = 0): CaptionWord[] {
  const words: CaptionWord[] = [];
  let text = '';
  let start = 0;
  let end = 0;
  let inTag = false;
  const flush = () => {
    if (!text) return;
    const prev = words[words.length - 1];
    if (isPunctuationOnly(text) && prev) {
      prev.text += text;
      prev.endMs = Math.max(prev.endMs, end);
    } else if (!isPunctuationOnly(text)) {
      words.push({ text, startMs: start, endMs: Math.max(start, end) });
    }
    text = '';
  };
  for (let i = 0; i < a.characters.length; i++) {
    const c = a.characters[i];
    if (inTag) {
      if (c.includes('>')) inTag = false;
      continue;
    }
    if (c === '<') {
      flush();
      inTag = true;
      continue;
    }
    if (isSpace(c)) {
      flush();
      continue;
    }
    const s = Math.round(a.character_start_times_seconds[i] * 1000) + offsetMs;
    const e = Math.round(a.character_end_times_seconds[i] * 1000) + offsetMs;
    if (!text) {
      start = s;
      end = e;
    }
    text += c;
    end = Math.max(end, e);
  }
  flush();
  return words;
}

/**
 * The closing line is spoken as "watchboard dot dev" (or "punto" in Spanish)
 * so the voice says the address; on screen it should read as one.
 */
export function joinSpokenDomain(words: CaptionWord[]): CaptionWord[] {
  const out: CaptionWord[] = [];
  for (let i = 0; i < words.length; i++) {
    const [a, b, c] = [words[i], words[i + 1], words[i + 2]];
    if (
      a && b && c &&
      /^watchboard$/i.test(a.text) &&
      /^(dot|punto)$/i.test(b.text) &&
      /^dev([^\p{L}\p{N}]*)$/iu.test(c.text)
    ) {
      const tail = c.text.slice(3);
      out.push({ text: `watchboard.dev${tail}`, startMs: a.startMs, endMs: c.endMs });
      i += 2;
      continue;
    }
    out.push({ ...a });
  }
  return out;
}

const lineLength = (line: CaptionWord[]) =>
  line.reduce((n, w, i) => n + w.text.length + (i > 0 ? 1 : 0), 0);

/**
 * Greedy line filling. A word longer than the line gets a line of its own —
 * it is never split mid-word (toAss shrinks such a line to fit instead).
 */
export function breakLines(words: CaptionWord[], maxChars = DEFAULT_MAX_CHARS_PER_LINE): CaptionWord[][] {
  const lines: CaptionWord[][] = [];
  let line: CaptionWord[] = [];
  for (const w of words) {
    if (line.length > 0 && lineLength([...line, w]) > maxChars) {
      lines.push(line);
      line = [];
    }
    line.push(w);
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

const endsSentence = (w: CaptionWord) => /[.!?…]["»”')]*$/.test(w.text);

/**
 * The lines of one page, as even as they can be: the narrowest width that
 * still needs no more lines than the full one. "These and 122 more, / with
 * full timelines" rather than a long line over a short one.
 */
function balancedLines(words: CaptionWord[], maxChars: number): CaptionWord[][] {
  let best = breakLines(words, maxChars);
  const longestWord = Math.max(...words.map((w) => w.text.length));
  for (let width = maxChars - 1; width >= longestWord; width--) {
    const lines = breakLines(words, width);
    if (lines.length > best.length) break;
    best = lines;
  }
  return best;
}

/**
 * One phrase (a sentence, or the words between two pauses) → pages.
 *
 * Greedy filling leaves orphans: "Saudi Coalition / Airstrikes Hit Four" and
 * then "Provinces." alone. Instead every split into consecutive pages that fit
 * (≤ maxLines lines of ≤ maxChars) is weighed, by fewest pages, then fewest
 * lines, then the most even page lengths (sum of squares), and the best one is
 * kept — "Saudi Coalition / Airstrikes Hit", "Four Provinces.". A phrase is a
 * few dozen words, so the O(n²) search is instant.
 */
function balancedPages(phrase: CaptionWord[], maxChars: number, maxLines: number): CaptionWord[][][] {
  const n = phrase.length;
  type Cost = [number, number, number];
  const better = (x: Cost, y: Cost) => x[0] !== y[0] ? x[0] < y[0] : x[1] !== y[1] ? x[1] < y[1] : x[2] < y[2];
  const best: Array<{ cost: Cost; prev: number } | null> = Array(n + 1).fill(null);
  best[0] = { cost: [0, 0, 0], prev: -1 };
  for (let j = 1; j <= n; j++) {
    for (let i = j - 1; i >= 0; i--) {
      const page = phrase.slice(i, j);
      const lines = breakLines(page, maxChars).length;
      // A lone word always fits, even one longer than a line (toAss shrinks it).
      if (lines > maxLines && j - i > 1) break;
      const from = best[i];
      if (!from) continue;
      const len = lineLength(page);
      const cost: Cost = [from.cost[0] + 1, from.cost[1] + lines, from.cost[2] + len * len];
      if (!best[j] || better(cost, best[j]!.cost)) best[j] = { cost, prev: i };
    }
  }
  const cuts: number[] = [];
  for (let j = n; j > 0; j = best[j]!.prev) cuts.unshift(j);
  let start = 0;
  return cuts.map((end) => {
    const page = balancedLines(phrase.slice(start, end), maxChars);
    start = end;
    return page;
  });
}

/**
 * Words → pages of at most `maxLines` lines.
 *
 * A page also ends at the end of a sentence and at a pause, so one headline
 * never shares the screen with the next one — the voice and the slides change
 * at those points too. A page stays up until the next one starts, or
 * `holdMs` after its last word when a pause follows.
 */
export function paginate(words: CaptionWord[], opts: PaginateOptions = {}): CaptionPage[] {
  const maxChars = opts.maxCharsPerLine ?? DEFAULT_MAX_CHARS_PER_LINE;
  const maxLines = opts.maxLines ?? DEFAULT_MAX_LINES;
  const maxGap = opts.maxGapMs ?? DEFAULT_MAX_GAP_MS;
  const hold = opts.holdMs ?? DEFAULT_HOLD_MS;

  const phrases: CaptionWord[][] = [];
  let cur: CaptionWord[] = [];
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (prev && (w.startMs - prev.endMs > maxGap || endsSentence(prev))) {
      phrases.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length > 0) phrases.push(cur);

  const groups = phrases.flatMap((ph) => balancedPages(ph, maxChars, maxLines));
  return groups.map((lines, i) => {
    const flat = lines.flat();
    const next = groups[i + 1]?.[0]?.[0];
    const held = flat[flat.length - 1].endMs + hold;
    // Never past the next page's start, so two pages are never on screen at once.
    const endMs = next ? Math.min(held, next.startMs) : held;
    return { lines, startMs: flat[0].startMs, endMs };
  });
}

/**
 * Keep every page inside the picture: drop a page that would start within
 * `minMs` of the end (unreadable), and cut the last one off at the last frame.
 * The mix ends at the video's end too (`amix duration=first`), so a caption
 * past it would describe a word nobody hears.
 */
export function fitToVideo(pages: CaptionPage[], videoMs: number, minMs = 300): CaptionPage[] {
  if (!Number.isFinite(videoMs) || videoMs <= 0) return pages;
  return pages
    .filter((p) => p.startMs < videoMs - minMs)
    .map((p) => ({ ...p, endMs: Math.min(p.endMs, videoMs) }));
}

export interface AssStyle {
  width: number;
  height: number;
  fontName: string;
  fontSize: number;
  /** Distance from the top edge to the first line, in px of the 1080×1920 frame. */
  marginTop: number;
  marginX: number;
  outline: number;
  shadow: number;
  /** Colour of the word being spoken, as #RRGGBB. */
  highlight: string;
}

/**
 * Placement, 1080×1920:
 *
 * - Top, not bottom. The tracker slide's own text block (headline, KPI,
 *   source row) fills the bottom half from 55–62 % down (slide-style.ts
 *   `textBlock.topPct*`), and the players' controls, caption and buttons sit
 *   over the bottom 20–25 %. The image card starts at 40 %.
 * - 300 px down clears the status bar / channel header the Reels, Telegram and
 *   Bluesky players draw over the top ~250 px, and the hook cut's kicker.
 *   Two lines at 68 px end near 480 px, well above the card at 768 px.
 * - White bold with a 6 px black outline and a shadow: readable over the
 *   globe, a photo or the dark background alike.
 * - The spoken word turns amber (#f0c060, the breakthrough badge colour).
 */
export const DEFAULT_ASS_STYLE: AssStyle = {
  width: 1080,
  height: 1920,
  fontName: 'DejaVu Sans',
  fontSize: 68,
  marginTop: 300,
  marginX: 90,
  outline: 6,
  shadow: 2,
  highlight: '#f0c060',
};

/** h:mm:ss.cc — ASS times are centiseconds. */
export function assTime(ms: number): string {
  const cs = Math.max(0, Math.round(ms / 10));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${h}:${p2(m)}:${p2(s)}.${p2(c)}`;
}

/** #RRGGBB → ASS &HBBGGRR& (no alpha). */
export function assColor(hex: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`not a #RRGGBB colour: ${hex}`);
  return `&H${m[3]}${m[2]}${m[1]}&`.toUpperCase();
}

/** Braces open override blocks and a backslash starts a tag: neither may come from a headline. */
export function escapeAssText(s: string): string {
  return s.replace(/\\/g, '/').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\s+/g, ' ');
}

/**
 * Rough rendered width of a line in DejaVu Sans Bold, in px. Measured on
 * libass output: 20 capitals ≈ 0.62 em each, lower case narrower, W/M wider.
 * Deliberately on the generous side — it only decides when to shrink.
 */
export function estimateWidthPx(text: string, fontSize: number): number {
  let em = 0;
  for (const c of text) {
    if (/[WMwm@]/.test(c)) em += 0.95;
    else if (/[ijlIft.,:;'!|()\s-]/.test(c)) em += 0.34;
    else if (/[\p{Lu}\p{N}]/u.test(c)) em += 0.68;
    else em += 0.6;
  }
  return em * fontSize;
}

function pageText(page: CaptionPage, active: CaptionWord | null, style: AssStyle): string {
  // WrapStyle 2 never wraps on its own, so a line too wide for the frame (one
  // long compound name, a run of capitals) is shrunk to fit rather than run
  // off both edges.
  const available = style.width - 2 * style.marginX;
  const widest = Math.max(...page.lines.map((l) => estimateWidthPx(l.map((w) => w.text).join(' '), style.fontSize)));
  const scale = widest > available ? Math.max(50, Math.floor((available / widest) * 100)) : 100;
  const prefix = scale < 100 ? `{\\fscx${scale}\\fscy${scale}}` : '';
  const hi = assColor(style.highlight);
  const body = page.lines
    .map((line) =>
      line
        .map((w) => {
          const t = escapeAssText(w.text);
          return w === active ? `{\\c${hi}}${t}{\\r}` : t;
        })
        .join(' '),
    )
    .join('\\N');
  return prefix + body;
}

export interface ToAssOptions {
  style?: Partial<AssStyle>;
  /** Colour the word being spoken. One event per word instead of per page. */
  highlight?: boolean;
  title?: string;
}

/**
 * The subtitle file. One Dialogue per page, or with `highlight` one per word
 * (the page text with that word coloured), back to back so the page never
 * flickers between words.
 */
export function toAss(pages: CaptionPage[], opts: ToAssOptions = {}): string {
  const style: AssStyle = { ...DEFAULT_ASS_STYLE, ...opts.style };
  const highlight = opts.highlight ?? true;
  const header = [
    '[Script Info]',
    `Title: ${escapeAssText(opts.title ?? 'Watchboard captions')}`,
    'ScriptType: v4.00+',
    `PlayResX: ${style.width}`,
    `PlayResY: ${style.height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // Alignment 8 = top centre; MarginV is then the distance from the top.
    `Style: Caption,${style.fontName},${style.fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${style.outline},${style.shadow},8,${style.marginX},${style.marginX},${style.marginTop},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const events: string[] = [];
  const dialogue = (start: number, end: number, text: string) => {
    if (end <= start) return;
    events.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Caption,,0,0,0,,${text}`);
  };
  for (const page of pages) {
    if (!highlight) {
      dialogue(page.startMs, page.endMs, pageText(page, null, style));
      continue;
    }
    const words = page.lines.flat();
    words.forEach((w, i) => {
      const start = i === 0 ? page.startMs : w.startMs;
      const end = i + 1 < words.length ? Math.min(words[i + 1].startMs, page.endMs) : page.endMs;
      dialogue(start, end, pageText(page, w, style));
    });
  }
  return [...header, ...events, ''].join('\n');
}

export interface BuildCaptionsInput {
  alignment: Alignment;
  /** Where the mix starts the voice (the `.delay-ms` sidecar). */
  delayMs: number;
  /** Length of the video the captions go on. */
  videoSeconds?: number;
  paginate?: PaginateOptions;
}

/** The whole chain, alignment to pages, as the CLI and the tests run it. */
export function buildCaptionPages(input: BuildCaptionsInput): CaptionPage[] {
  const delay = Number.isFinite(input.delayMs) && input.delayMs > 0 ? Math.round(input.delayMs) : 0;
  const words = joinSpokenDomain(alignmentToWords(input.alignment, delay));
  const pages = paginate(words, input.paginate);
  return input.videoSeconds ? fitToVideo(pages, input.videoSeconds * 1000) : pages;
}
