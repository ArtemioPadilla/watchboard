/**
 * What the explorer fetches from /api/v1/graph/explorer/ and keeps for the
 * session: a node when it is focused, its rows when the reader filters it or
 * opens a connection, and the events of the rows on the screen.
 *
 * A row is a number into the events files of the same deploy. When a new one
 * goes out between two requests the numbers no longer match, so the files'
 * `generated` stamps are compared, and a mismatch is an error like any other:
 * "Try again" asks for everything anew.
 */
import { readActivityMonth, type ActivityDays, type ActivityMonth } from '../../../lib/ontology/activity';
import type { ExplorerEvent, ExplorerNodeFile, ExplorerRowsFile } from '../../../lib/ontology/explorer';
import { eventsDataPath, nodeDataPath, rowsDataPath, type NodeRef } from '../../../lib/ontology/explorer-view';

type Stamped<T> = T & { generated?: string };
export type NodeFile = Stamped<ExplorerNodeFile>;
export type RowsFile = Stamped<ExplorerRowsFile>;

/** explorer.ts EVENTS_PER_FILE, which the browser cannot import; a test compares the two. */
export const PER_FILE = 200;

let fresh = false;
const cache = new Map<string, Promise<unknown>>();

export function getJson<T>(url: string): Promise<T> {
  let hit = cache.get(url) as Promise<T> | undefined;
  if (!hit) {
    hit = fetch(url, { headers: { Accept: 'application/json' }, ...(fresh ? { cache: 'reload' as const } : {}) }).then((res) => {
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      return res.json() as Promise<T>;
    });
    cache.set(url, hit);
    hit.catch(() => cache.delete(url));
  }
  return hit;
}

/** Before trying again: nothing kept, and past the browser's own cache. */
export function forget(): void {
  cache.clear();
  fresh = true;
}

export const getNode = (node: NodeRef, base: string) => getJson<NodeFile>(nodeDataPath(node, base));
export const getRows = (node: NodeRef, base: string) => getJson<RowsFile>(rowsDataPath(node, base));

/** The news of these months, day by day, and what each day's headline was. */
export async function getActivity(months: string[], base: string): Promise<{ days: ActivityDays; heads: ReadonlyMap<string, ExplorerEvent>; months: readonly string[] }> {
  const files = await Promise.all(months.map(async (m) => [m, await getJson<ActivityMonth>(`${base}api/v1/graph/explorer/activity/${m}.json`)] as const));
  return {
    days: new Map(files.flatMap(([m, f]) => readActivityMonth(m, f))),
    heads: new Map(files.flatMap(([m, f]) => Object.entries(f.heads).map(([d, e]) => [`${m}-${d.padStart(2, '0')}`, e] as const))),
    months,
  };
}

export async function getEvents(numbers: number[], generated: string | undefined, base: string): Promise<ExplorerEvent[]> {
  const files = [...new Set(numbers.map((n) => Math.floor(n / PER_FILE)))];
  const got = new Map(await Promise.all(files.map(async (f) => [f, await getJson<Stamped<{ events: ExplorerEvent[] }>>(eventsDataPath(f, base))] as const)));
  for (const f of got.values()) if (f.generated !== generated) throw new Error('the graph was published again');
  return numbers.map((n) => got.get(Math.floor(n / PER_FILE))!.events[n % PER_FILE]);
}
