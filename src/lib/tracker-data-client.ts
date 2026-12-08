/**
 * Browser side of the dashboard payload (`/api/data/…json`, see
 * tracker-data-payload.ts). The map, the mobile shell and the timeline of one
 * page all read the same file; they share one request per URL instead of
 * three. A failed request is not cached, so a later mount retries, and it
 * rejects rather than resolving to nothing: a loader must show the failure
 * instead of "Loading…" forever (docs/silent-failure-patterns.md).
 */
import type { TrackerDataPayload } from './tracker-data-payload';

type FetchLike = (url: string) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

const inflight = new Map<string, Promise<TrackerDataPayload>>();

export function fetchTrackerData(url: string, fetchImpl: FetchLike = (u) => fetch(u)): Promise<TrackerDataPayload> {
  const cached = inflight.get(url);
  if (cached) return cached;
  const request = fetchImpl(url).then(async (res) => {
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return (await res.json()) as TrackerDataPayload;
  });
  inflight.set(url, request);
  request.catch(() => {
    if (inflight.get(url) === request) inflight.delete(url);
  });
  return request;
}

/** Test hook: forget every cached request. */
export function resetTrackerDataCache(): void {
  inflight.clear();
}
