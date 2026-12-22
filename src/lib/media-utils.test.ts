import { describe, it, expect } from 'vitest';
import { firstThumbnail, usableMedia, thumbnailProblem, sizedThumbnail, hasUsableThumbnail, SMALL_THUMB_WIDTH, videoArchiveThumbnail, VIDEO_ARCHIVE_THUMB_WIDTH, eventPageMedia, EVENT_PAGE_IMAGE_WIDTH, largeEnough, namedWidth, firstLargeThumbnail, LARGE_CARD_MIN_WIDTH, MAX_PICTURE_BYTES, tooHeavy } from './media-utils';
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
  // A Bluesky post page's og:image is its author's avatar: Reuters' and AP's
  // logos stood in for 20 of the 136 homepage photos on 2026-12-20.
  it('rejects Bluesky avatars and site logos as event photos', () => {
    expect(thumbnailProblem('https://cdn.bsky.app/img/avatar_thumbnail/plain/did:plc:abc/bafkrei@jpeg')).toBe('logo');
    expect(thumbnailProblem('https://cdn.bsky.app/img/avatar/plain/did:plc:abc/bafkrei@jpeg')).toBe('logo');
    expect(thumbnailProblem('https://www.nasa.gov/wp-content/uploads/2025/09/cropped-nasa-meatball-1.jpg?w=1080')).toBe('logo');
    expect(thumbnailProblem('https://cdn.allafrica.com/static/images/structure/aa-logo-rgba-no-text-square.png')).toBe('logo');
    expect(thumbnailProblem('https://www.justice.gov/themes/custom/usdoj_uswds/images/metatag-image--press-release.png')).toBe('logo');
    expect(thumbnailProblem('https://example.org/img/og-default-image.png')).toBe('logo');
    // A post's own picture and ordinary photos pass.
    expect(thumbnailProblem('https://cdn.bsky.app/img/feed_thumbnail/plain/did:plc:abc/bafkrei@jpeg')).toBeUndefined();
    expect(thumbnailProblem('https://x.com/watermarks-logo-AFP__20260917__C8LH3BE__v3__MidRes__GermanyEconomyAuto.jpg')).toBeUndefined();
    expect(thumbnailProblem('https://ichef.bbci.co.uk/news/1200/cpsprodpb/b9b6/live/logistics-hub.jpg')).toBeUndefined();
  });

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
    expect(thumbnailProblem('https://www.aljazeera.com/video/newsfeed/2026/12/1/clip')).toBe('page-host');
    expect(thumbnailProblem('https://www.aljazeera.com/news/2026/4/7/story')).toBe('page-host');
    expect(thumbnailProblem('https://www.aljazeera.com/wp-content/uploads/2026/12/x.jpg?resize=1920%2C1080')).toBeUndefined();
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
  it('maps Middle East Eye originals and other styles to the 448px landing_tile WebP', () => {
    expect(sizedThumbnail('https://www.middleeasteye.net/sites/default/files/2026-12/yemen-houthi-saudi-attack.jpg', 160))
      .toBe('https://www.middleeasteye.net/sites/default/files/styles/landing_tile/public/2026-12/yemen-houthi-saudi-attack.jpg.webp');
    expect(sizedThumbnail('https://www.middleeasteye.net/sites/default/files/styles/max_2600x2600/public/2026-08/Untitled_0.jpg.jpg?itok=Pbfq5V9A', 160))
      .toBe('https://www.middleeasteye.net/sites/default/files/styles/landing_tile/public/2026-08/Untitled_0.jpg.webp');
    // Wider than the tile, or a file with no folder (no derivative): unchanged.
    const wide = 'https://www.middleeasteye.net/sites/default/files/2026-12/a.jpg';
    expect(sizedThumbnail(wide, 600)).toBe(wide);
    const top = 'https://www.middleeasteye.net/sites/default/files/000_C6GC4P6.jpg';
    expect(sizedThumbnail(top, 160)).toBe(top);
  });
  it('resizes NPR Brightspot dims3 and rebuilds signed dims4 from the S3 original', () => {
    expect(sizedThumbnail('https://npr.brightspotcdn.com/dims3/default/strip/false/crop/6000x3375+0+0/resize/1400/quality/85/format/jpeg/?url=http%3A%2F%2Fnpr-brightspot.s3.amazonaws.com%2F61%2F1f%2Fap.jpg', 160))
      .toBe('https://npr.brightspotcdn.com/dims3/default/strip/false/crop/6000x3375+0+0/resize/160/quality/85/format/jpeg/?url=http%3A%2F%2Fnpr-brightspot.s3.amazonaws.com%2F61%2F1f%2Fap.jpg');
    expect(sizedThumbnail('https://npr.brightspotcdn.com/dims4/default/d077f73/2147483647/strip/true/crop/5492x3661+0+0/resize/880x587!/quality/90/?url=https%3A%2F%2Fnpr.brightspotcdn.com%2Fdims3%2Fdefault%2Fstrip%2Ffalse%2Fcrop%2F5492x3661%200%200%2Fresize%2F5492x3661%21%2F%3Furl%3Dhttp%3A%2F%2Fnpr-brightspot.s3.amazonaws.com%2F88%2Fbd%2Fg.jpg', 160))
      .toBe('https://npr.brightspotcdn.com/dims3/default/strip/false/resize/160/quality/85/format/jpeg/?url=http%3A%2F%2Fnpr-brightspot.s3.amazonaws.com%2F88%2Fbd%2Fg.jpg');
  });
  it('steps BBC ichef widths and drops the branded variant', () => {
    expect(sizedThumbnail('https://ichef.bbci.co.uk/ace/branded_news/1200/cpsprodpb/c2b8/live/3ce5.jpg', 160))
      .toBe('https://ichef.bbci.co.uk/ace/standard/160/cpsprodpb/c2b8/live/3ce5.jpg');
    expect(sizedThumbnail('https://ichef.bbci.co.uk/news/1024/branded_mundo/c98b/live/3652.jpg', 200))
      .toBe('https://ichef.bbci.co.uk/news/240/cpsprodpb/c98b/live/3652.jpg');
  });
  it('rewrites ?w= hosts, checked cdn-cgi zones and Wikimedia down to 330px', () => {
    expect(sizedThumbnail('https://i.abcnewsfe.com/a/62e5/wirestory_16x9.jpg?w=992', 160)).toBe('https://i.abcnewsfe.com/a/62e5/wirestory_16x9.jpg?w=160');
    expect(sizedThumbnail('https://www.billboard.com/wp-content/uploads/2025/12/x-1800.jpg', 160)).toBe('https://www.billboard.com/wp-content/uploads/2025/12/x-1800.jpg?w=160');
    expect(sizedThumbnail('https://image.starnewskorea.com/cdn-cgi/image/f=auto,w=1200,h=1931,fit=cover,q=high,sharpen=2/21/2026/09/a.jpg', 160))
      .toBe('https://image.starnewskorea.com/cdn-cgi/image/f=auto,fit=cover,q=high,w=160/21/2026/09/a.jpg');
    const otherZone = 'https://thegrio.com/cdn-cgi/image/w=1200/wp-content/uploads/a.jpg';
    expect(sizedThumbnail(otherZone, 160)).toBe(otherZone);
    expect(sizedThumbnail('https://upload.wikimedia.org/wikipedia/commons/thumb/7/73/Map.svg/1280px-Map.svg.png', 160))
      .toBe('https://upload.wikimedia.org/wikipedia/commons/thumb/7/73/Map.svg/330px-Map.svg.png');
    const w330 = 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/43/F-35.jpg/330px-F-35.jpg';
    expect(sizedThumbnail(w330, 160)).toBe(w330);
  });
  it('firstThumbnail({width}) returns a resized copy without mutating', () => {
    const media = [{ type: 'image' as const, url: 'https://aljazeera.com/news/x', thumbnail: 'https://www.aljazeera.com/wp-content/uploads/a.jpg?resize=1920%2C1440' }];
    const hit = firstThumbnail(media, { width: SMALL_THUMB_WIDTH });
    expect(hit?.thumbnail).toBe('https://www.aljazeera.com/wp-content/uploads/a.jpg?w=160');
    expect(media[0].thumbnail).toContain('resize=1920');
  });
});

