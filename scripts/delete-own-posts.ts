#!/usr/bin/env tsx
/**
 * delete-own-posts.ts — deletes posts of our own channels, by URL
 * (delete-posts.yml, by hand, dry run by default).
 *
 *   POST_URLS="https://bsky.app/profile/…/post/… https://t.me/watchboard_es/85" npx tsx scripts/delete-own-posts.ts --dry-run
 *
 * The rules are in scripts/lib/channel-upkeep.ts. A URL it cannot read stops
 * everything before the first deletion. Exit 1 when a post was refused or is
 * still there.
 */
import { appendFileSync } from 'node:fs';
import { deleteBlueskyPost, deleteTelegramPost, parsePostList, type DeleteClient, type PostResult } from './lib/channel-upkeep.js';

const COLLECTION = 'app.bsky.feed.post';

async function login(handle: string | undefined, password: string | undefined): Promise<DeleteClient | null> {
  if (!handle || !password) return null;
  const { BskyAgent } = await import('@atproto/api');
  const agent = new BskyAgent({ service: 'https://bsky.social' });
  await agent.login({ identifier: handle, password });
  const did = agent.session?.did;
  if (!did) throw new Error('Bluesky login returned no session');
  return {
    did, handle: agent.session!.handle,
    read: async (rkey) => String((((await agent.com.atproto.repo.getRecord({ repo: did, collection: COLLECTION, rkey })).data.value) as { text?: string }).text ?? ''),
    remove: async (rkey) => { await agent.com.atproto.repo.deleteRecord({ repo: did, collection: COLLECTION, rkey }); },
  };
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const env = process.env;
  const { refs, bad } = parsePostList(env.POST_URLS ?? '');
  if (bad.length || !refs.length) {
    console.log(`::error::${bad.length ? `not a post URL: ${bad.join(' ')}` : 'POST_URLS is empty'} — nothing was deleted`);
    process.exitCode = 1;
    return;
  }
  const clients: (DeleteClient | null)[] = [];
  if (refs.some((r) => r.platform === 'bluesky')) {
    clients.push(await login(env.BLUESKY_HANDLE, env.BLUESKY_PASSWORD), await login(env.BLUESKY_HANDLE_ES, env.BLUESKY_PASSWORD_ES));
  }
  // Never the ops chat, whatever the secrets say.
  const chatIds = [env.TELEGRAM_CHANNEL_ID, env.TELEGRAM_CHANNEL_ID_ES].filter((x): x is string => !!x && x !== env.TELEGRAM_ALERT_CHAT_ID);
  const results: PostResult[] = [];
  for (const ref of refs) {
    results.push(ref.platform === 'telegram'
      ? await deleteTelegramPost(ref, { token: env.TELEGRAM_BOT_TOKEN ?? '', chatIds, dryRun })
      : await deleteBlueskyPost(ref, clients.find((c) => c && [c.handle.toLowerCase(), c.did].includes(ref.account)) ?? null, dryRun));
  }
  const table = [`## Delete own posts${dryRun ? ' (dry run)' : ''}`, '', '| Post | Result | Detail |', '|---|---|---|',
    ...results.map((r) => `| ${r.url} | ${r.status} | ${r.detail.replace(/\|/g, '/')} |`)].join('\n');
  console.log(table);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${table}\n`);
  if (results.some((r) => r.status === 'refused' || r.status === 'failed')) process.exitCode = 1;
}

main().catch((err) => { console.error('[delete-own-posts]', err instanceof Error ? err.message : err); process.exit(1); });
