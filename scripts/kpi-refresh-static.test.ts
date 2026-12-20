import { describe, expect, it } from 'vitest';
import { markStatic } from './kpi-refresh-static';

describe('markStatic', () => {
  const text = `[
  {
    "id": "a",
    "label": "Deaths (2022)",
    "value": "1"
  },
  { "id": "b", "label": "Compact (2023)", "value": "2" },
  { "id": "c", "label": "Kept", "value": "3", "static": false }
]
`;

  it("appends static: true in each object's own layout and nothing else", () => {
    const out = markStatic(text, new Set(['a', 'b']))!;
    expect(out).toBe(text.replace('"value": "1"\n', '"value": "1",\n    "static": true\n').replace('"value": "2" }', '"value": "2", "static": true }'));
  });

  it("respects a person's static: false and is a no-op when nothing changes", () => {
    expect(markStatic(text, new Set(['c']))).toBeNull();
    const once = markStatic(text, new Set(['a']))!;
    expect(markStatic(once, new Set(['a']))).toBeNull();
  });
});
