import type { Env } from '../index';
import { deleteSubscription, subKeyForEndpoint } from '../lib/push-subs';
import { DEFAULT_PUSH_DEPS, type PushDeps } from './push-deps';
import { readPushWrite } from './subscribe';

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

  // Removes the record and every tracker-subs: index entry pointing at it.
  await deleteSubscription(env.PUSH_SUBSCRIPTIONS, await subKeyForEndpoint(endpoint));

  return Response.json({ ok: true });
}
