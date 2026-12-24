/**
 * channel-upkeep.ts — two things a person asks of our own channels, by hand:
 * put the English Telegram group's description up to date, and delete posts of
 * ours that were wrong (the obituary sent as narco news, 20 Dec 2026).
 *
 * Only our own: a Bluesky URL must be of the account the password opens, and a
 * Telegram URL of the chat the secret names, asked to Telegram itself
 * (getChat), so a wrong secret or a pasted URL of somebody else deletes
 * nothing. Used by scripts/delete-own-posts.ts and scripts/channel-description.ts.
 */
export type PostRef =
  | { platform: 'bluesky'; account: string; rkey: string; url: string }
  | { platform: 'telegram'; account: string; messageId: number; url: string };

/** What a line of the list points at, or null. */
export function parsePostUrl(raw: string): PostRef | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const p = u.pathname.split('/').filter(Boolean);
  if (u.hostname === 'bsky.app' && p[0] === 'profile' && p[2] === 'post' && p[1] && /^[a-z0-9]+$/.test(p[3] ?? '') && p.length === 4) {
    return { platform: 'bluesky', account: p[1].toLowerCase(), rkey: p[3], url: raw.trim() };
  }
  if (u.hostname === 't.me' && p.length === 2 && /^\w{4,}$/.test(p[0]) && /^\d+$/.test(p[1])) {
    return { platform: 'telegram', account: p[0].toLowerCase(), messageId: Number(p[1]), url: raw.trim() };
  }
  return null;
}

/** The URLs of a dispatch input: one per line, or apart by spaces or commas. */
export function parsePostList(input: string): { refs: PostRef[]; bad: string[] } {
  const refs: PostRef[] = [];
  const bad: string[] = [];
  for (const raw of new Set(input.split(/[\s,]+/).filter(Boolean))) {
    const r = parsePostUrl(raw);
    if (r) refs.push(r);
    else bad.push(raw);
  }
  return { refs, bad };
}

export interface PostResult { url: string; status: 'deleted' | 'corrected' | 'would-delete' | 'already-gone' | 'refused' | 'failed'; detail: string }

type Fetch = typeof fetch;

export async function telegramCall(token: string, method: string, body: Record<string, unknown>, fetchFn: Fetch = fetch): Promise<unknown> {
  const res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json().catch(() => null) as { ok?: boolean; result?: unknown; description?: string } | null;
  // The error never carries the token.
  if (!res.ok || json?.ok !== true) throw new Error(`${method}: HTTP ${res.status}${json?.description ? ` ${json.description}` : ''}`);
  return json.result;
}

/** What a wrong message says when Telegram no longer lets it be deleted (after 48 hours). */
export const withdrawnText = (account: string): string => account.endsWith('_es')
  ? 'Retirada: esta alerta automática era un error (iba al tema equivocado). Qué corregimos: https://watchboard.dev/es/corrections/'
  : 'Withdrawn: this automated alert was a mistake (wrong topic or language). What we corrected: https://watchboard.dev/corrections/';

export async function deleteTelegramPost(
  ref: Extract<PostRef, { platform: 'telegram' }>,
  opts: { token: string; chatIds: readonly string[]; dryRun: boolean; fetchFn?: Fetch },
): Promise<PostResult> {
  const out = (status: PostResult['status'], detail: string): PostResult => ({ url: ref.url, status, detail });
  try {
    let chatId: string | null = null;
    for (const id of opts.chatIds) {
      const chat = await telegramCall(opts.token, 'getChat', { chat_id: id }, opts.fetchFn) as { username?: string };
      if (chat.username?.toLowerCase() === ref.account) { chatId = id; break; }
    }
    if (!chatId) return out('refused', `@${ref.account} is none of our channels`);
    if (opts.dryRun) return out('would-delete', `message ${ref.messageId} of @${ref.account}`);
    const message = { chat_id: chatId, message_id: ref.messageId };
    try {
      await telegramCall(opts.token, 'deleteMessage', message, opts.fetchFn);
    } catch (err) {
      if (!/can't be deleted/i.test(String(err))) throw err;
      await telegramCall(opts.token, 'editMessageText', { ...message, text: withdrawnText(ref.account), link_preview_options: { is_disabled: true } }, opts.fetchFn);
      return out('corrected', `too old to delete: message ${ref.messageId} of @${ref.account} now says it was withdrawn`);
    }
    return out('deleted', `message ${ref.messageId} of @${ref.account}`);
  } catch (err) {
    const msg = String(err instanceof Error ? err.message : err);
    return /message to delete not found/i.test(msg) ? out('already-gone', msg) : out('failed', msg);
  }
}

/** The part of a Bluesky session a deletion needs. */
export interface DeleteClient {
  did: string;
  handle: string;
  /** The post's text; rejects when it does not exist. */
  read(rkey: string): Promise<string>;
  remove(rkey: string): Promise<void>;
}

export async function deleteBlueskyPost(
  ref: Extract<PostRef, { platform: 'bluesky' }>, client: DeleteClient | null, dryRun: boolean,
): Promise<PostResult> {
  const out = (status: PostResult['status'], detail: string): PostResult => ({ url: ref.url, status, detail });
  if (!client || ![client.handle.toLowerCase(), client.did].includes(ref.account)) return out('refused', `@${ref.account} is none of our accounts`);
  let text: string;
  try { text = (await client.read(ref.rkey)).replace(/\s+/g, ' ').slice(0, 100); } catch { return out('already-gone', 'no such post'); }
  if (dryRun) return out('would-delete', text);
  try { await client.remove(ref.rkey); } catch (err) { return out('failed', String(err instanceof Error ? err.message : err)); }
  // deleteRecord answers 200 for a record that never was: look again.
  try { await client.read(ref.rkey); return out('failed', 'the post is still there'); } catch { return out('deleted', text); }
}

export const TELEGRAM_DESCRIPTION_MAX = 255;

export async function setTelegramDescription(
  opts: { token: string; chatId: string; text: string; dryRun: boolean; fetchFn?: Fetch },
): Promise<{ status: 'unchanged' | 'would-set' | 'set'; before: string }> {
  if (opts.text.length > TELEGRAM_DESCRIPTION_MAX) throw new Error(`${opts.text.length} characters, Telegram allows ${TELEGRAM_DESCRIPTION_MAX}`);
  const read = async () => ((await telegramCall(opts.token, 'getChat', { chat_id: opts.chatId }, opts.fetchFn)) as { description?: string }).description ?? '';
  const before = await read();
  if (before === opts.text) return { status: 'unchanged', before };
  if (opts.dryRun) return { status: 'would-set', before };
  await telegramCall(opts.token, 'setChatDescription', { chat_id: opts.chatId, description: opts.text }, opts.fetchFn);
  if ((await read()) !== opts.text) throw new Error('Telegram accepted the description and still shows another');
  return { status: 'set', before };
}
