import { describe, expect, it } from 'vitest';
import { buildImagesFile, decodeAstroProps, evaluateImages, homepagePhotosFromHtml, photoStatus, summariseDay, SERIES_DAYS, type PhotoRow } from './images-core';

function islandHtml(trackers: object[]): string {
  // Astro's island serialisation: [0, value] per value, [1, [...]] per array, HTML-escaped.
  const ser = (v: unknown): unknown => {
    if (Array.isArray(v)) return [1, v.map(ser)];
    if (v && typeof v === 'object') return [0, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ser(x)]))];
    return [0, v];
  };
  const props = Object.fromEntries(Object.entries({ trackers, locale: 'en' }).map(([k, v]) => [k, ser(v)]));
  const attr = JSON.stringify(props).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return `<html><astro-island uid="x" component-url="/_astro/CommandCenter.js" props="${attr}"></astro-island></html>`;
}

describe('homepagePhotosFromHtml', () => {
  it('reads every latestEventMedia from the CommandCenter island', () => {
    const html = islandHtml([
      { slug: 'a', latestEventMedia: { url: 'https://x.com/a.jpg?w=640&h=1', source: 'X', tier: 2 } },
      { slug: 'b' },
    ]);
    expect(homepagePhotosFromHtml(html)).toEqual([{ slug: 'a', url: 'https://x.com/a.jpg?w=640&h=1', source: 'X', tier: 2 }]);
    expect(homepagePhotosFromHtml('<html></html>')).toEqual([]);
  });
  it('decodes nested Astro props', () => {
    expect(decodeAstroProps([0, { a: [1, [[0, 1], [0, { b: [0, 'c'] }]]] }])).toEqual({ a: [1, { b: 'c' }] });
  });
});

describe('photoStatus', () => {
  it('sorts photos into ok, small, logo, broken and unknown', () => {
    expect(photoStatus('https://x.com/a.jpg', { ok: true, status: 200, width: 1200, height: 630 }).status).toBe('ok');
    expect(photoStatus('https://x.com/a.jpg', { ok: true, status: 200, width: 480, height: 270 }).status).toBe('small');
    expect(photoStatus('https://cdn.bsky.app/img/avatar_thumbnail/plain/did:plc:x/y@jpeg').status).toBe('logo');
    expect(photoStatus('https://x.com/a.jpg', { ok: false, status: 200, reason: 'too_small:144x81' }).status).toBe('logo');
    expect(photoStatus('https://x.com/a.jpg', { ok: false, status: 200, reason: 'content_type:text/html' }).status).toBe('broken');
    const e502 = { ok: false, status: 502, reason: 'http_502' };
    expect(photoStatus('https://x.com/a.jpg', e502).status).toBe('unknown');
    expect(photoStatus('https://x.com/a.jpg', e502, e502)).toMatchObject({ status: 'broken', detail: 'http 502 twice' });
    expect(photoStatus('https://ichef.bbci.co.uk/ace/standard/640/x.jpg', { ok: false, status: 403, reason: 'http_403' }).status).toBe('unknown');
  });
});

describe('images.json', () => {
  const row = (status: PhotoRow['status']): PhotoRow => ({ slug: 's', url: 'https://x.com/a.jpg', status, detail: '' });
  it('summarises a day and keeps a bounded series', () => {
    const day = summariseDay('2026-12-20', [row('ok'), row('logo'), row('broken'), row('small'), row('unknown')]);
    expect(day).toMatchObject({ total: 5, ok: 1, logo: 1, broken: 1, small: 1, unknown: 1, failingShare: 0.4 });
    let file = buildImagesFile(null, [row('ok')], '2026-01-01T06:00:00Z', 'https://watchboard.dev/');
    for (let d = 2; d <= SERIES_DAYS + 10; d++) {
      const iso = new Date(Date.UTC(2026, 0, d, 6)).toISOString();
      file = buildImagesFile(file, [row('ok'), row('logo')], iso, 'https://watchboard.dev/');
    }
    expect(file.series).toHaveLength(SERIES_DAYS);
    // Same day again replaces, never duplicates.
    const again = buildImagesFile(file, [row('ok')], file.updatedAt, 'https://watchboard.dev/');
    expect(again.series).toHaveLength(SERIES_DAYS);
    expect(again.series.at(-1)!.failingShare).toBe(0);
    expect(file.latest.failing).toHaveLength(1);
  });
  it('fails the watchdog check above 10 % and is unknown when stale or missing', () => {
    const now = '2026-12-20T12:00:00Z';
    const mk = (rows: PhotoRow[]) => buildImagesFile(null, rows, '2026-12-20T06:00:00Z', 'x');
    expect(evaluateImages(mk([...Array(9).fill(row('ok')), row('logo')]), now).status).toBe('ok');
    expect(evaluateImages(mk([...Array(8).fill(row('ok')), row('logo'), row('broken')]), now).status).toBe('fail');
    expect(evaluateImages(mk([row('ok')]), '2026-12-23T12:00:00Z').status).toBe('unknown');
    expect(evaluateImages(null, now).status).toBe('unknown');
  });
});

describe('where the daily measure looks', () => {
  it('reads the page that mounts CommandCenter: the home page has had no cards since 2026-12-25', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('scripts/metrics/images.ts', 'utf8')).toContain("?? 'https://watchboard.dev/map/'");
    expect(readFileSync('src/components/static/MapPage.astro', 'utf8')).toMatch(/<CommandCenter\b/);
    expect(readFileSync('src/components/static/HomePage.astro', 'utf8')).not.toMatch(/<CommandCenter\b/);
  });
});
