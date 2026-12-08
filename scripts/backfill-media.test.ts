import { describe, it, expect } from 'vitest';
import { mergeMedia, needsThumbnail, pickThumbnail } from './backfill-media';
import type { ImageVerdict } from './lib/image-probe';

const pass = async (u: string) => ({ url: u });
const okImage = async (): Promise<ImageVerdict> => ({ ok: true, width: 1200, height: 630 });
const notImage = async (): Promise<ImageVerdict> => ({ ok: false, reason: 'content_type:text/html' });

describe('pickThumbnail', () => {
  const article = 'https://www.ariananews.af/china-and-pakistan-envoys/';
  it('writes an og:image only after it was seen to be an image', async () => {
    const r = await pickThumbnail('https://cdn.x.com/photo.jpg', [article], { validate: pass, probe: okImage });
    expect(r.url).toBe('https://cdn.x.com/photo.jpg');
  });
  it('refuses the article URL itself, without fetching it', async () => {
    let probed = false;
    const r = await pickThumbnail(article, [article], { validate: pass, probe: async () => { probed = true; return { ok: true }; } });
    expect(r).toMatchObject({ url: null, reason: 'same-as-page' });
    expect(probed).toBe(false);
  });
  it('refuses a URL that does not answer with an image', async () => {
    const r = await pickThumbnail('https://cdn.x.com/render?id=1', [article], { validate: pass, probe: notImage });
    expect(r).toMatchObject({ url: null, reason: 'content_type:text/html' });
  });
  it('refuses logos and missing og:image', async () => {
    expect((await pickThumbnail('https://x.com/logos/site.png', [article], { validate: pass, probe: okImage })).url).toBeNull();
    expect((await pickThumbnail(null, [article], { validate: pass, probe: okImage })).reason).toBe('no_og_image');
  });
});

describe('needsThumbnail', () => {
  it('treats a page-as-thumbnail as missing', () => {
    const u = 'https://tribune.com.pk/story/2601205/x';
    expect(needsThumbnail({ url: u, thumbnail: u })).toBe(true);
    expect(needsThumbnail({ url: u })).toBe(true);
    expect(needsThumbnail({ url: u, thumbnail: 'https://tribune.com.pk/img/a.jpg' })).toBe(false);
    expect(needsThumbnail({ url: 'https://x.com/a.pdf' })).toBe(false);
  });
});

describe('mergeMedia', () => {
  it('keeps existing links, drops their bad thumbnails, and dedupes by url', () => {
    const page = 'https://a.com/story';
    const fresh = [{ type: 'article', url: page, thumbnail: 'https://a.com/p.jpg' }];
    const existing = [
      { type: 'article', url: page, thumbnail: page },
      { type: 'video', url: 'https://v.com/watch.mp4', thumbnail: 'https://v.com/still.jpg' },
      { type: 'article', url: 'https://b.com/x', thumbnail: 'https://b.com/x' },
    ];
    expect(mergeMedia(fresh, existing)).toEqual([
      fresh[0],
      existing[1],
      { type: 'article', url: 'https://b.com/x' },
    ]);
  });
});
