import { describe, expect, it } from 'vitest';
import { articleKey, genericDecision, isSymbolRender, parseAllowlist, pictureKey, reusedPictures } from './generic-media';

describe('isSymbolRender', () => {
  it('takes Wikimedia renders of flags, seals, emblems and logos', () => {
    expect(isSymbolRender('https://upload.wikimedia.org/wikipedia/commons/thumb/c/ca/Flag_of_Iran.svg/320px-Flag_of_Iran.svg.png')).toBe(true);
    expect(isSymbolRender('https://upload.wikimedia.org/wikipedia/commons/thumb/5/5c/Great_Seal_of_the_United_States_%28obverse%29.svg/330px-Great_Seal_of_the_United_States_%28obverse%29.svg.png')).toBe(true);
    expect(isSymbolRender('https://upload.wikimedia.org/wikipedia/en/thumb/1/17/2026_FIFA_World_Cup_emblem.svg/330px-2026_FIFA_World_Cup_emblem.svg.png')).toBe(true);
  });
  it('keeps maps, diagrams and photos', () => {
    expect(isSymbolRender('https://upload.wikimedia.org/wikipedia/commons/thumb/a/a5/Great_Green_Wall_of_Africa_Map_EN.svg/640px-Great_Green_Wall_of_Africa_Map_EN.svg.png')).toBe(false);
    expect(isSymbolRender('https://upload.wikimedia.org/wikipedia/commons/thumb/3/3b/Rainforest_fatu_hiva.jpg/640px-Rainforest_fatu_hiva.jpg')).toBe(false);
    expect(isSymbolRender('https://example.com/Flag_of_Iran.svg')).toBe(false);
    // "flagship" is not a flag.
    expect(isSymbolRender('https://upload.wikimedia.org/wikipedia/commons/thumb/x/xx/Flagship_store.svg/330px-Flagship_store.svg.png')).toBe(false);
  });
});

describe('reuse', () => {
  it('counts distinct articles, not events', () => {
    const pic = 'https://www.billboard.com/wp-content/uploads/bts-press.jpg?w=1024';
    const uses = [
      { picture: pic, article: 'a' },
      { picture: pic, article: 'a' },
      { picture: pic.replace('www.', ''), article: 'b' },
      { picture: 'https://x.com/one.jpg', article: 'a' },
    ];
    expect(reusedPictures(uses).size).toBe(0);
    expect(reusedPictures([...uses, { picture: pic, article: 'c' }]).get(pictureKey(pic))).toBe(3);
  });
  it('takes the article from the media link, else the event source, else the event', () => {
    expect(articleKey({ url: 'https://news.com/story', thumbnail: 'https://cdn.com/p.jpg' }, 'https://cdn.com/p.jpg', [], 'e')).toBe('news.com/story');
    expect(articleKey({ url: 'https://cdn.com/p.jpg' }, 'https://cdn.com/p.jpg', [{ url: 'https://src.com/a' }], 'e')).toBe('src.com/a');
    expect(articleKey({ url: 'https://cdn.com/p.jpg' }, 'https://cdn.com/p.jpg', [], 'e')).toBe('event:e');
  });
});

describe('genericDecision', () => {
  const pic = 'https://x.com/stock.jpg';
  const reused = new Map([[pictureKey(pic), 5]]);
  it('marks, keeps another reason, and clears its own mark when allowlisted', () => {
    expect(genericDecision({}, pic, reused, new Set())).toBe('mark');
    expect(genericDecision({ suspect: true, suspectReason: 'etag' }, pic, reused, new Set())).toBe('keep');
    const allow = parseAllowlist({ pictures: [pic] });
    expect(genericDecision({ suspect: true, suspectReason: 'generic' }, pic, reused, allow)).toBe('clear');
    expect(genericDecision({ suspect: true, suspectReason: 'http 404 twice' }, pic, reused, allow)).toBe('keep');
    expect(genericDecision({}, 'https://x.com/unique.jpg', reused, new Set())).toBe('keep');
  });
  it('reads allowlist entries as strings or {url}', () => {
    expect(parseAllowlist({ pictures: ['https://www.a.com/x.jpg', { url: 'https://b.com/y.jpg', reason: 'r' }] })).toEqual(new Set(['a.com/x.jpg', 'b.com/y.jpg']));
    expect(parseAllowlist(null).size).toBe(0);
  });
});
