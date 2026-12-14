import { describe, expect, it } from 'vitest';
import { spliceFile } from './build-happenings';

const partition = `[
  {
    "id": "a",
    "title": "T",
    "sources": [{ "name": "AP", "url": "https://apnews.com/x", "tier": 2 }]
  },
  { "id": "b", "title": "U", "sources": [] }
]
`;

describe('spliceFile', () => {
  it('adds the field to the right events and changes nothing else', () => {
    const out = spliceFile(partition, 'partition', 'trk', new Map([['trk/a', 'hp_20260101_abcdef'], ['trk/b', 'hp_20260101_123456']]))!;
    expect(JSON.parse(out).map((e: { happening?: string }) => e.happening)).toEqual(['hp_20260101_abcdef', 'hp_20260101_123456']);
    expect(out).toContain('"sources": [{ "name": "AP", "url": "https://apnews.com/x", "tier": 2 }],\n    "happening": "hp_20260101_abcdef"\n  },');
    expect(out).toContain('{ "id": "b", "title": "U", "sources": [], "happening": "hp_20260101_123456" }');
    // Removing the two added fields gives back the original bytes.
    expect(spliceFile(out, 'partition', 'trk', new Map())).toBe(partition);
  });
  it('returns null when nothing changes and replaces a changed id', () => {
    const once = spliceFile(partition, 'partition', 'trk', new Map([['trk/a', 'hp_20260101_abcdef']]))!;
    expect(spliceFile(once, 'partition', 'trk', new Map([['trk/a', 'hp_20260101_abcdef']]))).toBeNull();
    const moved = spliceFile(once, 'partition', 'trk', new Map([['trk/a', 'hp_20260102_fedcba']]))!;
    expect(JSON.parse(moved)[0].happening).toBe('hp_20260102_fedcba');
  });
  it('reaches events inside timeline eras', () => {
    const timeline = `[{"era":"E","events":[{"id":"x","title":"X","sources":[]}]}]\n`;
    const out = spliceFile(timeline, 'timeline', 'trk', new Map([['trk/x', 'hp_19450101_aaaaaa']]))!;
    expect(out).toBe(`[{"era":"E","events":[{"id":"x","title":"X","sources":[], "happening": "hp_19450101_aaaaaa"}]}]\n`);
  });
});
