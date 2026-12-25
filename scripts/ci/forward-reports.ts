#!/usr/bin/env tsx
/**
 * forward-reports.ts — what readers wrote in /report/ → the private ops chat.
 *
 * The Worker keeps each report until this collects it (worker/handlers/report.ts);
 * the `delivery` job of credential-canary.yml runs it every 3 hours. A report
 * is acknowledged, and so deleted from the Worker, only after Telegram took it.
 *
 * Usage: npx tsx scripts/ci/forward-reports.ts
 * Env:   ALERTS_SECRET, TELEGRAM_BOT_TOKEN, TELEGRAM_ALERT_CHAT_ID,
 *        TELEGRAM_CHANNEL_ID (only to refuse the public channel)
 * Exit:  0 all delivered, or not configured (a ::warning::); 1 otherwise.
 */
import { pathToFileURL } from 'node:url';
import { reportMessage, REPORT_API, type Report } from '../../src/lib/report.js';

const API = REPORT_API.replace(/\/report$/, '/reports');

export interface ForwardEnv { ALERTS_SECRET?: string; TELEGRAM_BOT_TOKEN?: string; TELEGRAM_ALERT_CHAT_ID?: string; TELEGRAM_CHANNEL_ID?: string }

export async function forwardReports(env: ForwardEnv, request: typeof fetch = fetch, log: (line: string) => void = console.log): Promise<number> {
  const { ALERTS_SECRET: secret, TELEGRAM_BOT_TOKEN: token, TELEGRAM_ALERT_CHAT_ID: chat } = env;
  if (!secret || !token || !chat) {
    log('::warning::Readers\' reports were not collected: ALERTS_SECRET, TELEGRAM_BOT_TOKEN or TELEGRAM_ALERT_CHAT_ID is not set.');
    return 0;
  }
  if (chat === env.TELEGRAM_CHANNEL_ID) {
    log('::error::TELEGRAM_ALERT_CHAT_ID is the public channel: refusing to post readers\' reports there.');
    return 1;
  }
  const headers = { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' };
  const res = await request(API, { headers, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    log(`::error::GET /reports answered HTTP ${res.status}.`);
    return 1;
  }
  const { reports } = (await res.json()) as { reports: { id: string; report: Report & { at: string } }[] };
  const delivered: string[] = [];
  for (const { id, report } of reports) {
    const sent = await request(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: reportMessage(report, report.at), link_preview_options: { is_disabled: true } }),
      signal: AbortSignal.timeout(15_000),
    }).then((r) => r.ok, () => false);
    if (sent) delivered.push(id);
  }
  if (delivered.length) {
    const ack = await request(`${API}/ack`, { method: 'POST', headers, body: JSON.stringify({ ids: delivered }), signal: AbortSignal.timeout(15_000) });
    if (!ack.ok) {
      log(`::error::POST /reports/ack answered HTTP ${ack.status}: these reports will be sent again.`);
      return 1;
    }
  }
  log(`Readers' reports: ${reports.length} waiting, ${delivered.length} delivered.`);
  return delivered.length === reports.length ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await forwardReports(process.env);
}
