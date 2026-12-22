/**
 * The daily edition's push notice (plan 4.3): one a day, only to readers who
 * chose it, as soon as the site serves today's edition.
 *
 * It runs on the 15-minute cron. The day's progress is written before each
 * batch goes out, so a run that dies half way can cost a reader their notice
 * but never send it twice. Batches, because a Worker on the free plan may make
 * 50 requests per run and the topics' alerts share them.
 */
import type { Env } from '../index';
import { EDITION_CATEGORIES, EDITION_NOTICE_PATH, type EditionNotice, type EditionNoticeFile } from '../../src/lib/edition-alerts';
import { deleteSubscription, editionIndex, indexKeyFor, indexNames, isAllowedPushEndpoint, removeFromIndexes, type FetchLike, type StoredSub } from '../lib/push-subs';
import { sendPushNotification } from '../web-push';

const SITE = 'https://watchboard.dev';
export const EDITION_NOTICE_URL = `${SITE}${EDITION_NOTICE_PATH}`;
export const EDITION_STATE_KEY = 'push:edition';
/** Readers notified per run: 25 every 15 minutes is 1,150 between noon UTC and midnight. */
export const EDITION_BATCH = 25;

type Lang = keyof typeof EDITION_CATEGORIES;
const LANGS = Object.keys(EDITION_CATEGORIES) as Lang[];

export interface EditionState {
  date: string;
  /** Readers of each language already handled today, as positions in their index. */
  done: Record<Lang, number>;
  complete: boolean;
}

const isNotice = (n: unknown): n is EditionNotice => {
  const x = n as Partial<EditionNotice> | null;
  return !!x && typeof x.title === 'string' && x.title !== '' && typeof x.body === 'string' && typeof x.url === 'string' && x.url.startsWith(`${SITE}/`);
};

export interface EditionRun { sent: number; failed: number; why?: 'done' | 'nobody' | 'not-out' | 'unreadable' }

export async function sendEdition(
  env: Env,
  deps: { fetch: FetchLike; now: () => number } = { fetch: (input, init) => fetch(input, init), now: () => Date.now() },
): Promise<EditionRun> {
  const kv = env.PUSH_SUBSCRIPTIONS;
  const today = new Date(deps.now()).toISOString().slice(0, 10);
  const saved = (await kv.get(EDITION_STATE_KEY, 'json')) as EditionState | null;
  if (saved?.date === today && saved.complete) return { sent: 0, failed: 0, why: 'done' };

  const lists = {} as Record<Lang, string[]>;
  for (const l of LANGS) lists[l] = ((await kv.get(indexKeyFor(editionIndex(EDITION_CATEGORIES[l])), 'json')) as string[] | null) ?? [];
  if (LANGS.every((l) => lists[l].length === 0)) return { sent: 0, failed: 0, why: 'nobody' };

  const res = await deps.fetch(EDITION_NOTICE_URL, { headers: { 'User-Agent': 'Watchboard-Push/1.0' }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) return { sent: 0, failed: 0, why: 'unreadable' };
  const file = (await res.json()) as EditionNoticeFile | null;
  // Yesterday's edition is not news: with none today, nobody hears anything.
  if (!file || file.date !== today) return { sent: 0, failed: 0, why: 'not-out' };
  if (!isNotice(file.en) || !isNotice(file.es)) return { sent: 0, failed: 0, why: 'unreadable' };

  const state: EditionState = saved?.date === today ? saved : { date: today, done: { en: 0, es: 0 }, complete: false };
  const batch: { lang: Lang; subKey: string }[] = [];
  for (const lang of LANGS) {
    for (const subKey of lists[lang].slice(state.done[lang], state.done[lang] + EDITION_BATCH - batch.length)) {
      batch.push({ lang, subKey });
    }
    state.done[lang] = Math.min(lists[lang].length, state.done[lang] + batch.filter((b) => b.lang === lang).length);
  }
  state.complete = LANGS.every((l) => state.done[l] >= lists[l].length);
  await kv.put(EDITION_STATE_KEY, JSON.stringify(state));

  const vapid = { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT };
  let sent = 0;
  let failed = 0;
  const gone: { lang: Lang; subKey: string; sub: StoredSub | null }[] = [];
  await Promise.all(batch.map(async ({ lang, subKey }) => {
    const sub = (await kv.get(subKey, 'json')) as StoredSub | null;
    if (!sub || !isAllowedPushEndpoint(sub.endpoint)) { gone.push({ lang, subKey, sub }); return; }
    const n = file[lang];
    try {
      const r = await sendPushNotification(
        { endpoint: sub.endpoint, keys: sub.keys },
        JSON.stringify({ title: n.title, body: n.body, url: n.url, image: n.image, icon: '/icons/icon-192.png', tag: `edition-${file.date}` }),
        vapid,
      );
      if (r.success) sent += 1;
      else if (r.gone) gone.push({ lang, subKey, sub });
      else failed += 1;
    } catch (err) {
      failed += 1;
      console.error(`[edition] push failed for ${subKey}:`, err);
    }
  }));

  // Sequential: two of them may share an index entry.
  for (const g of gone) {
    if (g.sub) await deleteSubscription(kv, g.subKey, indexNames(g.sub));
    else await removeFromIndexes(kv, g.subKey, [editionIndex(EDITION_CATEGORIES[g.lang])]);
    state.done[g.lang] -= 1;
  }
  // Those who left moved the rest up: the next batch starts where this one ended.
  if (gone.length && !state.complete) await kv.put(EDITION_STATE_KEY, JSON.stringify(state));
  return { sent, failed };
}

/** For GET /health: today's or the last notice, and how many readers it had. */
export async function editionStatus(env: Pick<Env, 'PUSH_SUBSCRIPTIONS'>): Promise<EditionState | null> {
  return ((await env.PUSH_SUBSCRIPTIONS.get(EDITION_STATE_KEY, 'json')) as EditionState | null) ?? null;
}
