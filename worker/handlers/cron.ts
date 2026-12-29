/**
 * The topics' browser alerts, on the 15-minute cron.
 *
 * Two things a reader can ask of a topic, and where each comes from:
 *
 *   - "Urgent news" (`breaking`): what telegram-notify.yml sent to the English
 *     Telegram channel as a new message, from push-notices.json on the public
 *     branch state/telegram (scripts/lib/push-notices.ts). News written into a
 *     message already there is in no notice, so it alerts nobody here either.
 *   - "Every update" (`daily`): the new items of the site's feed, one alert per
 *     topic and run, however many there are.
 *
 * Until 25 Dec 2026 both came from the feed's <category>, and three things
 * kept alerts from arriving. The feed called every item "event" from 24 Dec
 * (#825), which is neither of the two, so no topic alert went to anybody.
 * Before that, each new item cost a request for its picture ahead of the first
 * alert, and a Worker on the free plan may make 50 requests a run: after the
 * nightly update, with 50 new items, nothing was left to send with, and the
 * items were already marked as seen. And of a feed of up to 500 items only 200
 * were remembered as seen, so the rest were new again every 15 minutes.
 *
 * Now a run makes at most PUSH_BATCH sends, what does not fit waits in KV, and
 * the queue is saved without the batch before it goes out: a run that dies can
 * cost a reader an alert, never send it twice. GET /health says how the last
 * sends went.
 */
import type { Env } from '../index';
import { sendPushNotification } from '../web-push';
import { NAME_RE, deleteSubscription, indexKeyFor, indexNames, isAllowedPushEndpoint, type FetchLike, type StoredSub } from '../lib/push-subs';

const SITE = 'https://watchboard.dev';
export const FEED_URL = `${SITE}/rss.xml`;
export const NOTICES_URL = 'https://raw.githubusercontent.com/ArtemioPadilla/watchboard/state/telegram/push-notices.json';
export const TOPICS_STATE_KEY = 'push:topics';
export const TOPICS_STATUS_KEY = 'push:topics-status';
/** Guids the cron remembered before 25 Dec 2026. */
const LEGACY_SEEN_KEY = 'last-seen-guids';

/** Sends per run: 50 requests, less the edition's 26, the dispatches and the two reads here. */
export const PUSH_BATCH = 16;
/** A notice older than this is not urgent any more; the first run after a pause stays quiet about it. */
export const URGENT_MAX_AGE_HOURS = 6;
/** Feed items older than this are not announced; the feed is newest first, so reading stops there. */
export const UPDATE_MAX_AGE_HOURS = 12;
/** More than a full feed (500) and a day of notices. */
const SEEN_MAX = 900;
const QUEUE_MAX = 600;

export type TopicCategory = 'breaking' | 'daily';
interface Payload { title: string; body: string; url: string; image: string; icon: string; tag: string }
interface Alert { category: TopicCategory; tracker: string; payload: Payload }
interface Delivery { subKey: string; alert: number }
export interface TopicsState {
  seen: string[];
  feedEtag?: string;
  noticesEtag?: string;
  /** Alerts that still have readers waiting, and those readers. */
  alerts: Alert[];
  queue: Delivery[];
}
/** The last run that sent something, for GET /health. */
export interface TopicsStatus {
  at: string;
  sent: Record<TopicCategory, number>;
  failed: number;
  gone: number;
  waiting: number;
  /** Status and push service of the last refusal ("403 web.push.apple.com"). */
  lastFailure?: string;
}

export interface CronDeps { fetch: FetchLike; now: () => number }
const DEFAULT_DEPS: CronDeps = { fetch: (input, init) => fetch(input, init), now: () => Date.now() };

interface Notice { id: string; at: string; trackers: string[]; /** Names followed by themselves: Wikidata ids. */ names?: string[]; guids?: string[]; title: string; body: string; url: string; image?: string }
export interface FeedItem { title: string; link: string; guid: string; description: string; pubDate: number; image?: string }

export function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    // Last, or "&amp;lt;" would lose a level more than it was given.
    .replace(/&amp;/g, '&');
}

const photo = (url: unknown): string | undefined => (typeof url === 'string' && url.startsWith('https://') ? url : undefined);

