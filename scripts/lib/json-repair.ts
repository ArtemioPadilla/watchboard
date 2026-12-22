/**
 * json-repair.ts — the JSON slips a model makes that have ONE reading.
 *
 * On 2026-12-21 a single missing closing quote in
 * nato-us-tensions/data/meta.json held back the data of 53 trackers (#761),
 * and the heavy scan lost a job to the same class twice in three days. These
 * slips need no model and no judgement:
 *
 *   close-string    a string value that runs to the end of its line without a
 *                   closing quote (the nato case)
 *   escape-quotes   `"title": "The "Donroe" doctrine",` — pairs around whole
 *                   words only, never one stray quote inside a word or a URL
 *   raw-control     a tab or another control character inside a string
 *   extra-comma     `[1, 2,]`
 *   missing-comma   `{…} {…}` or `"a": 1 "b": 2`
 *
 * Every candidate is tried against `JSON.parse`; one is kept only if the file
 * then parses, or if the first error moves further down (several slips in one
 * file). Whatever is left is refused (`null`): a truncated sentence or an
 * ambiguous line is for the caller to set aside, never to guess.
 */

export type RepairKind = 'close-string' | 'escape-quotes' | 'raw-control' | 'extra-comma' | 'missing-comma';

export interface JsonFix {
  kind: RepairKind;
  /** 1-based line of the file the slip was on. */
  line: number;
}

export interface RepairedJson {
  text: string;
  fixes: JsonFix[];
}

/** More slips than this in one file is not a slip. */
export const MAX_FIXES = 12;

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/**
 * Offset of the first syntax error, `text.length` when the input just ends,
 * `null` when it parses. `JSON.parse` decides whether there is an error; this
 * walk only finds where, because Node's message leaves the position out for
 * "Unexpected token".
 */
export function jsonErrorOffset(text: string): number | null {
  try {
    JSON.parse(text);
    return null;
  } catch {
    return locate(text);
  }
}

function locate(text: string): number {
  let i = 0;
  // Each step returns false with `i` on the offending character.
  const ws = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i])) i++;
  };
  const str = (): boolean => {
    if (text[i] !== '"') return false;
    for (i++; i < text.length; i++) {
      const c = text[i];
      if (c === '"') return i++, true;
      if (c.charCodeAt(0) < 0x20) return false;
      if (c === '\\') {
        const e = /^(?:["\\/bfnrt]|u[0-9a-fA-F]{4})/.exec(text.slice(i + 1, i + 6));
        if (!e) return i++, false;
        i += e[0].length;
      }
    }
    return false;
  };
  /** `item (, item)*` up to `close`; the opening bracket is behind us. */
  const list = (close: string, item: () => boolean): boolean => {
    ws();
    if (text[i] === close) return i++, true;
    for (;;) {
      if (!item()) return false;
      ws();
      if (text[i] === close) return i++, true;
      if (text[i] !== ',') return false;
      i++;
      ws();
    }
  };
  const field = (): boolean => {
    if (!str()) return false;
    ws();
    if (text[i] !== ':') return false;
    i++;
    return value();
  };
  const value = (): boolean => {
    ws();
    const c = text[i];
    if (c === '"') return str();
    if (c === '{') return i++, list('}', field);
    if (c === '[') return i++, list(']', value);
    for (const word of ['true', 'false', 'null']) if (text.startsWith(word, i)) return (i += word.length), true;
    NUMBER.lastIndex = i;
    const n = NUMBER.exec(text);
    return n ? ((i += n[0].length), true) : false;
  };
  if (value()) ws();
  return Math.min(i, text.length);
}

const lineOf = (text: string, offset: number): number => text.slice(0, offset).split('\n').length;

/** `  "key": "value…` or an array item `  "value…`, on one line. */
const STRING_LINE = /^(\s*(?:"(?:[^"\\]|\\.)*"\s*:\s*)?")(.*)$/;

