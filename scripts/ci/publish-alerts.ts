#!/usr/bin/env tsx
/**
 * publish-alerts.ts — push the light scan's alerts.json to the Worker so the
 * site shows it without a redeploy (review 2026-12, P-08).
 *
 * deploy.yml ignores public/_hourly/**, so the committed file only reached
 * watchboard.dev with the next unrelated deploy (median 200 minutes). The
 * Worker stores what this posts and serves it at GET /alerts, which
 * useAlerts.ts reads before the static copy.
 *
 * Auth is a shared secret, ALERTS_SECRET, set both as a repo secret and as a
 * Worker secret (`npx wrangler secret put ALERTS_SECRET`). It can replace this
 * one document and nothing else; see worker/handlers/alerts.ts for why this is
 * not a Cloudflare API token.
 *
 * Exit codes: 0 published (or a no-op with a ::warning:: when ALERTS_SECRET is
 * unset, or when the Worker already holds a newer file), 1 failure — the step
 * turns red, because a green step whose file went nowhere is exactly the
 * failure this replaces.
 *
 * Usage: npx tsx scripts/ci/publish-alerts.ts [public/_hourly/alerts.json]
 * Env:   ALERTS_SECRET, GITHUB_STEP_SUMMARY (optional)
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

export const ALERTS_ENDPOINT = 'https://push.watchboard.dev/alerts';
export const DEFAULT_FILE = 'public/_hourly/alerts.json';
const ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 15_000;

export interface PublishDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  /** One line per call; GitHub annotations (`::warning::`) pass through. */
  log: (line: string) => void;
  /** Markdown appended to the step summary. */
  summary: (md: string) => void;
}

export interface PublishOptions {
  file: string;
  secret: string | undefined;
  url?: string;
}

interface Stored { etag?: string; generated?: string; entries?: number; bytes?: number }

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try { return (await res.json()) as Record<string, unknown>; } catch { return {}; }
}

/** Returns the process exit code. Never throws. */
export async function publishAlerts(opts: PublishOptions, deps: PublishDeps): Promise<number> {
  const url = opts.url ?? ALERTS_ENDPOINT;
  const secret = opts.secret?.trim();
  if (!secret) {
    deps.log('::warning::ALERTS_SECRET is not set: alerts.json was NOT published to push.watchboard.dev, so the site keeps showing the copy from the last deploy (up to hours old). See docs/runbooks/secrets-and-variables.md.');
    deps.summary('### Live alerts not published\n\n`ALERTS_SECRET` is not set; the site shows the static copy from the last deploy.\n');
    return 0;
  }
  if (!existsSync(opts.file)) {
    deps.log(`::error::${opts.file} does not exist: the scan succeeded but wrote no alerts file.`);
    return 1;
  }
  const body = readFileSync(opts.file, 'utf8');
  let local: { generated?: unknown; entries?: unknown };
  try {
    local = JSON.parse(body);
  } catch {
    deps.log(`::error::${opts.file} is not valid JSON; not publishing it.`);
    return 1;
  }

  let res: Response | null = null;
  let lastError = '';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      res = await deps.fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      // 5xx other than "not configured" is worth another try; the rest is an answer.
      if (res.status < 500 || res.status === 503) break;
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      res = null;
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (attempt < ATTEMPTS) {
      deps.log(`attempt ${attempt} failed (${lastError}); retrying`);
      await deps.sleep(2000 * 2 ** (attempt - 1));
    }
  }

  if (!res) {
    deps.log(`::error::Could not reach ${url} after ${ATTEMPTS} attempts (${lastError}). The site keeps the static alerts.json.`);
    return 1;
  }
  const payload = await readJson(res);
  const stored = (payload.stored ?? {}) as Stored;

  if (res.status === 409) {
    deps.log(`::warning::The Worker already holds a newer alerts.json (generated ${stored.generated}); this run's (${String(local.generated)}) was not stored.`);
    return 0;
  }
  if (res.status !== 200) {
    const hint: Record<number, string> = {
      401: 'ALERTS_SECRET differs between the repo secret and the Worker secret.',
      404: 'The deployed Worker has no /alerts route yet: deploy-worker.yml has not deployed this version.',
      503: 'ALERTS_SECRET is set in the repo but not on the Worker (npx wrangler secret put ALERTS_SECRET).',
    };
    deps.log(`::error::POST ${url} answered ${res.status} ${JSON.stringify(payload.error ?? '')}. ${hint[res.status] ?? ''}`.trim());
    return 1;
  }

  // Verify the artefact, not the status: the Worker must report storing
  // the file this run wrote.
  if (stored.generated !== local.generated || !stored.etag) {
    deps.log(`::error::The Worker answered 200 but reports generated=${String(stored.generated)}, expected ${String(local.generated)}.`);
    return 1;
  }

  // Read it back through the public route. KV and the edge cache are
  // eventually consistent across locations, so a mismatch is a warning.
  let readBack = 'not checked';
  try {
    const get = await deps.fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const etag = get.headers.get('ETag');
    // Cloudflare weakens the ETag when it compresses (W/"…"): same file.
    const strong = (e: string | null | undefined) => (e ?? '').replace(/^W\//, '');
    readBack = get.status === 200 && strong(etag) === strong(stored.etag) ? 'matches' : `HTTP ${get.status}, ETag ${etag}`;
    if (readBack !== 'matches') {
      deps.log(`::warning::GET ${url} does not serve the new file yet (${readBack}); it should within a minute.`);
    }
  } catch (err) {
    readBack = err instanceof Error ? err.message : String(err);
    deps.log(`::warning::Could not read ${url} back: ${readBack}`);
  }

  const unchanged = payload.unchanged === true;
  deps.log(`Published alerts.json to ${url}: ${stored.entries} entries, generated ${stored.generated}, ETag ${stored.etag}${unchanged ? ' (unchanged)' : ''}; read back: ${readBack}.`);
  deps.summary(`### Live alerts published\n\n- ${stored.entries} entries, generated \`${stored.generated}\`${unchanged ? ' (unchanged)' : ''}\n- read back from \`GET /alerts\`: ${readBack}\n`);
  return 0;
}

const invokedDirectly = process.argv[1]?.endsWith('publish-alerts.ts');
if (invokedDirectly) {
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  publishAlerts(
    { file: process.argv[2] ?? DEFAULT_FILE, secret: process.env.ALERTS_SECRET },
    {
      fetch: (...a) => globalThis.fetch(...a),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      log: (line) => console.log(line),
      summary: (md) => { if (summaryFile) appendFileSync(summaryFile, `${md}\n`); },
    },
  ).then((code) => process.exit(code));
}
