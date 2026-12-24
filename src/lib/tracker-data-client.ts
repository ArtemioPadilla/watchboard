/**
 * Browser side of the dashboard payload (`/api/data/…json`, see
 * tracker-data-payload.ts). The map and the timeline of a page
 * read the same file and share one request per URL. A failed request is not cached, so a later mount retries, and it
 * rejects rather than resolving to nothing: a loader must show the failure
 * instead of "Loading…" forever (docs/silent-failure-patterns.md).
 */
import { withEvents, type TrackerDataPayload, type TrackerDataView } from './tracker-data-payload';

type FetchLike = (url: string) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

const inflight = new Map<string, Promise<TrackerDataView>>();

export function fetchTrackerData(url: string, fetchImpl: FetchLike = (u) => fetch(u)): Promise<TrackerDataView> {
  const cached = inflight.get(url);
  if (cached) return cached;
  const request = fetchImpl(url).then(async (res) => {
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return withEvents((await res.json()) as TrackerDataPayload);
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