describe('videoArchiveThumbnail', () => {
  it('drops article pages, upgrades http and sizes known CDNs', () => {
    expect(videoArchiveThumbnail('https://www.thehindu.com/news/international/story/article70412345.ece')).toBeUndefined();
    expect(videoArchiveThumbnail('https://www.youtube.com/watch?v=abc')).toBeUndefined();
    expect(videoArchiveThumbnail(undefined)).toBeUndefined();
    expect(videoArchiveThumbnail('http://www.naharnet.com/images/a.jpg')).toBe('https://www.naharnet.com/images/a.jpg');
    expect(videoArchiveThumbnail('https://www.aljazeera.com/wp-content/uploads/2026/12/x.jpg?resize=1920%2C1080'))
      .toBe(`https://www.aljazeera.com/wp-content/uploads/2026/12/x.jpg?w=${VIDEO_ARCHIVE_THUMB_WIDTH}`);
  });
});

describe('eventPageMedia', () => {
  const article = 'https://example.com/news/story-123';
  it('drops suspect items, keeps the link of a page-as-thumbnail item and gives no image to it', () => {
    const out = eventPageMedia([
      { type: 'image' as const, url: 'https://en.wikipedia.org/wiki/X', thumbnail: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/N.jpg/330px-N.jpg', suspect: true },
      { type: 'article' as const, url: article, thumbnail: article },
      { type: 'image' as const, url: article },
    ], [article]);
    expect(out).toHaveLength(2);
    expect(out.map((m) => m.image)).toEqual([undefined, undefined]);
    expect(out[0].thumbnail).toBeUndefined();
  });
  it('uses the thumbnail sized for the grid, or the url of a direct image item', () => {
    const [a, b] = eventPageMedia([
      { type: 'article' as const, url: article, thumbnail: 'https://www.aljazeera.com/wp-content/uploads/a.jpg?resize=1920%2C1440' },
      { type: 'image' as const, url: 'https://cdn.example.com/photo.jpg' },
    ], [article]);
    expect(a.image).toBe(`https://www.aljazeera.com/wp-content/uploads/a.jpg?w=${EVENT_PAGE_IMAGE_WIDTH}`);
    expect(a.thumbnail).toContain('resize=1920');
    expect(b.image).toBe('https://cdn.example.com/photo.jpg');
  });
  it('is empty for an event without media', () => {
    expect(eventPageMedia(undefined)).toEqual([]);
  });
});

describe('sizedThumbnail: audit round 2 (#5), checked against the live hosts 2026-12-19', () => {
  it('asks Cowra Guardian (ACM) for ?w=N instead of the 3840 px original', () => {
    expect(sizedThumbnail('https://images.cowraguardian.com.au/view/acePublic/alias/contentid/1t310ie66f1s2tfz06c/0/20260805_085711-jpg.webp?f=3%3A2&q=0.75&w=3840', 160))
      .toBe('https://images.cowraguardian.com.au/view/acePublic/alias/contentid/1t310ie66f1s2tfz06c/0/20260805_085711-jpg.webp?f=3%3A2&q=0.75&w=160');
  });
  it('wraps raw NPR originals (5.75 MB at 3000×2000) in a dims3 resize', () => {
    expect(sizedThumbnail('https://npr.brightspotcdn.com/ac/18/7b6db00a4ff88ec75308bc0c5961/ap26275704226813.jpg', 240))
      .toBe('https://npr.brightspotcdn.com/dims3/default/strip/false/resize/240/quality/85/format/jpeg/?url=http%3A%2F%2Fnpr-brightspot.s3.amazonaws.com%2Fac%2F18%2F7b6db00a4ff88ec75308bc0c5961%2Fap26275704226813.jpg');
    expect(sizedThumbnail('https://npr-brightspot.s3.amazonaws.com/96/42/f231853c4e508418a9afac2bdff3/gettyimages-2262286023.jpg', 240))
      .toBe('https://npr.brightspotcdn.com/dims3/default/strip/false/resize/240/quality/85/format/jpeg/?url=http%3A%2F%2Fnpr-brightspot.s3.amazonaws.com%2F96%2F42%2Ff231853c4e508418a9afac2bdff3%2Fgettyimages-2262286023.jpg');
  });
  it('rebuilds a dims4 URL over the npr-production bucket too', () => {
    const dims4 = 'https://npr.brightspotcdn.com/dims4/default/a182551/2147483647/strip/true/crop/2250x1181+0+0/resize/1200x630!/quality/90/?url=https%3A%2F%2Fnpr-production-npr.s3.us-east-1.amazonaws.com%2Fbrightspot%2Fa2%2F7f%2F6d192fff444fa1ad57f7971464fe%2Fx.jpg';
    expect(sizedThumbnail(dims4, 240))
      .toBe('https://npr.brightspotcdn.com/dims3/default/strip/false/resize/240/quality/85/format/jpeg/?url=https%3A%2F%2Fnpr-production-npr.s3.us-east-1.amazonaws.com%2Fbrightspot%2Fa2%2F7f%2F6d192fff444fa1ad57f7971464fe%2Fx.jpg');
  });
  it('leaves other NPR paths alone', () => {
    const page = 'https://npr.brightspotcdn.com/legacy/sites/kuow/files/a.jpg';
    expect(sizedThumbnail(page, 240)).toBe(page);
  });
});

describe('largeEnough / firstLargeThumbnail (homepage large cards)', () => {
  it('trusts a measured width', () => {
    expect(largeEnough({ thumbnail: 'https://x.com/a.jpg', width: 1200 })).toBe(true);
    expect(largeEnough({ thumbnail: 'https://x.com/a.jpg', width: 480 })).toBe(false);
    // Measured beats the URL: a named 1280 that really is 350 wide stays out.
    expect(largeEnough({ thumbnail: 'https://www.billboard.com/a.jpg?w=1280', width: 350 })).toBe(false);
  });

  it('reads the width a resizing CDN URL names when nothing was measured', () => {
    expect(namedWidth('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/330px-X.jpg')).toBe(330);
    expect(namedWidth('https://ichef.bbci.co.uk/ace/standard/640/cpsprodpb/c2b8/live/x.jpg')).toBe(640);
    expect(namedWidth('https://ichef.bbci.co.uk/news/976/cpsprodpb/b9b6/live/x.jpg')).toBe(976);
    expect(namedWidth('https://www.aljazeera.com/wp-content/uploads/2026/04/a.jpg?resize=1920%2C1080')).toBe(1920);
    expect(namedWidth('https://static.toiimg.com/thumb/msid-1,width-640,height-360,resizemode-6/x.jpg')).toBe(640);
    expect(namedWidth('https://npr.brightspotcdn.com/dims3/default/strip/false/resize/1400/quality/85/format/jpeg/?url=x')).toBe(1400);
    expect(namedWidth('https://www.middleeasteye.net/sites/default/files/styles/landing_tile/public/2026-12/a.jpg.webp')).toBe(448);
    expect(namedWidth('https://example.com/a.jpg')).toBeUndefined();
    expect(largeEnough({ thumbnail: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/330px-X.jpg' })).toBe(false);
    expect(largeEnough({ thumbnail: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/1280px-X.jpg' })).toBe(true);
  });

  it('accepts an unmeasured original only on a CDN that serves it at 640', () => {
    expect(largeEnough({ thumbnail: 'https://www.aljazeera.com/wp-content/uploads/2026/04/a.jpg' })).toBe(true);
    expect(largeEnough({ thumbnail: 'https://npr.brightspotcdn.com/ac/18/0123abcd/photo.jpg' })).toBe(true);
    // Unknown host, unknown size: the homepage does not gamble on it.
    expect(largeEnough({ thumbnail: 'https://imagenes.primicias.ec/files/image_480_270/a.jpeg' })).toBe(false);
    expect(largeEnough({})).toBe(false);
  });

  it('skips small, suspect and logo pictures and sizes the one it picks', () => {
    const media = [
      { type: 'image' as const, url: 'https://a.com/1', thumbnail: 'https://cdn.bsky.app/img/avatar_thumbnail/plain/did:plc:x/y@jpeg', width: 1000 },
      { type: 'image' as const, url: 'https://a.com/2', thumbnail: 'https://a.com/small.jpg', width: 480 },
      { type: 'image' as const, url: 'https://a.com/3', thumbnail: 'https://a.com/gone.jpg', width: 1200, suspect: true },
      { type: 'image' as const, url: 'https://a.com/4', thumbnail: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/1280px-X.jpg' },
    ];
    expect(firstLargeThumbnail(media, { width: 640 })?.thumbnail).toBe('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/960px-X.jpg');
    expect(firstLargeThumbnail(media.slice(0, 3), { width: 640 })).toBeUndefined();
    expect(LARGE_CARD_MIN_WIDTH).toBe(600);
  });
});

describe('MediaItemSchema size fields', () => {
  it('accepts width/height/format and rejects nonsense', () => {
    const base = { type: 'image' as const, url: 'https://a.com/x' };
    expect(MediaItemSchema.safeParse({ ...base, width: 1200, height: 630, format: 'jpeg' }).success).toBe(true);
    expect(MediaItemSchema.safeParse({ ...base, width: 0 }).success).toBe(false);
    expect(MediaItemSchema.safeParse({ ...base, height: 12.5 }).success).toBe(false);
  });
});

describe('a picture too heavy for a phone (plan 6.2)', () => {
  const heavy = { url: 'https://news.example/a', thumbnail: 'https://assets.example/photo.png', width: 1200, bytes: 1_089_843 };
  it('is not drawn anywhere: the item keeps its link and the next picture takes its place', () => {
    const light = { ...heavy, url: 'https://news.example/b', thumbnail: 'https://assets.example/b.jpg', bytes: 74_000 };
    expect(usableMedia([heavy])).toEqual([{ url: heavy.url, width: 1200, bytes: heavy.bytes }]);
    expect(firstLargeThumbnail([heavy, light], { width: 960 })).toBe(light);
    expect(eventPageMedia([heavy, { type: 'image', url: 'https://assets.example/own.png', bytes: 900_000 }]).map((m) => m.image)).toEqual([undefined, undefined]);
  });
  it('unless its server gives a smaller copy, or nobody weighed it', () => {
    const photon = { ...heavy, thumbnail: 'https://www.aljazeera.com/wp-content/uploads/2026/12/x.jpg' };
    expect(firstLargeThumbnail([photon], { width: 960 })?.thumbnail).toMatch(/^https:\/\/www\.aljazeera\.com\/.*960/);
    const mee = { ...heavy, thumbnail: 'https://www.middleeasteye.net/sites/default/files/2026-12/gaza.jpg', bytes: 292_000 };
    expect(firstLargeThumbnail([mee], { width: 960 })).toBeUndefined();
    expect(eventPageMedia([mee])[0].image).toContain('/styles/landing_tile/');
    expect(tooHeavy({ ...heavy, bytes: undefined })).toBe(false);
    expect(tooHeavy({ ...heavy, bytes: MAX_PICTURE_BYTES })).toBe(false);
  });
});
