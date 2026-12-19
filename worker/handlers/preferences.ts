import type { Env } from '../index';
import {
  addToIndexes,
  checkCategories,
  checkTrackerList,
  filterKnown,
  knownTrackerSlugs,
  removeFromIndexes,
  subKeyForEndpoint,
  type StoredSub,
} from '../lib/push-subs';
import { DEFAULT_PUSH_DEPS, type PushDeps } from './push-deps';
import { chargePushWrites, readPushWrite } from './subscribe';

export async function handlePreferences(
  request: Request,
  env: Env,
  deps: PushDeps = DEFAULT_PUSH_DEPS,
): Promise<Response> {
  const kv = env.PUSH_SUBSCRIPTIONS;

  if (request.method === 'GET') {
    const url = new URL(request.url);
    const endpoint = url.searchParams.get('endpoint');
    if (!endpoint || endpoint.length > 1024) return Response.json({ error: 'endpoint param required' }, { status: 400 });

    const sub = (await kv.get(await subKeyForEndpoint(endpoint), 'json')) as StoredSub | null;
    if (!sub) return Response.json({ error: 'Not found' }, { status: 404 });

    return Response.json({ trackers: sub.trackers, categories: sub.categories });
  }

  if (request.method === 'PUT') {
    const read = await readPushWrite(request, deps);
    if ('response' in read) return read.response;
    const body = read.body as { endpoint?: unknown; trackers?: unknown; categories?: unknown };
    if (typeof body.endpoint !== 'string' || !body.endpoint || body.endpoint.length > 1024) {
      return Response.json({ error: 'endpoint and trackers required' }, { status: 400 });
    }
    const list = checkTrackerList(body.trackers);
    if (!list.ok) return Response.json({ error: list.error }, { status: 400 });
    const cats = body.categories === undefined ? null : checkCategories(body.categories);
    if (cats && !cats.ok) return Response.json({ error: cats.error }, { status: 400 });

    const subKey = await subKeyForEndpoint(body.endpoint);
    const existing = (await kv.get(subKey, 'json')) as StoredSub | null;
    if (!existing) return Response.json({ error: 'Not found' }, { status: 404 });

    const { kept, ignored } = filterKnown(list.value, await knownTrackerSlugs(kv, deps.fetch));
    if (kept.length === 0) {
      return Response.json({ error: 'No known tracker in the request', ignored }, { status: 400 });
    }

    const oldTrackers = new Set(existing.trackers ?? []);
    const newTrackers = new Set(kept);
    const removed = [...oldTrackers].filter((t) => !newTrackers.has(t));
    const added = [...newTrackers].filter((t) => !oldTrackers.has(t));
    const refused = await chargePushWrites(request, env, deps, removed.length + added.length, false);
    if (refused) return refused;
    await removeFromIndexes(kv, subKey, removed);
    await addToIndexes(kv, subKey, added);

    existing.trackers = kept;
    if (cats?.ok) existing.categories = cats.value;
    await kv.put(subKey, JSON.stringify(existing));

    return Response.json({ ok: true, ...(ignored.length ? { ignored } : {}) });
  }

  return Response.json({ error: 'Method not allowed' }, { status: 405 });
}
