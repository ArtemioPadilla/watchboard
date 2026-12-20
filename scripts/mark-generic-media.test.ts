import { describe, expect, it } from 'vitest';
import { markGeneric } from './mark-generic-media';
import { parseMediaDoc, renderDoc } from './lib/media-docs';
import { parseAllowlist } from './lib/generic-media';

const stock = 'https://www.billboard.com/wp-content/uploads/bts-press.jpg';
const ev = (id: string, url: string, thumbnail: string, extra: object = {}) => ({ id, title: id, sources: [{ name: 'X', tier: 2, url }], media: [{ type: 'article', url, thumbnail, ...extra }] });

describe('markGeneric', () => {
  it('marks a picture three articles share and a flag render, and nothing else', () => {
    const doc = parseMediaDoc('trackers/t/data/events/2026-12-20.json', JSON.stringify([
      ev('a', 'https://b.com/1', stock),
      ev('b', 'https://b.com/2', stock),
      ev('c', 'https://b.com/3', stock),
      ev('d', 'https://b.com/4', 'https://b.com/own.jpg'),
      ev('e', 'https://en.wikipedia.org/wiki/Iran', 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/ca/Flag_of_Iran.svg/320px-Flag_of_Iran.svg.png'),
      ev('f', 'https://b.com/6', 'https://b.com/6'), // an article page as thumbnail: hidden already, not counted
    ], null, 2));
    const r = markGeneric([doc], new Set());
    expect(r).toMatchObject({ reusedPictures: 1, reusedEvents: 3, symbolRenders: 1, marked: 4, cleared: 0 });
    const media = JSON.parse(renderDoc(doc)!.text).map((e: { media: object[] }) => e.media[0]);
    expect(media.filter((m: { suspectReason?: string }) => m.suspectReason === 'generic')).toHaveLength(4);
    expect(media[3]).not.toHaveProperty('suspect');
  });

  it('clears its own mark on an allowlisted picture', () => {
    const doc = parseMediaDoc('trackers/t/data/events/2026-12-20.json', JSON.stringify([
      ev('a', 'https://b.com/1', stock, { suspect: true, suspectReason: 'generic' }),
      ev('b', 'https://b.com/2', stock),
      ev('c', 'https://b.com/3', stock),
    ], null, 2));
    const r = markGeneric([doc], parseAllowlist({ pictures: [stock] }));
    expect(r).toMatchObject({ marked: 0, cleared: 1, reusedPictures: 0 });
    expect(JSON.parse(renderDoc(doc)!.text)[0].media[0]).not.toHaveProperty('suspect');
  });
});
