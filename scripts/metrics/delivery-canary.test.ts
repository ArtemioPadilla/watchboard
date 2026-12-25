import { describe, it, expect } from 'vitest';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import {
  evaluateDelivery, breakInput, lastTelegramSend, thresholdsFromEnv, fetchSchedulerHealth, CHECK_IDS, SCHEDULER_HEALTH_URL, type DeliveryInputs,
} from './delivery-canary';

const NOW = new Date('2026-12-08T12:00:00Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
const healthy: DeliveryInputs = {
  lightScanAt: ago(20), telegramAt: ago(300), lastDataCommitAt: ago(240), lastDeployStartedAt: ago(200), artifactBytes: 600_000_000,
  scheduler: { reachable: true, configured: true, lightScan: { at: ago(10), ok: true, status: 204 } },
};
const status = (i: DeliveryInputs) => Object.fromEntries(evaluateDelivery(i, NOW).map((r) => [r.id, r.status]));

describe('evaluateDelivery', () => {
  it('all green on a healthy pipeline', () => {
    expect(status(healthy)).toEqual({ 'light-scan': 'ok', telegram: 'ok', deploy: 'ok', artifact: 'ok', scheduler: 'ok' });
  });

  it('light scan: 60 min until the Worker scheduler lands, configurable to 30', () => {
    expect(status({ ...healthy, lightScanAt: ago(59) })['light-scan']).toBe('ok');
    expect(status({ ...healthy, lightScanAt: ago(61) })['light-scan']).toBe('fail');
    expect(status({ ...healthy, lightScanAt: null })['light-scan']).toBe('fail');
    const strict = thresholdsFromEnv({ LIGHT_SCAN_MAX_AGE_MIN: '30' } as NodeJS.ProcessEnv);
    expect(evaluateDelivery({ ...healthy, lightScanAt: ago(45) }, NOW, strict)[0].status).toBe('fail');
  });

  it('telegram: nothing in 26 h fails; a day with only the evening roundup does not', () => {
    expect(status({ ...healthy, telegramAt: ago(25 * 60) }).telegram).toBe('ok');
    expect(status({ ...healthy, telegramAt: ago(27 * 60) }).telegram).toBe('fail');
  });

  it('deploy: a data commit older than the grace with no deploy after it fails', () => {
    expect(status({ ...healthy, lastDataCommitAt: ago(60), lastDeployStartedAt: ago(500) }).deploy).toBe('ok'); // grace
    expect(status({ ...healthy, lastDataCommitAt: ago(240), lastDeployStartedAt: ago(500) }).deploy).toBe('fail');
    expect(status({ ...healthy, lastDeployStartedAt: null }).deploy).toBe('unknown');
  });

  it('artifact: 1 GB is the Pages limit; unreadable is unknown, not ok', () => {
    expect(status({ ...healthy, artifactBytes: 1_000_000_000 }).artifact).toBe('fail');
    expect(status({ ...healthy, artifactBytes: 849_000_000 }).artifact).toBe('ok');
    expect(status({ ...healthy, artifactBytes: 850_000_000 }).artifact).toBe('warn');
    expect(status({ ...healthy, artifactBytes: 999_999_999 }).artifact).toBe('warn');
    expect(status({ ...healthy, artifactBytes: null }).artifact).toBe('unknown');
  });

  // 2026-12-15: GITHUB_DISPATCH_TOKEN exists, with no expiry; this is how we notice it stopped working.
  it('scheduler: missing, ok:false or older than 30 min fails; unreachable fails too', () => {
    const sch = (scheduler: DeliveryInputs['scheduler']) => evaluateDelivery({ ...healthy, scheduler }, NOW).find((r) => r.id === 'scheduler')!;
    expect(sch({ reachable: true, configured: true, lightScan: { at: ago(29), ok: true, status: 204 } }).status).toBe('ok');
    expect(sch({ reachable: true, configured: true, lightScan: { at: ago(31), ok: true, status: 204 } })).toMatchObject({ status: 'fail', detail: expect.stringMatching(/stopped dispatching/) });
    expect(sch({ reachable: true, configured: true, lightScan: { at: ago(5), ok: false, status: 401, error: 'Bad credentials' } })).toMatchObject({ status: 'fail', detail: expect.stringMatching(/HTTP 401: Bad credentials/) });
    expect(sch({ reachable: true, configured: false, lightScan: null })).toMatchObject({ status: 'fail', detail: expect.stringMatching(/GITHUB_DISPATCH_TOKEN is not set/) });
    expect(sch({ reachable: true, configured: true, lightScan: null }).status).toBe('fail');
    expect(sch({ reachable: false, error: 'HTTP 503' })).toMatchObject({ status: 'fail', detail: expect.stringMatching(/not reachable \(HTTP 503\)/) });
    expect(sch(undefined).status).toBe('unknown');
    const strict = thresholdsFromEnv({ SCHEDULER_MAX_AGE_MIN: '20' } as NodeJS.ProcessEnv);
    expect(evaluateDelivery({ ...healthy, scheduler: { reachable: true, lightScan: { at: ago(25), ok: true } } }, NOW, strict).at(-1)!.status).toBe('fail');
  });

  it('fetchSchedulerHealth reads dispatch.workflows["light-scan.yml"] from the Worker', async () => {
    const calls: string[] = [];
    const fake = (body: unknown, status = 200) => (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    const live = { ok: true, dispatch: { configured: true, workflows: { 'light-scan.yml': { workflow: 'light-scan.yml', at: ago(3), ok: true, status: 204 }, 'post-social-queue.yml': null } } };
    expect(await fetchSchedulerHealth(SCHEDULER_HEALTH_URL, fake(live))).toEqual({
      reachable: true, configured: true, lightScan: live.dispatch.workflows['light-scan.yml'],
    });
    expect(calls).toEqual(['https://push.watchboard.dev/health']);
    expect(await fetchSchedulerHealth('u', fake({ ok: true, dispatch: { configured: false, workflows: {} } }))).toEqual({ reachable: true, configured: false, lightScan: null });
    expect(await fetchSchedulerHealth('u', fake({}, 500))).toEqual({ reachable: false, error: 'HTTP 500' });
    const boom = (async () => { throw new Error('ENOTFOUND'); }) as unknown as typeof fetch;
    expect(await fetchSchedulerHealth('u', boom)).toEqual({ reachable: false, error: 'ENOTFOUND' });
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
          TELEGRAM_API_BASE: `http://127.0.0.1:${port}`, SCHEDULER_HEALTH_URL: `http://127.0.0.1:${port}/health`, TELEGRAM_BOT_TOKEN: 'TEST', TELEGRAM_ALERT_CHAT_ID: '-100ops', TELEGRAM_CHANNEL_ID: '@public',
        },
        stdio: 'ignore',
      });
      p.on('exit', (c) => resolve(c ?? -1));
    });
    server.close();
    expect(code).toBe(1);
    // The scheduler check read /health from the same fake server (no network).
    const sends = hits.filter((h) => h.url !== '/health');
    expect(sends).toHaveLength(1);
    expect(sends[0].url).toBe('/botTEST/sendMessage');
    const params = new URLSearchParams(sends[0].body);
    expect(params.get('chat_id')).toBe('-100ops');
    expect(params.get('text')).toContain('[DRY-RUN]');
    expect(params.get('text')).toContain('light-scan');
  }, 30_000);
});
