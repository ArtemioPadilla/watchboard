/**
 * json-splice.ts — edit values inside a JSON file without reformatting it.
 *
 * Tracker data files mix layouts: most are `JSON.stringify(x, null, 2)`, but
 * several hundred keep source objects on one line. Re-serialising a file to
 * change one `tier` would rewrite every compact object in it, and a mechanical
 * data fix whose diff is mostly whitespace cannot be reviewed. So the fixers
 * parse with positions and splice only the tokens they change.
 *
 * `applyEdits` is checked by the callers: the spliced text must parse to the
 * object they mutated in memory (see `spliceOrStringify`).
 *
 * Pure: no I/O.
 */

export type JsonNode =
  | { kind: 'object'; start: number; end: number; props: JsonProp[] }
  | { kind: 'array'; start: number; end: number; items: JsonNode[] }
  | { kind: 'scalar'; start: number; end: number; value: string | number | boolean | null };

export interface JsonProp {
  key: string;
  /** Offset of the key's opening quote. */
  keyStart: number;
  value: JsonNode;
}

export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

const WS = /[ \t\n\r]/;

/** Parse JSON text into a tree that remembers where every value sits. Throws on invalid JSON. */
export function parseLocated(text: string): JsonNode {
  let i = 0;
  const skip = () => {
    while (i < text.length && WS.test(text[i])) i++;
  };
  const fail = (what: string): never => {
    throw new SyntaxError(`json-splice: ${what} at offset ${i}`);
  };
  const str = (): string => {
    const m = /"(?:[^"\\\u0000-\u001f]|\\.)*"/y;
    m.lastIndex = i;
    const r = m.exec(text);
    if (!r) fail('bad string');
    i += r![0].length;
    return JSON.parse(r![0]) as string;
  };
  const value = (): JsonNode => {
    skip();
    const start = i;
    const c = text[i];
    if (c === '{') {
      i++;
      const props: JsonProp[] = [];
      skip();
      if (text[i] === '}') {
        i++;
        return { kind: 'object', start, end: i, props };
      }
      for (;;) {
        skip();
        if (text[i] !== '"') fail('expected key');
        const keyStart = i;
        const key = str();
        skip();
        if (text[i] !== ':') fail('expected colon');
        i++;
        props.push({ key, keyStart, value: value() });
        skip();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return { kind: 'object', start, end: i, props };
        }
        fail('expected , or }');
      }
    }
    if (c === '[') {
      i++;
      const items: JsonNode[] = [];
      skip();
      if (text[i] === ']') {
        i++;
        return { kind: 'array', start, end: i, items };
      }
      for (;;) {
        items.push(value());
        skip();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return { kind: 'array', start, end: i, items };
        }
        fail('expected , or ]');
      }
    }
    if (c === '"') return { kind: 'scalar', start, end: (str(), i), value: JSON.parse(text.slice(start, i)) as string };
    const lit = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
    lit.lastIndex = i;
    const r = lit.exec(text);
    if (!r) fail('unexpected token');
    i += r![0].length;
    return { kind: 'scalar', start, end: i, value: JSON.parse(r![0]) as number | boolean | null };
  };
  const root = value();
  skip();
  if (i !== text.length) fail('trailing content');
  return root;
}

export function prop(node: JsonNode, key: string): JsonProp | undefined {
  return node.kind === 'object' ? node.props.find((p) => p.key === key) : undefined;
}

/** Replace a property's value with `value`, serialised compactly (scalars only in practice). */
export function replaceValue(node: JsonNode, key: string, value: unknown): TextEdit | null {
  const p = prop(node, key);
  if (!p) return null;
  return { start: p.value.start, end: p.value.end, text: JSON.stringify(value) };
}

/**
 * Append `"key": value` as the object's last property, in the object's own
 * layout: on the same line for a one-line object, on a new line with the
 * previous property's indentation otherwise.
 */
export function appendProp(text: string, node: JsonNode, key: string, value: unknown): TextEdit {
  if (node.kind !== 'object') throw new Error('json-splice: appendProp on a non-object');
  const pair = `${JSON.stringify(key)}: ${JSON.stringify(value)}`;
  const last = node.props[node.props.length - 1];
  if (!last) return { start: node.start + 1, end: node.start + 1, text: pair };
  const lineStart = text.lastIndexOf('\n', last.keyStart) + 1;
  const sameLine = text.slice(node.start, last.keyStart).indexOf('\n') < 0;
  if (sameLine) return { start: last.value.end, end: last.value.end, text: `, ${pair}` };
  const indent = text.slice(lineStart, last.keyStart);
  return { start: last.value.end, end: last.value.end, text: `,\n${indent}${pair}` };
}

/** Remove a property together with the comma that separates it from its neighbour. */
export function removeProp(text: string, node: JsonNode, key: string): TextEdit | null {
  if (node.kind !== 'object') return null;
  const idx = node.props.findIndex((p) => p.key === key);
  if (idx < 0) return null;
  const p = node.props[idx];
  if (idx > 0) {
    // From the end of the previous value (its comma and the whitespace before this key) to the end of this value.
    return { start: node.props[idx - 1].value.end, end: p.value.end, text: '' };
  }
  if (node.props.length > 1) {
    // First of several: from this key to the start of the next key.
    return { start: p.keyStart, end: node.props[1].keyStart, text: '' };
  }
  // Only property: empty the braces, keeping nothing between them.
  return { start: node.start + 1, end: node.end - 1, text: '' };
}

/** Apply non-overlapping edits. Throws on overlap rather than producing a corrupt file. */
export function applyEdits(text: string, edits: TextEdit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = text;
  let floor = Infinity;
  for (const e of sorted) {
    if (e.end > floor) throw new Error('json-splice: overlapping edits');
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    floor = e.start;
  }
  return out;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => deepEqual(x, bb[i]));
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * Splice `edits` into `text` and prove the result is `expected` (the same
 * change made to the parsed object). If the proof fails — it should not —
 * fall back to a full re-serialisation, which is always correct, and say so.
 */
export function spliceOrStringify(text: string, edits: TextEdit[], expected: unknown): { text: string; spliced: boolean } {
  const trailingNewline = text.endsWith('\n');
  try {
    const out = applyEdits(text, edits);
    if (deepEqual(JSON.parse(out), expected)) return { text: out, spliced: true };
  } catch {
    /* fall through */
  }
  return { text: JSON.stringify(expected, null, 2) + (trailingNewline ? '\n' : ''), spliced: false };
}