/** Text that can end there: a sentence, a closing mark, a figure, or a short value with no spaces (an id, a URL). */
function endsWhole(value: string): boolean {
  const v = value.trimEnd();
  // `"tier": "2` was a number with a stray quote, not a text without its end.
  if (!v || /^(?:[\d\s.,+-]*|true|false|null|[[{].*)$/.test(v)) return false;
  return /[.!?…%)\]”’'»0-9]$/.test(v) || (!/\s/.test(v) && v.length > 1);
}

function closeString(line: string): string | null {
  const m = STRING_LINE.exec(line);
  if (!m) return null;
  const [, head, rest] = m;
  // Already closed: nothing to add at the end of this line.
  if (/(?:^|[^\\])"\s*[,}\]]*\s*$/.test(rest)) return null;
  // Another quoted key on the line means the missing quote is not at its end.
  if (/"\s*:/.test(rest)) return null;
  const tail = /^(.*?)(\s*,?\s*)$/.exec(rest)!;
  return endsWhole(tail[1]) ? `${head}${tail[1]}"${tail[2]}` : null;
}

function escapeInnerQuotes(line: string): string | null {
  const m = STRING_LINE.exec(line);
  if (!m) return null;
  const [, head, rest] = m;
  const end = /^(.*)("\s*(?:[}\]]\s*)*,?\s*)$/.exec(rest);
  if (!end) return null;
  const [, value, close] = end;
  // `": ` or `", "` inside would be the file's own structure on one line.
  if (/(?:^|[^\\])"\s*:/.test(value) || /(?:^|[^\\])"\s*,\s*"/.test(value)) return null;
  // Only quotations: pairs that open at a word's start and close at its end.
  // One stray quote inside a word, an id or a URL is a typo, not a quotation.
  const bare = value.replace(/\\./gs, '  ').split('"');
  if (bare.length < 3 || bare.length % 2 === 0) return null;
  for (let i = 1; i < bare.length; i += 2) {
    if (!/(?:^|[\s([{—–-])$/.test(bare[i - 1]) || !/^\S(?:.*\S)?$/s.test(bare[i]) || !/^(?:$|[\s.,;:!?)\]}—–-])/.test(bare[i + 1])) return null;
  }
  return head + value.replace(/\\.|"/gs, (c) => (c === '"' ? '\\"' : c)) + close;
}

function candidates(text: string, offset: number): { text: string; fix: JsonFix }[] {
  const out: { text: string; fix: JsonFix }[] = [];
  const lines = text.split('\n');
  const n = lineOf(text, Math.min(offset, text.length));

  // The slip is on the line of the error or, for a string that never closed,
  // on the line before it.
  for (const i of [n - 1, n - 2]) {
    if (i < 0 || i >= lines.length) continue;
    const swaps: [RepairKind, string | null][] = [
      ['close-string', closeString(lines[i])],
      ['escape-quotes', escapeInnerQuotes(lines[i])],
    ];
    for (const [kind, replacement] of swaps) {
      if (replacement === null || replacement === lines[i]) continue;
      out.push({ text: [...lines.slice(0, i), replacement, ...lines.slice(i + 1)].join('\n'), fix: { kind, line: i + 1 } });
    }
  }

  const bad = text[offset];
  if (bad !== undefined) {
    const before = text.slice(0, offset).trimEnd();
    if ((bad === '}' || bad === ']') && before.endsWith(',')) {
      out.push({ text: before.slice(0, -1) + text.slice(before.length), fix: { kind: 'extra-comma', line: lineOf(text, before.length) } });
    }
    if ((bad === '{' || bad === '[' || bad === '"') && /["}\]0-9el]$/.test(before)) {
      out.push({ text: `${before},${text.slice(before.length)}`, fix: { kind: 'missing-comma', line: lineOf(text, before.length) } });
    }
    const code = bad.charCodeAt(0);
    if (code < 0x20 && bad !== '\n' && bad !== '\r') {
      const esc = bad === '\t' ? '\\t' : `\\u${code.toString(16).padStart(4, '0')}`;
      out.push({ text: text.slice(0, offset) + esc + text.slice(offset + 1), fix: { kind: 'raw-control', line: n } });
    }
  }
  return out;
}

/** The repaired text, `fixes: []` when it already parsed, or `null` when a slip has no single reading. */
export function repairJson(input: string): RepairedJson | null {
  let text = input;
  const fixes: JsonFix[] = [];
  for (;;) {
    const at = jsonErrorOffset(text);
    if (at === null) return { text, fixes };
    if (fixes.length >= MAX_FIXES) return null;
    let best: { text: string; fix: JsonFix; at: number } | null = null;
    for (const c of candidates(text, at)) {
      const next = jsonErrorOffset(c.text);
      if (next === null) {
        best = { ...c, at: Infinity };
        break;
      }
      // Progress is measured past the characters the repair itself added.
      const grown = c.text.length - text.length;
      if (next > at + Math.max(grown, 0) && next > (best?.at ?? -1)) best = { ...c, at: next };
    }
    if (!best) return null;
    text = best.text;
    fixes.push(best.fix);
  }
}
