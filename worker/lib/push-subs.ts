/**
 * Validation and KV bookkeeping shared by the push routes (subscribe,
 * preferences, unsubscribe) and the cron fan-out. Security audit 2026-12-19,
 * step 12a: before this, POST /subscribe stored any `endpoint` (so the cron
 * POSTed to any URL someone registered), any number of arbitrary tracker
 * strings (each one a KV key), and stale-subscription cleanup left the
 * `tracker-subs:` index entries behind.
 *
 * KV layout (PUSH_SUBSCRIPTIONS):
 *   sub:<sha256(endpoint)>     { endpoint, keys, trackers, categories, … }
 *   tracker-subs:<slug>        [subKey, …]  — reverse index read by the cron
 *   edition-subs:<category>    [subKey, …]  — the same for the daily edition's notice
 *                              (`edition-en`, `edition-es`), which belongs to no tracker
 *   push:known-slugs           { fetchedAt, slugs } — 1 h cache of the site's
 *                              tracker directory
 */

import type { KVNamespace } from '@cloudflare/workers-types';
import { sha256Hex } from './rate-limit';
import { editionCategoriesOf } from '../../src/lib/edition-alerts';

/**
 * Hosts of the browsers' push services. A subscription endpoint must be an
 * https URL on one of these (exact host, or a subdomain for the `.`-prefixed
 * entries): Chrome/Edge-Chromium/Opera/Samsung (FCM), Firefox (Mozilla
 * autopush), Safari (Apple), legacy Edge (WNS).
 */
export const PUSH_ENDPOINT_HOSTS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
  '.push.apple.com',
  '.notify.windows.com',
] as const;

export function isAllowedPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_ENDPOINT_HOSTS.some((h) => (h.startsWith('.') ? host.endsWith(h) && host.length > h.length : host === h));
}

/** Same shape as tracker directory names (kebab-case). */
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
/** A person, group or place followed by itself (src/lib/follows.ts `isName`). */
export const NAME_RE = /^Q\d{1,12}$/;
/** Each costs a KV write, and no directory says which exist. */
export const MAX_NAMES_PER_SUB = 40;
const CATEGORY_RE = /^[a-z][a-z0-9-]{0,23}$/;
const KEY_RE = /^[A-Za-z0-9_-]+={0,2}$/;

/**
 * Hard cap on trackers per subscription. Above the size of the directory
 * (139 on 2026-12-19) because the picker's "Select all" sends every tracker;
 * the real bound is that every slug must exist on the site.
 */
export const MAX_TRACKERS_PER_SUB = 200;
export const MAX_CATEGORIES = 8;
export const DEFAULT_CATEGORIES = ['breaking', 'daily'];
/** A subscribe/preferences body is a few hundred bytes plus ~30 per slug. */
export const PUSH_BODY_MAX_BYTES = 8 * 1024;

export interface StoredSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  trackers: string[];
  categories: string[];
  createdAt?: string;
  lastPushAt?: string | null;
}

export function subKeyFor(endpointHash: string): string {
  return `sub:${endpointHash}`;
}

export async function subKeyForEndpoint(endpoint: string): Promise<string> {
  return subKeyFor(await sha256Hex(endpoint));
}

export function isValidKeys(keys: unknown): keys is { p256dh: string; auth: string } {
  if (!keys || typeof keys !== 'object') return false;
  const k = keys as Record<string, unknown>;
  return typeof k.p256dh === 'string' && k.p256dh.length >= 16 && k.p256dh.length <= 256 && KEY_RE.test(k.p256dh)
    && typeof k.auth === 'string' && k.auth.length >= 8 && k.auth.length <= 64 && KEY_RE.test(k.auth);
}

export type ListCheck = { ok: true; value: string[] } | { ok: false; error: string };

/** Unique, well-formed slugs, at most MAX_TRACKERS_PER_SUB. Who asks for the daily edition may follow none. */
export function checkTrackerList(raw: unknown, categories: readonly string[] = []): ListCheck {
  if (!Array.isArray(raw) || (raw.length === 0 && editionCategoriesOf(categories).length === 0)) return { ok: false, error: 'At least one tracker required' };
  if (raw.length > MAX_TRACKERS_PER_SUB) return { ok: false, error: `At most ${MAX_TRACKERS_PER_SUB} trackers` };
  const out = new Set<string>();
  for (const s of raw) {
    if (typeof s !== 'string' || !(SLUG_RE.test(s) || NAME_RE.test(s))) return { ok: false, error: 'Invalid tracker slug' };
    out.add(s);
  }
  if ([...out].filter((s) => NAME_RE.test(s)).length > MAX_NAMES_PER_SUB) return { ok: false, error: `At most ${MAX_NAMES_PER_SUB} names` };
  return { ok: true, value: [...out] };
}

