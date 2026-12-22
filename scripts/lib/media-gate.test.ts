import { describe, expect, it } from 'vitest';
import { gateVerdict, needsGate, pictureUrl, isNewPicture, suspectReasonFor } from './media-gate';

const ok = (w?: number, h?: number) => ({ ok: true, status: 200, format: 'jpeg' as const, width: w, height: h });

describe('pictureUrl / needsGate', () => {
  it('reads the thumbnail, else an image item url', () => {
    expect(pictureUrl({ type: 'article', url: 'https://a/p', thumbnail: 'https://a/t.jpg' })).toBe('https://a/t.jpg');
    expect(pictureUrl({ type: 'image', url: 'https://a/i.jpg' })).toBe('https://a/i.jpg');
    expect(pictureUrl({ type: 'article', url: 'https://a/p' })).toBeUndefined();
  });
  it('skips measured, suspect and page-URL pictures, keeps logos for marking', () => {
    expect(needsGate({ type: 'image', url: 'https://a/p', thumbnail: 'https://a/t.jpg' })).toBe(true);
    expect(needsGate({ type: 'image', url: 'https://a/p', thumbnail: 'https://a/t.jpg', width: 800 })).toBe(false);
    expect(needsGate({ type: 'image', url: 'https://a/p', thumbnail: 'https://a/t.jpg', suspect: true })).toBe(false);
    expect(needsGate({ type: 'article', url: 'https://a/p', thumbnail: 'https://a/p' })).toBe(false);
    expect(needsGate({ type: 'image', url: 'https://bsky.app/profile/x/post/1', thumbnail: 'https://cdn.bsky.app/img/avatar_thumbnail/plain/did:plc:x/y@jpeg' })).toBe(true);
  });
  it('compares pictures per event id', () => {
    const base = new Map([['e1', new Set(['https://a/t.jpg'])]]);
    expect(isNewPicture('e1', 'https://a/t.jpg', base)).toBe(false);
    expect(isNewPicture('e1', 'https://a/u.jpg', base)).toBe(true);
    expect(isNewPicture('e2', 'https://a/t.jpg', base)).toBe(true);
  });
});

describe('gateVerdict', () => {
  it('records the size of a photo', () => {
    expect(gateVerdict('https://a/t.jpg', ok(1200, 630))).toEqual({ kind: 'ok', fields: { width: 1200, height: 630, format: 'jpeg' } });
  });
  it('marks a Bluesky avatar without a request', () => {
    expect(gateVerdict('https://cdn.bsky.app/img/avatar_thumbnail/plain/did:plc:x/y@jpeg')).toMatchObject({ kind: 'suspect', fields: { suspect: true, suspectReason: 'logo (url)' } });
  });
  it('marks pages, logos and tiny pictures', () => {
    expect(gateVerdict('https://a/t', { ok: false, status: 200, reason: 'content_type:text/html' })).toMatchObject({ kind: 'suspect', fields: { suspectReason: 'not an image (content_type:text/html)' } });
    expect(gateVerdict('https://a/t.png', { ok: false, status: 200, reason: 'logo:200x200', width: 200, height: 200, format: 'png' })).toMatchObject({ kind: 'suspect', fields: { suspectReason: 'logo (200x200)', width: 200 } });
    expect(suspectReasonFor({ ok: false, reason: 'too_small:144x81' })).toBe('too small (144x81)');
  });
  it('needs an HTTP error twice', () => {
    const e404 = { ok: false, status: 404, reason: 'http_404' };
    expect(gateVerdict('https://a/t.jpg', e404).kind).toBe('retry');
    expect(gateVerdict('https://a/t.jpg', e404, e404)).toMatchObject({ kind: 'suspect', fields: { suspectReason: 'http 404 twice' } });
    expect(gateVerdict('https://a/t.jpg', e404, ok(900, 600))).toMatchObject({ kind: 'ok', fields: { width: 900 } });
    expect(gateVerdict('https://a/t.jpg', e404, { ok: false, status: 0, reason: 'unreachable:timeout' }).kind).toBe('unknown');
  });
  it('writes nothing on a 403 or a timeout', () => {
    expect(gateVerdict('https://ichef.bbci.co.uk/ace/standard/640/x.jpg', { ok: false, status: 403, reason: 'http_403' }).kind).toBe('unknown');
    expect(gateVerdict('https://a/t.jpg', { ok: false, status: 0, reason: 'unreachable:dns' }).kind).toBe('unknown');
  });
});

describe('weight', () => {
  const m = { type: 'article', url: 'https://x/a', thumbnail: 'https://x/a.png', width: 1200, height: 800 };
  it('is recorded with the size, and a picture measured before is looked at again only when asked', () => {
    expect(gateVerdict(m.thumbnail, { ok: true, status: 206, width: 1200, height: 800, format: 'png', bytes: 1_089_843 })).toEqual({ kind: 'ok', fields: { width: 1200, height: 800, format: 'png', bytes: 1_089_843 } });
    expect(needsGate(m)).toBe(false);
    expect(needsGate(m, true)).toBe(true);
    expect(needsGate({ ...m, bytes: 74_000 }, true)).toBe(false);
  });
});
