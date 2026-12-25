/**
 * POST /report — "Report a problem" from the site, with no account, and the
 * two routes that take the reports out (GET /reports, POST /reports/ack).
 *
 * A report goes straight to the private ops chat when the Worker holds
 * TELEGRAM_BOT_TOKEN and TELEGRAM_ALERT_CHAT_ID, and then nothing is kept.
 * Without them (or if Telegram does not answer) it waits in KV under
 * `report:new:` for at most REPORT_TTL_DAYS, and the 3-hourly delivery job of
 * credential-canary.yml, which has the bot's secrets, collects it with
 * ALERTS_SECRET (scripts/ci/forward-reports.ts) and acknowledges it, which
 * deletes it.
 *
 * Defences, those of the other public writes: only the site's own pages
 * (Origin), a capped body, a limit per client counted in the edge cache, a
 * field no person fills in, and a daily cap for everyone: at most
 * 2 × REPORT_DAILY_CAP of the namespace's 1,000 KV writes a day.
 */
import type { KVNamespace } from '@cloudflare/workers-types';
import { isBearerAuthorized } from '../auth';
import { clientId, hitRateLimit, payloadTooLarge, readBodyCapped, REPORT_IP_LIMIT, tooManyRequests, type CounterStore } from '../lib/rate-limit';
import { parseReport, reportMessage, REPORT_TTL_DAYS, type Report } from '../../src/lib/report';

export interface ReportEnv {
  PUSH_SUBSCRIPTIONS: KVNamespace;
  ALERTS_SECRET?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_ALERT_CHAT_ID?: string;
}
export interface ReportDeps { limiter: CounterStore; now: () => number; fetch: typeof fetch; id: () => string }

export const REPORT_PREFIX = 'report:new:';
export const REPORT_DAY_PREFIX = 'report-day:';
export const REPORT_DAILY_CAP = 40;
/** 2,000 characters of up to four bytes, and the rest. */
export const REPORT_BODY_MAX_BYTES = 12_000;
/** Reports handed over in one go. */
export const REPORT_BATCH = 20;
const ORIGIN = 'https://watchboard.dev';

export interface StoredReport extends Report { at: string }

const json = (data: unknown, status: number): Response => Response.json(data, { status });

async function tellOps(env: ReportEnv, text: string, deps: ReportDeps): Promise<boolean> {
  const token = env.TELEGRAM_BOT_TOKEN?.trim(), chat = env.TELEGRAM_ALERT_CHAT_ID?.trim();
  if (!token || !chat) return false;
  try {
    const res = await deps.fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, link_preview_options: { is_disabled: true } }),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** One more today for everybody; false once the day is full. */
async function reserveDay(kv: KVNamespace, nowMs: number): Promise<boolean> {
  const key = `${REPORT_DAY_PREFIX}${new Date(nowMs).toISOString().slice(0, 10)}`;
  const n = Number((await kv.get(key)) ?? 0) || 0;
  if (n >= REPORT_DAILY_CAP) return false;
  await kv.put(key, String(n + 1), { expirationTtl: 2 * 86_400 });
  return true;
}

export async function handleReport(request: Request, env: ReportEnv, deps: ReportDeps): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (request.headers.get('Origin') !== ORIGIN) return json({ error: 'forbidden' }, 403);
  const limit = await hitRateLimit(deps.limiter, REPORT_IP_LIMIT, await clientId(request), deps.now());
  if (!limit.ok) return tooManyRequests(limit.retryAfter);
  const raw = await readBodyCapped(request, REPORT_BODY_MAX_BYTES);
  if (raw === null) return payloadTooLarge(REPORT_BODY_MAX_BYTES);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json({ error: 'invalid' }, 400); }
  // Nobody sees this field: whatever fills it in is told all went well.
  if ((body as { website?: unknown } | null)?.website) return json({ ok: true }, 202);
  const report = parseReport(body);
  if (!report) return json({ error: 'invalid' }, 400);
  // Nobody would ever read it: say so instead of a thank-you.
  if (!env.ALERTS_SECRET?.trim() && !env.TELEGRAM_BOT_TOKEN?.trim()) return json({ error: 'not_configured' }, 503);
  const kv = env.PUSH_SUBSCRIPTIONS;
  if (!(await reserveDay(kv, deps.now()))) return json({ error: 'daily_limit' }, 503);

  const at = new Date(deps.now()).toISOString();
  if (await tellOps(env, reportMessage(report, at), deps)) return json({ ok: true }, 202);
  const stored: StoredReport = { ...report, at };
  await kv.put(`${REPORT_PREFIX}${at}:${deps.id()}`, JSON.stringify(stored), { expirationTtl: REPORT_TTL_DAYS * 86_400 });
  return json({ ok: true }, 202);
}

/** GET /reports → those waiting, oldest first. POST /reports/ack { ids } → deleted: they are in the ops chat. */
export async function handleReports(request: Request, env: ReportEnv, path: string): Promise<Response> {
  if (!isBearerAuthorized(request, env.ALERTS_SECRET)) return json({ error: 'Unauthorized' }, 401);
  const kv = env.PUSH_SUBSCRIPTIONS;
  if (path === '/reports' && request.method === 'GET') {
    const { keys } = await kv.list({ prefix: REPORT_PREFIX, limit: REPORT_BATCH });
    const reports = await Promise.all(keys.map(async ({ name }) => ({ id: name.slice(REPORT_PREFIX.length), report: await kv.get(name, 'json') })));
    return json({ reports: reports.filter((r) => r.report) }, 200);
  }
  if (path === '/reports/ack' && request.method === 'POST') {
    const body = JSON.parse((await readBodyCapped(request, REPORT_BODY_MAX_BYTES)) || '{}') as { ids?: unknown };
    const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string').slice(0, REPORT_BATCH) : [];
    await Promise.all(ids.map((id) => kv.delete(`${REPORT_PREFIX}${id}`)));
    return json({ deleted: ids.length }, 200);
  }
  return json({ error: 'Not found' }, 404);
}
