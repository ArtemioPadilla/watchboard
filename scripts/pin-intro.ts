#!/usr/bin/env tsx
/**
 * pin-intro.ts — post and pin the intro of each public channel
 * (scripts/lib/intro-posts.ts; texts in src/data/intro-posts.json).
 *
 * Run by .github/workflows/pin-intro.yml (manual, dry run by default):
 *   npx tsx scripts/pin-intro.ts --dry-run   # reads what is pinned, writes nothing
 *   npx tsx scripts/pin-intro.ts             # posts and pins where the text differs
 *
 * Env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHANNEL_ID, BLUESKY_HANDLE, BLUESKY_PASSWORD
 * (English); TELEGRAM_CHANNEL_ID_ES, BLUESKY_HANDLE_ES, BLUESKY_PASSWORD_ES
 * (Spanish). TELEGRAM_ALERT_CHAT_ID is read only to refuse it as a
 * destination. A missing secret skips that channel with a warning.
 * Exit: 0 every configured channel is pinned or already was; 1 a failure or
 * a refused destination.
 */
import { appendFileSync } from 'node:fs';
import {
  introTargets, loadIntroPosts, pinBlueskyIntro, pinTelegramIntro,
  type IntroBskyClient, type PinResult,
} from './lib/intro-posts.js';

async function loginBluesky(handle: string, password: string): Promise<IntroBskyClient> {
  const { BskyAgent } = await import('@atproto/api');
  const agent = new BskyAgent({ service: 'https://bsky.social' });
  await agent.login({ identifier: handle, password });
  const did = agent.session?.did;
  if (!did) throw new Error('Bluesky login returned no session');
  return {
    did,
    createRecord: async (input) => (await agent.com.atproto.repo.createRecord(input)).data,
    getRecord: async (input) => (await agent.com.atproto.repo.getRecord(input)).data,
    getRecordValue: async (input) => {
      const { data } = await agent.com.atproto.repo.getRecord(input);
      return { uri: data.uri, cid: data.cid, value: data.value as Record<string, unknown> };
    },
    putRecord: async (input) => (await agent.com.atproto.repo.putRecord(input)).data,
  };
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const posts = loadIntroPosts();
  const rows: string[] = [];
  let failed = 0;
  let pinnedTelegram = false;
  for (const t of introTargets(process.env)) {
    const where = `${t.platform} (${t.lang})`;
    if (t.refuse) {
      console.log(`::error::${where}: ${t.refuse}`);
      rows.push(`| ${where} | refused | ${t.refuse} |`);
      failed++;
      continue;
    }
    if (t.skip) {
      console.log(`::warning::${where}: ${t.skip} — intro not pinned there`);
      rows.push(`| ${where} | skipped | ${t.skip} |`);
      continue;
    }
    let result: PinResult;
    try {
      result = t.platform === 'telegram'
        ? await pinTelegramIntro({ token: process.env.TELEGRAM_BOT_TOKEN!, chatId: t.dest!, text: posts[t.lang].telegram, dryRun })
        : await pinBlueskyIntro({ client: await loginBluesky(t.dest!, t.password!), text: posts[t.lang].bluesky, lang: t.lang, dryRun });
    } catch (err) {
      result = { status: 'failed', error: String(err instanceof Error ? err.message : err) };
    }
    const detail = result.status === 'pinned' ? result.id
      : result.status === 'failed' ? `${result.error}${result.posted ? ` (posted ${result.posted} but not pinned — pin it by hand)` : ''}`
      : result.status === 'unchanged' ? 'the pinned post already has this text'
      : 'would post and pin (dry run)';
    if (result.status === 'pinned' && t.platform === 'telegram') pinnedTelegram = true;
    if (result.status === 'failed') {
      failed++;
      console.log(`::error::${where}: ${detail}`);
    } else {
      console.log(`${where}: ${result.status} — ${detail}`);
    }
    rows.push(`| ${where} | ${result.status} | ${detail} |`);
  }
  const table = [`## Pinned intro${dryRun ? ' (dry run)' : ''}`, '', '| Channel | Result | Detail |', '|---|---|---|', ...rows].join('\n');
  console.log(table);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table + '\n');
  if (pinnedTelegram) console.log('An earlier intro stays pinned on Telegram until it is unpinned by hand (the bot cannot tell it from a pin a person made).');
  process.exitCode = failed ? 1 : 0;
}

main().catch((err) => {
  console.error('[pin-intro] fatal:', err);
  process.exit(1);
});
