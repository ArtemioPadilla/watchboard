#!/usr/bin/env tsx
/**
 * channel-description.ts — sets the description of the English Telegram group
 * (TELEGRAM_CHANNEL_ID) to TELEGRAM_DESCRIPTION_EN (src/lib/channels.ts).
 * Run by hand from pin-intro.yml; `--dry-run` reads and says what would change.
 * The bot needs the right "change group info". Missing secrets: a warning.
 */
import { TELEGRAM_DESCRIPTION_EN } from '../src/lib/channels.js';
import { setTelegramDescription } from './lib/channel-upkeep.js';

const dryRun = process.argv.includes('--dry-run');
const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHANNEL_ID: chatId, TELEGRAM_ALERT_CHAT_ID: ops } = process.env;
if (!token || !chatId) {
  console.log('::warning::TELEGRAM_BOT_TOKEN / TELEGRAM_CHANNEL_ID not set — the description was not changed');
} else if (chatId === ops) {
  console.log('::error::TELEGRAM_CHANNEL_ID equals the private ops chat — refused');
  process.exitCode = 1;
} else {
  setTelegramDescription({ token, chatId, text: TELEGRAM_DESCRIPTION_EN, dryRun }).then(
    (r) => console.log(`description ${r.status}\nbefore: ${r.before}\nnow: ${TELEGRAM_DESCRIPTION_EN}`),
    (err) => { console.log(`::error::description not changed: ${err instanceof Error ? err.message : err}`); process.exitCode = 1; },
  );
}
