import { describe, it, expect } from 'vitest';
import { judgeImage, probeImage, probeOutcome, sniffImage, BROWSER_IMAGE_ACCEPT, weightOf } from './image-probe';

function png(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}
function jpeg(w: number, h: number): Uint8Array {
  // SOI, APP0 (len 16), SOF0 (len 17)
  const app0 = [0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0)];
  const sof0 = [0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 3, ...new Array(9).fill(0)];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof0]);
}
function gif(w: number, h: number): Uint8Array {
  return new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, w & 0xff, w >> 8, h & 0xff, h >> 8]);
}
const html = new TextEncoder().encode('<!doctype html><html><head><title>Story</title>');

describe('sniffImage', () => {
  it('reads dimensions of PNG, JPEG and GIF headers', () => {
    expect(sniffImage(png(1200, 630))).toEqual({ format: 'png', width: 1200, height: 630 });
    expect(sniffImage(jpeg(1920, 1080))).toEqual({ format: 'jpeg', width: 1920, height: 1080 });
    expect(sniffImage(gif(1, 1))).toEqual({ format: 'gif', width: 1, height: 1 });
  });
  it('does not take HTML for an image', () => {
    expect(sniffImage(html)).toBeUndefined();
  });
});

describe('judgeImage', () => {
  it('accepts a photo-sized image', () => {
    expect(judgeImage({ status: 200, contentType: 'image/jpeg', bytes: jpeg(1200, 800) })).toMatchObject({ ok: true, width: 1200, height: 800 });
    // octet-stream is fine when the bytes are an image
    expect(judgeImage({ status: 206, contentType: 'application/octet-stream', bytes: png(800, 450) }).ok).toBe(true);
  });
  it('rejects an article page served where an image was expected', () => {
    expect(judgeImage({ status: 200, contentType: 'text/html; charset=utf-8', bytes: html })).toMatchObject({ ok: false, reason: 'content_type:text/html' });
    expect(judgeImage({ status: 200, contentType: null, bytes: html }).reason).toBe('not_an_image:no-content-type');
    expect(judgeImage({ status: 200, contentType: 'image/jpeg', bytes: html }).reason).toBe('markup_body');
  });
  it('rejects tracking pixels, logos and SVG', () => {
    expect(judgeImage({ status: 200, contentType: 'image/gif', bytes: gif(1, 1) }).reason).toBe('too_small:1x1');
    expect(judgeImage({ status: 200, contentType: 'image/png', bytes: png(128, 128) }).reason).toBe('too_small:128x128');
    expect(judgeImage({ status: 200, contentType: 'image/svg+xml', bytes: new Uint8Array() }).reason).toBe('svg');
  });
  it('rejects HTTP errors and unreachable URLs', () => {
    expect(judgeImage({ status: 403, contentType: 'text/html', bytes: html }).reason).toBe('http_403');
    expect(judgeImage({ status: 0, bytes: new Uint8Array() }).reason).toBe('unreachable');
  });
  it('accepts an image/* whose dimensions are not in the first bytes', () => {
    expect(judgeImage({ status: 200, contentType: 'image/heic', bytes: new Uint8Array([0, 0, 0, 0]) }).ok).toBe(true);
  });
});

describe('probeImage', () => {
  const fake = (body: Uint8Array, headers: Record<string, string>, status = 200) =>
    (async () => ({ response: new Response(new Blob([body as BlobPart]), { status, headers }), finalUrl: 'x' })) as never;
  it('judges the response body', async () => {
    expect((await probeImage('https://a/x.jpg', { fetchImpl: fake(jpeg(1000, 600), { 'content-type': 'image/jpeg' }) })).ok).toBe(true);
    expect((await probeImage('https://a/x', { fetchImpl: fake(html, { 'content-type': 'text/html' }) })).ok).toBe(false);
  });
  it('never throws', async () => {
    const boom = (async () => { throw new Error('dns'); }) as never;
    expect(await probeImage('https://a/x', { fetchImpl: boom })).toMatchObject({ ok: false, reason: 'unreachable:dns' });
  });
});

describe('probeOutcome', () => {
  it('separates photos, non-photos, HTTP errors and nothing learnt', () => {
    expect(probeOutcome({ ok: true, status: 200 })).toBe('ok');
    expect(probeOutcome({ ok: false, status: 200, reason: 'content_type:text/html' })).toBe('bad');
    expect(probeOutcome({ ok: false, status: 200, reason: 'too_small:128x128' })).toBe('bad');
    expect(probeOutcome({ ok: false, status: 404, reason: 'http_404' })).toBe('http-error');
    expect(probeOutcome({ ok: false, status: 502, reason: 'http_502' })).toBe('http-error');
  });
  it('never treats bot blocking or a timeout as a broken picture', () => {
    // BBC ichef answers 403 to every non-browser client; DW and Hoodline did to Node's fetch.
    expect(probeOutcome({ ok: false, status: 403, reason: 'http_403' })).toBe('unknown');
    expect(probeOutcome({ ok: false, status: 401, reason: 'http_401' })).toBe('unknown');
    expect(probeOutcome({ ok: false, status: 429, reason: 'http_429' })).toBe('unknown');
    expect(probeOutcome({ ok: false, status: 406, reason: 'http_406' })).toBe('unknown');
    expect(probeOutcome({ ok: false, status: 0, reason: 'unreachable:timeout' })).toBe('unknown');
  });
});

describe('judgeImage: square logos', () => {
  it('takes a small square for a logo and keeps a large one', () => {
    expect(judgeImage({ status: 200, contentType: 'image/png', bytes: png(256, 256) }).reason).toBe('logo:256x256');
    expect(judgeImage({ status: 200, contentType: 'image/jpeg', bytes: jpeg(1080, 1080) }).ok).toBe(true);
  });
});

describe('probeImage request', () => {
  it('asks like a browser and reports the status', async () => {
    let headers: Record<string, string> = {};
    const spy = (async (_u: string, init: { headers?: Record<string, string> }) => {
      headers = init.headers ?? {};
      return { response: new Response(new Blob([jpeg(800, 600) as BlobPart]), { status: 206, headers: { 'content-type': 'image/jpeg' } }), finalUrl: 'x' };
    }) as never;
    const v = await probeImage('https://a/x.jpg', { fetchImpl: spy });
    expect(v).toMatchObject({ ok: true, status: 206, width: 800, format: 'jpeg' });
    expect(headers.Accept).toBe(BROWSER_IMAGE_ACCEPT);
    expect(headers.Range).toBe('bytes=0-65535');
  });
});

describe('weightOf', () => {
  it('is the whole file, not the part that was asked for', () => {
    expect(weightOf(206, new Headers({ 'content-range': 'bytes 0-65535/1089843', 'content-length': '65536' }))).toBe(1_089_843);
    expect(weightOf(200, new Headers({ 'content-length': '74000' }))).toBe(74_000);
    expect(weightOf(206, new Headers({ 'content-range': 'bytes 0-65535/*', 'content-length': '65536' }))).toBeUndefined();
    expect(weightOf(200, new Headers())).toBeUndefined();
  });
});