export function checkCategories(raw: unknown): ListCheck {
  if (raw === undefined) return { ok: true, value: DEFAULT_CATEGORIES };
  if (!Array.isArray(raw) || raw.length > MAX_CATEGORIES) return { ok: false, error: 'Invalid categories' };
  const out = new Set<string>();
  for (const c of raw) {
    if (typeof c !== 'string' || !CATEGORY_RE.test(c)) return { ok: false, error: 'Invalid categories' };
    out.add(c);
  }
  return { ok: true, value: [...out] };
}

// ── Tracker directory (which slugs exist) ──

export const KNOWN_SLUGS_KEY = 'push:known-slugs';
export const KNOWN_SLUGS_TTL_SECONDS = 3600;
export const TRACKER_DIRECTORY_URL = 'https://watchboard.dev/api/v1/trackers.json';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * The site's tracker slugs, from KV (≤ 1 h old) or the public directory.
 * Null when neither is available: callers then fall back to the slug regex
 * alone rather than refusing every subscription while the site is down.
 */
export async function knownTrackerSlugs(kv: KVNamespace, fetchImpl: FetchLike): Promise<Set<string> | null> {
  const cached = (await kv.get(KNOWN_SLUGS_KEY, 'json').catch(() => null)) as { slugs?: unknown } | null;
  if (cached && Array.isArray(cached.slugs) && cached.slugs.length > 0) {
    return new Set(cached.slugs.filter((s): s is string => typeof s === 'string'));
  }
  try {
    const res = await fetchImpl(TRACKER_DIRECTORY_URL, {
      headers: { 'User-Agent': 'Watchboard-Push/1.0' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { trackers?: Array<{ slug?: unknown }> };
    const slugs = (data.trackers ?? [])
      .map((t) => t?.slug)
      .filter((s): s is string => typeof s === 'string' && SLUG_RE.test(s));
    if (slugs.length === 0) throw new Error('directory has no trackers');
    await kv.put(KNOWN_SLUGS_KEY, JSON.stringify({ fetchedAt: new Date().toISOString(), slugs }), {
      expirationTtl: KNOWN_SLUGS_TTL_SECONDS,
    });
    return new Set(slugs);
  } catch (err) {
    console.warn('[push] tracker directory unavailable, checking slug shape only:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Splits requested slugs into those that exist and those that do not. */
export function filterKnown(slugs: string[], known: Set<string> | null): { kept: string[]; ignored: string[] } {
  if (!known) return { kept: slugs, ignored: [] };
  const kept: string[] = [];
  const ignored: string[] = [];
  for (const s of slugs) (known.has(s) || NAME_RE.test(s) ? kept : ignored).push(s);
  return { kept, ignored };
}

// ── Reverse index ──

/** Every index a subscription stands in: its trackers and, if it asked for it, the daily edition. */
export function indexNames(sub: { trackers?: unknown; categories?: unknown }): string[] {
  const list = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []);
  return [...list(sub.trackers), ...editionCategoriesOf(list(sub.categories)).map(editionIndex)];
}

/** Name of an edition's index. No tracker slug holds "@", so the two families never meet. */
export const editionIndex = (category: string): string => `@${category}`;

export function indexKeyFor(name: string): string {
  return name.startsWith('@') ? `edition-subs:${name.slice(1)}` : `tracker-subs:${name}`;
}

export async function addToIndexes(kv: KVNamespace, subKey: string, names: Iterable<string>): Promise<void> {
  for (const name of names) {
    const indexKey = indexKeyFor(name);
    const existing = (await kv.get(indexKey, 'json')) as string[] | null;
    if (existing?.includes(subKey)) continue;
    await kv.put(indexKey, JSON.stringify([...(existing ?? []), subKey]));
  }
}

export async function removeFromIndexes(kv: KVNamespace, subKey: string, names: Iterable<string>): Promise<void> {
  for (const name of names) {
    const indexKey = indexKeyFor(name);
    const existing = (await kv.get(indexKey, 'json')) as string[] | null;
    if (!existing?.includes(subKey)) continue;
    const updated = existing.filter((s) => s !== subKey);
    if (updated.length > 0) await kv.put(indexKey, JSON.stringify(updated));
    else await kv.delete(indexKey);
  }
}

/** Deletes a subscription and every index entry that points at it. */
export async function deleteSubscription(kv: KVNamespace, subKey: string, names?: string[]): Promise<void> {
  await removeFromIndexes(kv, subKey, names ?? indexNames((await kv.get(subKey, 'json') as Partial<StoredSub> | null) ?? {}));
  await kv.delete(subKey);
}
