import type { Env } from '../index';
import { editionCategoriesOf } from '../../src/lib/edition-alerts';
import {
  PUSH_BODY_MAX_BYTES,
  addToIndexes,
  checkCategories,
  checkTrackerList,
  filterKnown,
  indexNames,
  isAllowedPushEndpoint,
  isValidKeys,
  knownTrackerSlugs,
  removeFromIndexes,
  subKeyForEndpoint,
  type StoredSub,
} from '../lib/push-subs';
import {
  PUSH_KV_WRITES_PER_CLIENT,
  PUSH_WRITE_LIMIT,
  clientId,
  hitRateLimit,
  payloadTooLarge,
  readBodyCapped,
  tooManyRequests,
} from '../lib/rate-limit';
import { dailyLimitReached, pushWriteCost, reserveDailyPushWrites } from '../lib/push-budget';
import { DEFAULT_PUSH_DEPS, type PushDeps } from './push-deps';

/** Rate limit + size cap + JSON parse shared by the push write routes. */
export async function readPushWrite(
  request: Request,
  deps: PushDeps,
): Promise<{ body: Record<string, unknown> } | { response: Response }> {
  if (deps.limiter) {
    const rl = await hitRateLimit(deps.limiter, PUSH_WRITE_LIMIT, await clientId(request), deps.now());
    if (!rl.ok) return { response: tooManyRequests(rl.retryAfter) };
  }
  const text = await readBodyCapped(request, PUSH_BODY_MAX_BYTES);
  if (text === null) return { response: payloadTooLarge(PUSH_BODY_MAX_BYTES) };
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { response: Response.json({ error: 'Invalid JSON' }, { status: 400 }) };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { response: Response.json({ error: 'Invalid body' }, { status: 400 }) };
  }
  return { body: body as Record<string, unknown> };
}

/**
 * Charges a validated push write to the KV budgets (lib/push-budget.ts): the
 * client's daily write allowance first (edge cache, no KV cost), then the
 * namespace's daily cap. Null = go ahead; a Response = refused, nothing written.
 */
export async function chargePushWrites(
  request: Request,
  env: Env,
  deps: PushDeps,
  indexChanges: number,
  isNew: boolean,
): Promise<Response | null> {
  const cost = pushWriteCost(indexChanges);
  if (deps.limiter) {
    const rl = await hitRateLimit(deps.limiter, PUSH_KV_WRITES_PER_CLIENT, await clientId(request), deps.now(), cost);
    if (!rl.ok) return tooManyRequests(rl.retryAfter);
  }
  const daily = await reserveDailyPushWrites(env.PUSH_SUBSCRIPTIONS, cost, isNew, deps.now());
  return daily.ok ? null : dailyLimitReached();
}

export async function handleSubscribe(
  request: Request,
  env: Env,
  deps: PushDeps = DEFAULT_PUSH_DEPS,
): Promise<Response> {
  // GET → return VAPID public key
  if (request.method === 'GET') {
    return Response.json({ publicKey: env.VAPID_PUBLIC_KEY });
  }

  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const read = await readPushWrite(request, deps);
  if ('response' in read) return read.response;
  const { subscription, trackers, categories } = read.body as {
    subscription?: { endpoint?: unknown; keys?: unknown };
    trackers?: unknown;
    categories?: unknown;
  };

  if (!subscription || typeof subscription !== 'object' || !isValidKeys(subscription.keys)) {
    return Response.json({ error: 'Invalid subscription' }, { status: 400 });
  }
  // The cron POSTs to this URL: only a browser push service is accepted.
  if (!isAllowedPushEndpoint(subscription.endpoint)) {
    return Response.json({ error: 'Unsupported push endpoint' }, { status: 400 });
  }
  const cats = checkCategories(categories);
  if (!cats.ok) return Response.json({ error: cats.error }, { status: 400 });
  const list = checkTrackerList(trackers, cats.value);
  if (!list.ok) return Response.json({ error: list.error }, { status: 400 });

  const kv = env.PUSH_SUBSCRIPTIONS;
  const { kept, ignored } = filterKnown(list.value, await knownTrackerSlugs(kv, deps.fetch));
  if (kept.length === 0 && editionCategoriesOf(cats.value).length === 0) {
    return Response.json({ error: 'No known tracker in the request', ignored }, { status: 400 });
  }

  const endpoint = subscription.endpoint;
  const subKey = await subKeyForEndpoint(endpoint);
  const previous = (await kv.get(subKey, 'json')) as StoredSub | null;

  // A re-subscribe with a different set must not leave the old entries behind.
  const names = indexNames({ trackers: kept, categories: cats.value });
  const had = indexNames(previous ?? {});
  const dropped = had.filter((t) => !names.includes(t));
  const added = names.filter((t) => !had.includes(t));
  const refused = await chargePushWrites(request, env, deps, added.length + dropped.length, !previous);
  if (refused) return refused;

  const record: StoredSub = {
    endpoint,
    keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
    trackers: kept,
    categories: cats.value,
    createdAt: previous?.createdAt ?? new Date(deps.now()).toISOString(),
    lastPushAt: previous?.lastPushAt ?? null,
  };
  await kv.put(subKey, JSON.stringify(record));

  await removeFromIndexes(kv, subKey, dropped);
  await addToIndexes(kv, subKey, names);

  return Response.json({ ok: true, subKey, ...(ignored.length ? { ignored } : {}) });
}
