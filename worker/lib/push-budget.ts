/**
 * KV write budget of the public push routes (security audit round 2, N3).
 *
 * The free Workers plan allows 1,000 KV writes a day for the whole
 * PUSH_SUBSCRIPTIONS namespace, shared with the alerts feed (POST /alerts,
 * ~96 a day), the dispatch log behind /health, the newsletter's pending
 * records and the tracker-directory cache. A POST /subscribe writes the
 * `sub:` record plus one `tracker-subs:` entry per tracker (up to ~140 with
 * "Select all"), and any path under fcm.googleapis.com is a new endpoint, so
 * a handful of requests could spend the day and leave the alerts and the
 * scheduler without writes (the canary then raises false alarms).
 *
 * Two bounds, on top of the per-request limit (PUSH_WRITE_LIMIT):
 *   - per client: PUSH_KV_WRITES_PER_CLIENT (lib/rate-limit.ts), the request's
 *     write cost charged in the edge-cache counter store (no KV cost);
 *   - for everyone: PUSH_DAILY_KV_WRITE_CAP writes and PUSH_DAILY_NEW_SUB_CAP
 *     new subscriptions per UTC day, counted in one KV record
 *     (`push:daily:<YYYY-MM-DD>`, 2-day TTL), like the newsletter's daily cap.
 *     Rotating addresses cannot get past it; the worst case is that push
 *     sign-ups stop for the rest of the day, never the alerts.
 *
 * The counter itself costs one write per accepted request, included in the
 * charge. KV is eventually consistent, so a burst across data centres can
 * overshoot by a few requests; it cannot run away. A KV error lets the request
 * through (it would fail on its own writes anyway): the budget must never be
 * what takes the routes down.
 */
import type { KVNamespace } from '@cloudflare/workers-types';

/** Writes the push routes may spend per UTC day, all clients together. */
export const PUSH_DAILY_KV_WRITE_CAP = 400;
/** New `sub:` records per UTC day, all clients together. */
export const PUSH_DAILY_NEW_SUB_CAP = 50;
export const PUSH_DAILY_KEY_PREFIX = 'push:daily:';
const DAILY_TTL_SECONDS = 2 * 86_400;

export interface PushDaily {
  writes: number;
  newSubs: number;
}

/**
 * Upper bound of the KV writes (puts and deletes) a push write makes: the
 * `sub:` record plus one index entry per tracker added or removed.
 */
export function pushWriteCost(indexChanges: number): number {
  return 1 + Math.max(0, indexChanges);
}

export type DailyReservation = { ok: true } | { ok: false; reason: 'daily_writes' | 'daily_new_subscriptions' };

/** Charges `cost` writes (and one new subscription when `isNew`) to today's budget. */
export async function reserveDailyPushWrites(
  kv: KVNamespace,
  cost: number,
  isNew: boolean,
  nowMs: number,
): Promise<DailyReservation> {
  const key = `${PUSH_DAILY_KEY_PREFIX}${new Date(nowMs).toISOString().slice(0, 10)}`;
  try {
    const raw = (await kv.get(key, 'json')) as Partial<PushDaily> | null;
    const day: PushDaily = {
      writes: Number(raw?.writes) > 0 ? Number(raw!.writes) : 0,
      newSubs: Number(raw?.newSubs) > 0 ? Number(raw!.newSubs) : 0,
    };
    // + 1: the write of this counter.
    const spend = Math.max(1, Math.ceil(cost)) + 1;
    if (day.writes + spend > PUSH_DAILY_KV_WRITE_CAP) return { ok: false, reason: 'daily_writes' };
    if (isNew && day.newSubs >= PUSH_DAILY_NEW_SUB_CAP) return { ok: false, reason: 'daily_new_subscriptions' };
    await kv.put(
      key,
      JSON.stringify({ writes: day.writes + spend, newSubs: day.newSubs + (isNew ? 1 : 0) }),
      { expirationTtl: DAILY_TTL_SECONDS },
    );
  } catch (err) {
    console.warn('[push] daily write budget unavailable, allowing:', err instanceof Error ? err.message : err);
  }
  return { ok: true };
}

export function dailyLimitReached(): Response {
  return Response.json(
    { error: 'daily_limit', message: 'Too many push changes today. Please try again tomorrow.' },
    { status: 503, headers: { 'Retry-After': '3600' } },
  );
}
