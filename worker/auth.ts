/**
 * Bearer-token checks shared by the Worker's authenticated routes
 * (POST /cron, POST /alerts). Each route has its own secret, so a leaked
 * token for one cannot be used on the other.
 */

/** Constant-time comparison, so the response time does not leak the secret. */
export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  // Compare against a buffer of the expected length either way, so a length
  // mismatch costs the same as a content mismatch.
  let diff = x.length ^ y.length;
  for (let i = 0; i < y.length; i++) diff |= (x[i] ?? 0) ^ y[i];
  return diff === 0;
}

/**
 * True only when `secret` is set (non-blank) and the request carries it as
 * `Authorization: Bearer <secret>`. An unset secret authorizes nobody.
 */
export function isBearerAuthorized(request: Request, secret: string | undefined): boolean {
  const expected = secret?.trim();
  if (!expected) return false;
  const header = request.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return !!match && timingSafeEqual(match[1], expected);
}
