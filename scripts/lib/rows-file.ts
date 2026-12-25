/**
 * rows-file.ts — change a few rows of a JSON list of `{id, …}` (kpis.json,
 * econ.json, casualties.json) in the file's own layout, so a one-figure edit
 * is a one-figure diff whatever the indentation. Checked against the parsed
 * result; falls back to re-serialising. Pure.
 */
import { appendProp, applyEdits, parseLocated, removeProp, replaceValue, spliceOrStringify } from './json-splice';

export type Row = Record<string, unknown> & { id?: unknown };

/** `null` takes the row out. A row id the file does not have is ignored. */
export function editRows(text: string, edits: ReadonlyMap<string, Row | null>): string {
  const rows = JSON.parse(text) as Row[];
  const expected = rows.flatMap((r) => {
    const next = typeof r.id === 'string' ? edits.get(r.id) : undefined;
    return next === undefined ? [r] : next === null ? [] : [next];
  });
  let out = text;
  // Last row first: what is before an edit keeps its place.
  for (let i = rows.length - 1; i >= 0; i--) {
    const before = rows[i];
    const next = typeof before.id === 'string' ? edits.get(before.id) : undefined;
    if (next === undefined) continue;
    const node = () => {
      const root = parseLocated(out);
      if (root.kind !== 'array') throw new Error('not a list');
      return root.items;
    };
    if (next === null) {
      const items = node();
      const cut = i > 0 ? { start: items[i - 1].end, end: items[i].end } : { start: items[i].start, end: items[1]?.start ?? items[i].end };
      out = applyEdits(out, [{ ...cut, text: '' }]);
      continue;
    }
    for (const key of Object.keys(before)) {
      if (key in next && next[key] !== undefined) continue;
      const e = removeProp(out, node()[i], key);
      if (e) out = applyEdits(out, [e]);
    }
    for (const [key, value] of Object.entries(next)) {
      if (value === undefined || JSON.stringify(before[key]) === JSON.stringify(value)) continue;
      const e = key in before ? replaceValue(node()[i], key, value) : appendProp(out, node()[i], key, value);
      if (e) out = applyEdits(out, [e]);
    }
  }
  return spliceOrStringify(text, [{ start: 0, end: text.length, text: out }], JSON.parse(JSON.stringify(expected))).text;
}
