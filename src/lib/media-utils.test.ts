import { describe, it, expect } from 'vitest';
import { firstThumbnail, usableMedia, thumbnailProblem, sizedThumbnail, hasUsableThumbnail, SMALL_THUMB_WIDTH } from './media-utils';
import { MediaItemSchema } from './schemas';

describe('usableMedia', () => {
  it('drops suspect items and keeps order', () => {
    const items = [
      { type: 'image' as const, url: 'a', thumbnail: 'https://x.com/ta.jpg', suspect: true },
      { type: 'image' as const, url: 'b', thumbnail: 'https://x.com/tb.jpg' },
      { type: 'video' as const, url: 'c', thumbnail: 'https://x.com/tc.jpg', suspect: false },
    ];
    expect(usableMedia(items).map((m) => m.url)).toEqual(['b', 'c']);
    expect(firstThumbnail(items)?.url).toBe('b');
  });
  it('handles missing arrays', () => {
    expect(usableMedia(undefined)).toEqual([]);
    expect(firstThumbnail(null)).toBeUndefined();
  });
  it('returns nothing when every thumbnail is suspect', () => {
    expect(firstThumbnail([{ type: 'image', url: 'a', thumbnail: 't', suspect: true }])).toBeUndefined();
  });
});

describe('MediaItemSchema fingerprint fields', () => {
  it('accepts hash, fetchedAt, etag, contentLength, suspect', () => {
    const m = MediaItemSchema.parse({
      type: 'image', url: 'https://x/a', thumbnail: 'https://x/t.jpg',
      hash: 'abc', fetchedAt: '2026-09-07T00:00:00Z', etag: '"e"', contentLength: 1234, suspect: true, suspectReason: 'etag',
    });
    expect(m.suspect).toBe(true);
    expect(m.contentLength).toBe(1234);
  });
  it('rejects a negative content length', () => {
    expect(MediaItemSchema.safeParse({ type: 'image', url: 'u', contentLength: -1 }).success).toBe(false);
  });
});

// ── E4-05: a thumbnail must be an image ──

describe('thumbnailProblem', () => {
  const article = 'https://tribune.com.pk/story/2601205/796-afghan-taliban-killed';
  it('rejects a thumbnail that is the article URL', () => {
    expect(thumbnailProblem(article, [article])).toBe('same-as-page');
    // trailing slash, www and scheme differences do not hide it
    expect(thumbnailProblem('http://www.kabulnow.com/2026/04/x/', ['https://kabulnow.com/2026/04/x'])).toBe('same-as-page');
  });
  it('accepts a direct image whose media url is the same image', () => {
    const img = 'https://www.aljazeera.com/wp-content/uploads/2026/04/photo.jpg';
    expect(thumbnailProblem(img, [img])).toBeUndefined();
  });
  it('rejects document extensions and page-only hosts', () => {
    expect(thumbnailProblem('https://kmsnews.org/kms/2026/05/05/peace.html')).toBe('page-extension');
    expect(thumbnailProblem('https://www.thehindu.com/news/article68900000.ece')).toBe('page-extension');
    expect(thumbnailProblem('https://www.pravda.com.ua/eng/news/2026/10/30/8060391/index.amp')).toBe('page-extension');
    expect(thumbnailProblem('https://www.arabnews.com/node/2598748/amp')).toBe('page-extension');
    expect(thumbnailProblem('https://x.org/report.pdf')).toBe('page-extension');
    expect(thumbnailProblem('https://en.wikipedia.org/wiki/2026_Afghanistan%E2%80%93Pakistan_war')).toBe('page-host');
    expect(thumbnailProblem('https://news.google.com/rss/articles/CBMiabc')).toBe('page-host');
    expect(thumbnailProblem('https://www.youtube.com/watch?v=abc')).toBe('page-host');
    expect(thumbnailProblem('not a url')).toBe('invalid-url');
    expect(thumbnailProblem('javascript:alert(1)')).toBe('invalid-url');
  });
  it('keeps extension-less image CDNs and image handlers', () => {
    expect(thumbnailProblem('https://npr.brightspotcdn.com/dims3/default/strip/false/resize/1400/format/jpeg/?url=http%3A%2F%2Fx%2Fa.jpg')).toBeUndefined();
    expect(thumbnailProblem('https://www.washingtonpost.com/wp-apps/imrs.php?src=https://x/a.jpg&w=1440')).toBeUndefined();
    expect(thumbnailProblem('https://upload.wikimedia.org/wikipedia/commons/a/ab/Flag.png')).toBeUndefined();
  });
});

