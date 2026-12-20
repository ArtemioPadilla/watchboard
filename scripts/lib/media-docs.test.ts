import { describe, expect, it } from 'vitest';
import { mediaOf, parseMediaDoc, removeMediaFields, renderDoc, setMediaFields } from './media-docs';

const partition = `[
  {
    "id": "e1",
    "title": "A",
    "sources": [{ "name": "X", "tier": 2, "url": "https://x.com/a" }],
    "media": [
      { "type": "image", "url": "https://x.com/a", "thumbnail": "https://x.com/a.jpg" },
      {
        "type": "article",
        "url": "https://y.com/b",
        "thumbnail": "https://y.com/b.jpg",
        "suspect": true,
        "suspectReason": "generic"
      }
    ]
  }
]
`;

describe('media-docs', () => {
  it("adds fields in each object's own layout and changes nothing else", () => {
    const doc = parseMediaDoc('trackers/t/data/events/2026-12-20.json', partition);
    const [a, b] = mediaOf(doc);
    expect(setMediaFields(a, { width: 1200, height: 630, format: 'jpeg' })).toBe(true);
    expect(setMediaFields(b, { suspectReason: 'logo (url)' })).toBe(true);
    const out = renderDoc(doc)!;
    expect(out.spliced).toBe(true);
    expect(out.text).toContain('"thumbnail": "https://x.com/a.jpg", "width": 1200, "height": 630, "format": "jpeg" }');
    expect(out.text).toContain('"suspectReason": "logo (url)"');
    expect(JSON.parse(out.text)[0].media[0]).toMatchObject({ width: 1200, height: 630, format: 'jpeg' });
    expect(out.text.split('\n').length).toBe(partition.split('\n').length);
  });

  it('removes fields and reports no change when the value is already there', () => {
    const doc = parseMediaDoc('trackers/t/data/events/2026-12-20.json', partition);
    const [a, b] = mediaOf(doc);
    expect(setMediaFields(a, { type: 'image' })).toBe(false);
    expect(renderDoc(doc)).toBeNull();
    expect(removeMediaFields(b, ['suspect', 'suspectReason'])).toBe(true);
    const parsed = JSON.parse(renderDoc(doc)!.text);
    expect(parsed[0].media[1]).toEqual({ type: 'article', url: 'https://y.com/b', thumbnail: 'https://y.com/b.jpg' });
  });

  it('reads timeline eras', () => {
    const tl = JSON.stringify([{ era: 'x', events: [{ id: 'e', media: [{ type: 'image', url: 'https://a/i.jpg' }] }] }], null, 2);
    const doc = parseMediaDoc('trackers/t/data/timeline.json', tl);
    expect(mediaOf(doc).map((m) => m.item.url)).toEqual(['https://a/i.jpg']);
  });
});