/** The feed's items newer than `since`. It is sorted newest first: the rest is not even parsed (10 ms of CPU a run). */
export function recentItems(xml: string, since: number): FeedItem[] {
  const out: FeedItem[] = [];
  let at = 0;
  for (;;) {
    const from = xml.indexOf('<item>', at);
    if (from < 0) return out;
    const to = xml.indexOf('</item>', from);
    if (to < 0) return out;
    const item = xml.slice(from + 6, to);
    at = to + 7;
    const get = (tag: string) => {
      const a = item.indexOf(`<${tag}`);
      const b = a < 0 ? -1 : item.indexOf('>', a);
      const c = b < 0 ? -1 : item.indexOf(`</${tag}>`, b);
      return c < 0 ? '' : decodeXmlEntities(item.slice(b + 1, c).trim());
    };
    const pubDate = Date.parse(get('pubDate'));
    if (!Number.isFinite(pubDate)) continue;
    if (pubDate < since) return out;
    out.push({ title: get('title'), link: get('link'), guid: get('guid'), description: get('description'), pubDate, image: photo(decodeXmlEntities(/<media:content[^>]* url="([^"]+)"/.exec(item)?.[1] ?? '')) });
  }
}

const slugOf = (link: string): string | null => /^https:\/\/watchboard\.dev\/([a-z0-9-]+)\//.exec(link)?.[1] ?? null;
const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, s.lastIndexOf(' ', max - 1) > max / 2 ? s.lastIndexOf(' ', max - 1) : max - 1)}…`);
/** The photo of the news it tells, never another event's; the topic's card when it has none. The build and telegram-channel.ts pick it (alertPicture), so no request is spent here. */
const base = (tracker: string, image?: string) => ({ icon: '/icons/icon-192.png', image: photo(image) ?? `${SITE}/og/${tracker}.png` });

function urgentAlert(n: Notice, tracker: string, card = tracker): Alert {
  // One tag per story: a reader who follows two of its topics sees it once.
  return { category: 'breaking', tracker, payload: { title: `⚡ ${n.title}`, body: cut(n.body, 200), url: n.url, tag: n.id, ...base(card, n.image) } };
}

function updatesAlert(tracker: string, items: readonly FeedItem[]): Alert {
  const [first, ...rest] = items;
  const more = rest.map((i) => i.title).join(' · ');
  return {
    category: 'daily', tracker,
    payload: {
      title: first.title,
      body: rest.length ? cut(`+${rest.length}: ${more}`, 200) : cut(first.description, 200),
      url: rest.length ? `${SITE}/${tracker}/` : first.link,
      tag: `${tracker}-updates`, ...base(tracker, first.image),
    },
  };
}

const isNotice = (n: unknown): n is Notice => {
  const x = n as Partial<Notice> | null;
  return !!x && typeof x.id === 'string' && typeof x.at === 'string' && Array.isArray(x.trackers) && x.trackers.every((t) => typeof t === 'string')
    && typeof x.title === 'string' && x.title !== '' && typeof x.body === 'string' && typeof x.url === 'string' && x.url.startsWith(`${SITE}/`);
};

/** The body when it changed since `etag`; null when it did not, or could not be read (logged). */
async function changed(deps: CronDeps, url: string, etag: string | undefined): Promise<{ text: string; etag?: string } | null> {
  try {
    const res = await deps.fetch(url, {
      headers: { 'User-Agent': 'Watchboard-Push/1.0', ...(etag ? { 'If-None-Match': etag } : {}) },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 304) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const next = res.headers.get('etag') ?? undefined;
    if (next && next === etag) return null;
    return { text: await res.text(), etag: next };
  } catch (err) {
    console.warn(`[topics] ${url} not read:`, err instanceof Error ? err.message : err);
    return null;
  }
}

export async function handleCron(env: Env, deps: CronDeps = DEFAULT_DEPS): Promise<Response> {
  const kv = env.PUSH_SUBSCRIPTIONS;
  const now = deps.now();
  const saved = (await kv.get(TOPICS_STATE_KEY, 'json')) as TopicsState | null;
  const legacy = saved ? null : ((await kv.get(LEGACY_SEEN_KEY, 'json')) as string[] | null);
  const state: TopicsState = saved ?? { seen: legacy ?? [], alerts: [], queue: [] };
  const seen = new Set(state.seen);
  const fresh: string[] = [];
  const see = (id: string): boolean => { if (seen.has(id)) return false; seen.add(id); fresh.push(id); return true; };
  const alerts: Alert[] = [];

  const [notices, feed] = await Promise.all([changed(deps, NOTICES_URL, state.noticesEtag), changed(deps, FEED_URL, state.feedEtag)]);

  // Urgent first: its events are then seen when the feed brings them.
  if (notices) {
    let list: unknown = null;
    try { list = (JSON.parse(notices.text) as { notices?: unknown }).notices; } catch { /* a truncated file: read again next run */ }
    if (Array.isArray(list)) {
      state.noticesEtag = notices.etag;
      for (const n of list.filter(isNotice)) {
        const urgent = now - Date.parse(n.at) <= URGENT_MAX_AGE_HOURS * 3_600_000;
        for (const g of n.guids ?? []) see(g);
        for (const t of n.trackers) if (see(`${n.id}|${t}`) && urgent) alerts.push(urgentAlert(n, t));
        // A name has no card: the picture of the topic that told it.
        for (const q of (n.names ?? []).filter((x) => NAME_RE.test(x))) if (see(`${n.id}|${q}`) && urgent) alerts.push(urgentAlert(n, q, n.trackers[0]));
      }
    }
  }
  if (feed) {
    state.feedEtag = feed.etag;
    const byTopic = new Map<string, FeedItem[]>();
    for (const item of recentItems(feed.text, now - UPDATE_MAX_AGE_HOURS * 3_600_000)) {
      const slug = slugOf(item.link);
      if (!slug || !item.guid || !see(item.guid)) continue;
      byTopic.set(slug, [...(byTopic.get(slug) ?? []), item]);
    }
    for (const [slug, items] of byTopic) alerts.push(updatesAlert(slug, items));
  }

  // Who waits for each. The index has no categories: that is checked at the send.
  // A reader of two topics of one story, or of its topic and a name in it, is told once.
  const told = new Set<string>();
  for (const alert of alerts) {
    const readers = (((await kv.get(indexKeyFor(alert.tracker), 'json')) as string[] | null) ?? []).filter((r) => alert.category !== 'breaking' || !told.has(`${alert.payload.tag}|${r}`));
    if (!readers.length) continue;
    if (alert.category === 'breaking') for (const r of readers) told.add(`${alert.payload.tag}|${r}`);
    const at = state.alerts.push(alert) - 1;
    for (const subKey of readers) state.queue.push({ subKey, alert: at });
  }
  if (state.queue.length > QUEUE_MAX) {
    console.warn(`[topics] ${state.queue.length - QUEUE_MAX} alert(s) dropped: the queue holds ${QUEUE_MAX}`);
    state.queue = state.queue.slice(-QUEUE_MAX);
  }

  // The batch: readers who did not ask for that kind take no place in it.
  const batch: { subKey: string; sub: StoredSub; alert: Alert }[] = [];
  const toDelete = new Map<string, string[] | undefined>();
  const subs = new Map<string, StoredSub | null>();
  let taken = 0;
  for (const d of state.queue) {
    if (batch.length >= PUSH_BATCH) break;
    taken += 1;
    const alert = state.alerts[d.alert];
    if (!alert || toDelete.has(d.subKey)) continue;
    if (!subs.has(d.subKey)) subs.set(d.subKey, (await kv.get(d.subKey, 'json')) as StoredSub | null);
    const sub = subs.get(d.subKey) ?? null;
    // An index entry left behind, or an endpoint stored before they were checked: never POSTed to.
    if (!sub) { toDelete.set(d.subKey, [alert.tracker]); continue; }
    if (!isAllowedPushEndpoint(sub.endpoint)) { toDelete.set(d.subKey, indexNames(sub)); continue; }
    if (!sub.categories?.includes(alert.category)) continue;
    batch.push({ subKey: d.subKey, sub, alert });
  }
  const queue = state.queue.slice(taken);
  const kept = [...new Set(queue.map((d) => d.alert))].sort((a, b) => a - b);
  const next: TopicsState = {
    ...state,
    seen: [...fresh, ...state.seen].slice(0, SEEN_MAX),
    alerts: kept.map((i) => state.alerts[i]),
    queue: queue.map((d) => ({ subKey: d.subKey, alert: kept.indexOf(d.alert) })),
  };
  // Written only when it says something new: the free plan has 1,000 KV writes a day.
  if (JSON.stringify(next) !== JSON.stringify(saved)) await kv.put(TOPICS_STATE_KEY, JSON.stringify(next));

  const sent: Record<TopicCategory, number> = { breaking: 0, daily: 0 };
  let failed = 0;
  let lastFailure: string | undefined;
  const vapid = { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT };
  await Promise.all(batch.map(async ({ subKey, sub, alert }) => {
    const host = new URL(sub.endpoint).host;
    try {
      const r = await sendPushNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(alert.payload), vapid,
        alert.category === 'breaking' ? URGENT_MAX_AGE_HOURS * 3600 : 86_400, alert.category === 'breaking' ? 'high' : 'normal');
      if (r.success) sent[alert.category] += 1;
      else if (r.gone) toDelete.set(subKey, indexNames(sub));
      else { failed += 1; lastFailure = `${r.status} ${host}`; }
    } catch (err) {
      failed += 1;
      lastFailure = `${err instanceof Error ? err.message.slice(0, 80) : 'error'} ${host}`;
      console.error(`[topics] push failed for ${subKey}:`, err);
    }
  }));
  // One after another: two of them may share an index entry.
  for (const [subKey, names] of toDelete) await deleteSubscription(kv, subKey, names);

  if (batch.length) {
    const status: TopicsStatus = {
      at: new Date(now).toISOString(), sent, failed, gone: toDelete.size, waiting: next.queue.length, ...(lastFailure ? { lastFailure } : {}),
    };
    await kv.put(TOPICS_STATUS_KEY, JSON.stringify(status));
  }
  return Response.json({ ok: true, alerts: alerts.length, pushed: sent.breaking + sent.daily, failed, waiting: next.queue.length, cleaned: toDelete.size });
}

/** For GET /health: how the last sends went. */
export async function topicsStatus(env: Pick<Env, 'PUSH_SUBSCRIPTIONS'>): Promise<TopicsStatus | null> {
  return ((await env.PUSH_SUBSCRIPTIONS.get(TOPICS_STATUS_KEY, 'json')) as TopicsStatus | null) ?? null;
}