describe('usableMedia / firstThumbnail with non-image thumbnails', () => {
  const page = 'https://www.ariananews.af/china-and-pakistan-envoys/';
  const items = [
    { type: 'article' as const, url: page, thumbnail: page, source: 'Ariana' },
    { type: 'image' as const, url: 'https://b.com/story', thumbnail: 'https://b.com/img/photo.jpg' },
  ];
  it('keeps the link but drops the page-as-thumbnail', () => {
    const out = usableMedia(items);
    expect(out).toHaveLength(2);
    expect(out[0].url).toBe(page);
    expect(out[0].thumbnail).toBeUndefined();
    expect(out[1]).toBe(items[1]);
    expect(items[0].thumbnail).toBe(page); // input not mutated
  });
  it('skips the page and returns the first real image', () => {
    expect(firstThumbnail(items)?.thumbnail).toBe('https://b.com/img/photo.jpg');
    expect(firstThumbnail([items[0]])).toBeUndefined();
    expect(hasUsableThumbnail(items[0])).toBe(false);
    expect(hasUsableThumbnail(items[1])).toBe(true);
  });
});

describe('sizedThumbnail', () => {
  it('shrinks Al Jazeera Photon renditions keeping other params', () => {
    expect(sizedThumbnail('https://www.aljazeera.com/wp-content/uploads/2026/11/epa_x.jpg?resize=1920%2C1440', 160))
      .toBe('https://www.aljazeera.com/wp-content/uploads/2026/11/epa_x.jpg?w=160');
    expect(sizedThumbnail('https://www.aljazeera.com/wp-content/uploads/2026/09/a.jpg?resize=770%2C513&amp;quality=80', 160))
      .toBe('https://www.aljazeera.com/wp-content/uploads/2026/09/a.jpg?quality=80&w=160');
    expect(sizedThumbnail('https://www.aljazeera.com/wp-content/uploads/2026/08/afp.jpg', 160))
      .toBe('https://www.aljazeera.com/wp-content/uploads/2026/08/afp.jpg?w=160');
    expect(sizedThumbnail('https://i0.wp.com/site.com/wp-content/uploads/a.png?resize=1140%2C640&ssl=1', 160))
      .toBe('https://i0.wp.com/site.com/wp-content/uploads/a.png?ssl=1&w=160');
  });
  it('scales Times of India width/height together', () => {
    expect(sizedThumbnail('https://static.toiimg.com/thumb/msid-134939499,width-1280,height-720,resizemode-6/photo.jpg', 160))
      .toBe('https://static.toiimg.com/thumb/msid-134939499,width-160,height-90,resizemode-6/photo.jpg');
  });
  it('never enlarges and leaves unknown hosts alone', () => {
    const small = 'https://www.aljazeera.com/wp-content/uploads/a.jpg?resize=120%2C80';
    expect(sizedThumbnail(small, 160)).toBe(small);
    const other = 'https://i.guim.co.uk/img/media/a.jpg?width=1200';
    expect(sizedThumbnail(other, 160)).toBe(other);
    const ajPage = 'https://www.aljazeera.com/news/2026/4/7/story';
    expect(sizedThumbnail(ajPage, 160)).toBe(ajPage);
  });
  it('firstThumbnail({width}) returns a resized copy without mutating', () => {
    const media = [{ type: 'image' as const, url: 'https://aljazeera.com/news/x', thumbnail: 'https://www.aljazeera.com/wp-content/uploads/a.jpg?resize=1920%2C1440' }];
    const hit = firstThumbnail(media, { width: SMALL_THUMB_WIDTH });
    expect(hit?.thumbnail).toBe('https://www.aljazeera.com/wp-content/uploads/a.jpg?w=160');
    expect(media[0].thumbnail).toContain('resize=1920');
  });
});
