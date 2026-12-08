import { describe, it, expect } from 'vitest';
import { appendProp, applyEdits, parseLocated, prop, removeProp, replaceValue, spliceOrStringify } from './json-splice';

const compact = `[
  {
    "id": "a",
    "sources": [
      { "name": "Google News", "tier": 2, "url": "https://news.google.com/rss/articles/X" },
      { "name": "Reuters", "tier": 2 }
    ]
  }
]
`;

describe('parseLocated', () => {
  it('records offsets that slice back to each value', () => {
    const root = parseLocated(compact);
    expect(root.kind).toBe('array');
    const ev = (root as { items: ReturnType<typeof parseLocated>[] }).items[0];
    const src = prop(prop(ev, 'sources')!.value, 'x');
    expect(src).toBeUndefined();
    const sources = prop(ev, 'sources')!.value as { kind: 'array'; items: ReturnType<typeof parseLocated>[] };
    const tier = prop(sources.items[0], 'tier')!.value;
    expect(compact.slice(tier.start, tier.end)).toBe('2');
  });

  it('handles escapes, nesting, numbers and literals', () => {
    const text = '{"a":"q\\"uote","b":[1,-2.5e3,true,null,{}],"c":{"d":[]}}';
    const root = parseLocated(text);
    expect(root.kind).toBe('object');
    const b = prop(root, 'b')!.value as { kind: 'array'; items: Array<{ start: number; end: number }> };
    expect(b.items.map((n) => text.slice(n.start, n.end))).toEqual(['1', '-2.5e3', 'true', 'null', '{}']);
  });

  it('rejects invalid JSON', () => {
    expect(() => parseLocated('{"a": 1,}')).toThrow();
    expect(() => parseLocated('[1] x')).toThrow();
  });
});

describe('edits keep the file layout', () => {
  it('replaces one value inside a one-line object without touching anything else', () => {
    const root = parseLocated(compact);
    const ev = (root as { kind: 'array'; items: ReturnType<typeof parseLocated>[] }).items[0];
    const s0 = (prop(ev, 'sources')!.value as { kind: 'array'; items: ReturnType<typeof parseLocated>[] }).items[0];
    const out = applyEdits(compact, [replaceValue(s0, 'tier', 4)!]);
    expect(out).toBe(compact.replace('"tier": 2, "url"', '"tier": 4, "url"'));
  });

  it('appends a property on its own line in a multi-line object, and inline in a one-line object', () => {
    const root = parseLocated(compact);
    const ev = (root as { kind: 'array'; items: ReturnType<typeof parseLocated>[] }).items[0];
    const s1 = (prop(ev, 'sources')!.value as { kind: 'array'; items: ReturnType<typeof parseLocated>[] }).items[1];
    const out = applyEdits(compact, [appendProp(compact, ev, 'status', 'unverified'), appendProp(compact, s1, 'pole', 'western')]);
    expect(out).toContain('    ],\n    "status": "unverified"\n  }');
    expect(out).toContain('{ "name": "Reuters", "tier": 2, "pole": "western" }');
    expect(JSON.parse(out)[0].status).toBe('unverified');
  });

  it('removes a property and its separating comma in either position', () => {
    const text = '{\n  "a": 1,\n  "status": "unverified",\n  "b": 2\n}';
    const root = parseLocated(text);
    expect(applyEdits(text, [removeProp(text, root, 'status')!])).toBe('{\n  "a": 1,\n  "b": 2\n}');
    expect(JSON.parse(applyEdits(text, [removeProp(text, root, 'a')!]))).toEqual({ status: 'unverified', b: 2 });
    const only = '{ "status": "unverified" }';
    expect(JSON.parse(applyEdits(only, [removeProp(only, parseLocated(only), 'status')!]))).toEqual({});
  });

  it('refuses overlapping edits', () => {
    expect(() => applyEdits('abcdef', [{ start: 0, end: 3, text: 'x' }, { start: 2, end: 4, text: 'y' }])).toThrow(/overlapping/);
  });

  it('spliceOrStringify falls back to a full re-serialisation when the splice does not prove out', () => {
    const text = '{"a": 1}\n';
    const bad = spliceOrStringify(text, [{ start: 6, end: 7, text: '2' }], { a: 3 });
    expect(bad.spliced).toBe(false);
    expect(bad.text).toBe('{\n  "a": 3\n}\n');
    const good = spliceOrStringify(text, [{ start: 6, end: 7, text: '3' }], { a: 3 });
    expect(good).toEqual({ text: '{"a": 3}\n', spliced: true });
  });
});
