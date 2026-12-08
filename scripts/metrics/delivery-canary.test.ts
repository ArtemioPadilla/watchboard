import { describe, it, expect } from 'vitest';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { evaluateDelivery, breakInput, lastTelegramSend, thresholdsFromEnv, CHECK_IDS, type DeliveryInputs } from './delivery-canary';

const NOW = new Date('2026-12-08T12:00:00Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
const healthy: DeliveryInputs = {
  lightScanAt: ago(20), telegramAt: ago(300), lastDataCommitAt: ago(240), lastDeployStartedAt: ago(200), artifactBytes: 600_000_000,
};
const status = (i: DeliveryInputs) => Object.fromEntries(evaluateDelivery(i, NOW).map((r) => [r.id, r.status]));

describe('evaluateDelivery', () => {
  it('all green on a healthy pipeline', () => {
    expect(status(healthy)).toEqual({ 'light-scan': 'ok', telegram: 'ok', deploy: 'ok', artifact: 'ok' });
  });

  it('light scan: 60 min until the Worker scheduler lands, configurable to 30', () => {
    expect(status({ ...healthy, lightScanAt: ago(59) })['light-scan']).toBe('ok');
    expect(status({ ...healthy, lightScanAt: ago(61) })['light-scan']).toBe('fail');
    expect(status({ ...healthy, lightScanAt: null })['light-scan']).toBe('fail');
    const strict = thresholdsFromEnv({ LIGHT_SCAN_MAX_AGE_MIN: '30' } as NodeJS.ProcessEnv);
    expect(evaluateDelivery({ ...healthy, lightScanAt: ago(45) }, NOW, strict)[0].status).toBe('fail');
  });

  it('telegram: nothing in 24 h fails', () => {
    expect(status({ ...healthy, telegramAt: ago(25 * 60) }).telegram).toBe('fail');
  });

  it('deploy: a data commit older than the grace with no deploy after it fails', () => {
    expect(status({ ...healthy, lastDataCommitAt: ago(60), lastDeployStartedAt: ago(500) }).deploy).toBe('ok'); // grace
    expect(status({ ...healthy, lastDataCommitAt: ago(240), lastDeployStartedAt: ago(500) }).deploy).toBe('fail');
    expect(status({ ...healthy, lastDeployStartedAt: null }).deploy).toBe('unknown');
  });

  it('artifact: 1 GB is the Pages limit; unreadable is unknown, not ok', () => {
    expect(status({ ...healthy, artifactBytes: 1_000_000_000 }).artifact).toBe('fail');
    expect(status({ ...healthy, artifactBytes: null }).artifact).toBe('unknown');
  });

  it('every check can be broken on purpose for the dry-run', () => {
    for (const id of CHECK_IDS) expect(status(breakInput(healthy, id, NOW))[id]).toBe('fail');
  });
});

describe('lastTelegramSend', () => {
  it('takes the newest of the light-scan alerts, the channel log and the video posts', () => {
    const root = mkdtempSync(join(tmpdir(), 'deliv-'));
    mkdirSync(join(root, 'public', '_hourly'), { recursive: true });
    mkdirSync(join(root, 'public', '_social'), { recursive: true });
    writeFileSync(join(root, 'public', '_hourly', 'state.json'), JSON.stringify({ alerted: [{ ts: '2026-12-07T01:00:00.000Z' }] }));
    writeFileSync(join(root, 'public', '_hourly', 'telegram-sent.json'), JSON.stringify({ entries: [
      { sentAt: '2026-12-07T05:00:00.000Z', status: 'sent' },
      { sentAt: '2026-12-08T09:00:00.000Z', status: 'capped' }, // never sent
    ] }));
    writeFileSync(join(root, 'public', '_social', 'video-post-2026-12-07.json'), JSON.stringify({ posted: { telegram: { postedAt: '2026-12-07T06:21:02.285Z' } } }));
    expect(lastTelegramSend(root)).toBe('2026-12-07T06:21:02.285Z');
  });
});

describe('dry-run fires the private ops alert', () => {
  it('--break light-scan --alert reaches Telegram with the ops chat id, never the channel', async () => {
    const hits: { url: string; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => { hits.push({ url: req.url ?? '', body }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const code = await new Promise<number>((resolve) => {
      const p = spawn('npx', ['tsx', 'scripts/metrics/delivery-canary.ts', '--alert', '--break', 'light-scan'], {
        env: {
          ...process.env, GITHUB_TOKEN: '', GITHUB_OUTPUT: '', GITHUB_STEP_SUMMARY: '',
          TELEGRAM_API_BASE: `http://127.0.0.1:${port}`, TELEGRAM_BOT_TOKEN: 'TEST', TELEGRAM_ALERT_CHAT_ID: '-100ops', TELEGRAM_CHANNEL_ID: '@public',
        },
        stdio: 'ignore',
      });
      p.on('exit', (c) => resolve(c ?? -1));
    });
    server.close();
    expect(code).toBe(1);
    expect(hits).toHaveLength(1);
    expect(hits[0].url).toBe('/botTEST/sendMessage');
    const params = new URLSearchParams(hits[0].body);
    expect(params.get('chat_id')).toBe('-100ops');
    expect(params.get('text')).toContain('[DRY-RUN]');
    expect(params.get('text')).toContain('light-scan');
  }, 30_000);
});
