import type { Env } from '../index';
import { deleteSubscription, indexNames, subKeyForEndpoint, type StoredSub } from '../lib/push-subs';
import { DEFAULT_PUSH_DEPS, type PushDeps } from './push-deps';
import { chargePushWrites, readPushWrite } from './subscribe';

export async function handleUnsubscribe(
  request: Request,
  env: Env,
  deps: PushDeps = DEFAULT_PUSH_DEPS,
): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const read = await readPushWrite(request, deps);
  if ('response' in read) return read.response;
  const endpoint = read.body.endpoint;
  if (typeof endpoint !== 'string' || !endpoint || endpoint.length > 1024) {
    return Response.json({ error: 'Endpoint required' }, { status: 400 });
  }

  // Removes the record and every index entry pointing at it.
  // Nothing stored = nothing to write (and nothing charged).
  const kv = env.PUSH_SUBSCRIPTIONS;
  const subKey = await subKeyForEndpoint(endpoint);
  const sub = (await kv.get(subKey, 'json')) as Partial<StoredSub> | null;
  if (sub) {
    const names = indexNames(sub);
    const refused = await chargePushWrites(request, env, deps, names.length, false);
    if (refused) return refused;
    await deleteSubscription(kv, subKey, names);
  }

  return Response.json({ ok: true });
}
