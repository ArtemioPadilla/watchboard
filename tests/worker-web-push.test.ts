/**
 * worker/web-push.ts against the standards, with keys made here: the message a
 * browser gets decrypts (RFC 8291) and its signature is the site's (RFC 8292).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { sendPushNotification } from '../worker/web-push';

const b64 = (b: Buffer) => b.toString('base64url');
afterEach(() => vi.unstubAllGlobals());

async function push(payload: string, reply = 201, urgency?: 'high') {
  const browser = createECDH('prime256v1'); browser.generateKeys();
  const site = createECDH('prime256v1'); site.generateKeys();
  const auth = randomBytes(16);
  let request!: { url: string; headers: Record<string, string>; body: Buffer };
  vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string>; body: ArrayBuffer }) => {
    request = { url, headers: init.headers, body: Buffer.from(init.body) };
    return new Response(null, { status: reply });
  });
  const result = await sendPushNotification(
    { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: b64(browser.getPublicKey()), auth: b64(auth) } }, payload,
    { publicKey: b64(site.getPublicKey()), privateKey: b64(site.getPrivateKey()), subject: 'https://watchboard.dev' }, 600, urgency,
  );
  return { browser, site, auth, request, result };
}

describe('a browser alert', () => {
  it('decrypts in the browser it was made for', async () => {
    const text = JSON.stringify({ title: '⚡ Alud en Perú', body: 'ñandú', url: 'https://watchboard.dev/es/peru/' });
    const { browser, auth, request } = await push(text);
    const { body } = request;
    const salt = body.subarray(0, 16);
    const from = body.subarray(21, 21 + body[20]);
    const secret = browser.computeSecret(from);
    const ikm = Buffer.from(hkdfSync('sha256', secret, auth, Buffer.concat([Buffer.from('WebPush: info\0'), browser.getPublicKey(), from]), 32));
    const key = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16));
    const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));
    const cipher = body.subarray(21 + body[20]);
    const d = createDecipheriv('aes-128-gcm', key, nonce);
    d.setAuthTag(cipher.subarray(-16));
    const plain = Buffer.concat([d.update(cipher.subarray(0, -16)), d.final()]);
    expect(plain.at(-1)).toBe(2);
    expect(plain.subarray(0, -1).toString('utf8')).toBe(text);
    expect(request.headers['Content-Encoding']).toBe('aes128gcm');
  });

  it('is signed by the site for that push service', async () => {
    const { site, request } = await push('{}', 201, 'high');
    const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(request.headers.Authorization)!;
    expect(k).toBe(b64(site.getPublicKey()));
    const [h, c, sig] = token.split('.');
    const pub = site.getPublicKey();
    const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33, 65)) } });
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'))).toBe(true);
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString()) as { aud: string; exp: number; sub: string };
    expect(claims).toMatchObject({ aud: 'https://web.push.apple.com', sub: 'https://watchboard.dev' });
    // A push service refuses more than 24 h.
    expect(claims.exp - Date.now() / 1000).toBeLessThan(86_400);
    expect(request.headers).toMatchObject({ TTL: '600', Urgency: 'high' });
  });

  it.each([[201, { success: true, gone: false }], [410, { success: false, gone: true }], [404, { success: false, gone: true }], [403, { success: false, gone: false }]])(
    'answered %i', async (status, want) => { expect((await push('{}', status)).result).toEqual({ status, ...want }); });
});
