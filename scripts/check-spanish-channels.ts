#!/usr/bin/env tsx
/**
 * check-spanish-channels.ts — read-only check of the SEPARATE Spanish
 * channels (scripts/lib/spanish-channels.ts). Sends nothing.
 *
 *   Telegram: getMe, then getChatMember for the bot in TELEGRAM_CHANNEL_ID_ES:
 *             the bot must be an administrator that can post messages.
 *   Bluesky:  com.atproto.server.createSession with BLUESKY_HANDLE_ES /
 *             BLUESKY_PASSWORD_ES (a login, no post).
 *   Routing:  the Spanish ids must differ from the English ones and the ops chat.
 *
 * Neither configured: a warning, exit 0 (nothing to check yet). Anything
 * configured and broken: exit 1. Run by credential-canary.yml (daily and on
 * dispatch) and by hand:
 *
 *   TELEGRAM_BOT_TOKEN=… TELEGRAM_CHANNEL_ID_ES=… BLUESKY_HANDLE_ES=… BLUESKY_PASSWORD_ES=… \
 *     npx tsx scripts/check-spanish-channels.ts
 */
import { pathToFileURL } from 'node:url';
import { RUNBOOK, spanishBlueskyProblem, spanishChannels, spanishTelegramProblem } from './lib/spanish-channels.js';

type Env = Record<string, string | undefined>;
export interface CheckResult { channel: 'telegram' | 'bluesky'; status: 'ok' | 'missing' | 'broken'; detail: string }

export async function checkSpanishChannels(env: Env, fetchFn: typeof fetch = fetch): Promise<CheckResult[]> {
  const ch = spanishChannels(env);
  const out: CheckResult[] = [];

  if (!ch.telegramChatId) {
    out.push({ channel: 'telegram', status: 'missing', detail: 'TELEGRAM_CHANNEL_ID_ES not set' });
  } else if (spanishTelegramProblem(env)) {
    out.push({ channel: 'telegram', status: 'broken', detail: spanishTelegramProblem(env)! });
  } else if (!env.TELEGRAM_BOT_TOKEN) {
    out.push({ channel: 'telegram', status: 'broken', detail: 'TELEGRAM_BOT_TOKEN not set' });
  } else {
    try {
      const api = (m: string, q = '') => fetchFn(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${m}${q}`, { signal: AbortSignal.timeout(15_000) })
        .then((r) => r.json() as Promise<{ ok?: boolean; result?: Record<string, unknown>; description?: string }>);
      const me = await api('getMe');
      const botId = me.ok ? (me.result?.id as number | undefined) : undefined;
      if (!botId) {
        out.push({ channel: 'telegram', status: 'broken', detail: `getMe failed: ${me.description ?? 'no bot id'}` });
      } else {
        const m = await api('getChatMember', `?chat_id=${encodeURIComponent(ch.telegramChatId)}&user_id=${botId}`);
        const status = m.result?.status;
        const canPost = status === 'creator' || (status === 'administrator' && m.result?.can_post_messages !== false);
        out.push(m.ok && canPost
          ? { channel: 'telegram', status: 'ok', detail: `bot is ${status} of the Spanish channel` }
          : { channel: 'telegram', status: 'broken', detail: m.ok ? `bot is "${status}" there, not an administrator that can post` : `getChatMember failed: ${m.description ?? 'unknown'}` });
      }
    } catch (err) {
      out.push({ channel: 'telegram', status: 'broken', detail: `Telegram unreachable: ${(err as Error).message}` });
    }
  }

  if (!ch.bluesky) {
    out.push({ channel: 'bluesky', status: 'missing', detail: 'BLUESKY_HANDLE_ES/BLUESKY_PASSWORD_ES not set' });
  } else if (spanishBlueskyProblem(env)) {
    out.push({ channel: 'bluesky', status: 'broken', detail: spanishBlueskyProblem(env)! });
  } else {
    try {
      const res = await fetchFn('https://bsky.social/xrpc/com.atproto.server.createSession', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: ch.bluesky.handle, password: ch.bluesky.password }),
        signal: AbortSignal.timeout(20_000),
      });
      out.push(res.ok
        ? { channel: 'bluesky', status: 'ok', detail: `logged in as ${ch.bluesky.handle}` }
        : { channel: 'bluesky', status: 'broken', detail: `login returned HTTP ${res.status}` });
    } catch (err) {
      out.push({ channel: 'bluesky', status: 'broken', detail: `Bluesky unreachable: ${(err as Error).message}` });
    }
  }
  return out;
}

async function main(): Promise<number> {
  const results = await checkSpanishChannels(process.env);
  for (const r of results) {
    const line = `[spanish-channels] ${r.channel}: ${r.status} — ${r.detail}`;
    console.log(r.status === 'missing' ? `::warning::${line} (setup: ${RUNBOOK})` : r.status === 'broken' ? `::error::${line}` : line);
  }
  return results.some((r) => r.status === 'broken') ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((c) => process.exit(c), (err) => { console.log(`::error::check-spanish-channels crashed: ${String(err)}`); process.exit(1); });
}
