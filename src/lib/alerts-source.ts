/**
 * alerts-source.ts — where the browser reads the light scan's alerts.json.
 *
 * The static copy (public/_hourly/alerts.json) only changes when the site is
 * redeployed, and deploy.yml ignores public/_hourly/**, so it lagged the scan
 * by a median of 200 minutes (review 2026-12, P-08). The light scan now also
 * posts the file to the Worker, which serves it at push.watchboard.dev/alerts.
 *
 * Order: the Worker first, the static copy when the Worker fails (network,
 * non-2xx — including its 404 before the first write and its 503 once its
 * copy is two hours old). The Worker only answers CORS for the production
 * origin, so any other origin (localhost, a self-hosted copy, a preview)
 * reads the static file directly instead of failing a request every poll.
 * When both fail, the error reaches live-source.ts, which keeps the last good
 * data and reports it as stale.
 */
import type { LiveLayerSpec } from './live-layers';

/** The only origin push.watchboard.dev sends Access-Control-Allow-Origin for. */
export const ALERTS_WORKER_ALLOWED_ORIGIN = 'https://watchboard.dev';
export const ALERTS_STATIC_PATH = '/_hourly/alerts.json';

export interface AlertsUrls {
  /** First URL to try. */
  primary: string;
  /** Same-origin copy read when `primary` fails; null when primary is it. */
  fallback: string | null;
}

function withBase(path: string, base: string): string {
  const b = base.endsWith('/') ? base : `${base}/`;
  return `${b}${path.replace(/^\//, '')}`;
}

/**
 * Resolves the registry entry for the page's origin. `base` is
 * import.meta.env.BASE_URL; it prefixes same-origin paths only.
 */
export function alertsUrls(layer: LiveLayerSpec | undefined, origin: string, base = '/'): AlertsUrls {
  const feed = layer?.kind === 'feed' ? layer : undefined;
  const staticPath = withBase(feed?.fallbackUrl ?? (feed?.cors === 'same-origin' ? feed.url : ALERTS_STATIC_PATH), base);
  if (!feed || feed.cors === 'same-origin' || origin !== ALERTS_WORKER_ALLOWED_ORIGIN) {
    return { primary: staticPath, fallback: null };
  }
  return { primary: feed.url, fallback: staticPath };
}

function hostOf(url: string): string {
  try { return new URL(url).hostname; } catch { return url; }
}

/**
 * A fetch that tries the URL it is given and, when that fails, `fallback`.
 * An aborted request is not retried. When both fail it throws with both
 * reasons, so the status chip says which copy failed how.
 */
export function fetchWithFallback(fallback: string | null, fetchImpl: typeof fetch = (...a) => globalThis.fetch(...a)): typeof fetch {
  return async (input, init) => {
    let reason: string;
    try {
      const res = await fetchImpl(input, init);
      if (res.ok || !fallback) return res;
      reason = `HTTP ${res.status}`;
    } catch (err) {
      if (!fallback || init?.signal?.aborted) throw err;
      reason = err instanceof Error ? err.message : String(err);
    }
    const both = (second: string) => new Error(`alerts: ${hostOf(String(input))} ${reason}; static copy ${second}`);
    let res: Response;
    try {
      res = await fetchImpl(fallback, init);
    } catch (err) {
      if (init?.signal?.aborted) throw err;
      throw both(err instanceof Error ? err.message : String(err));
    }
    if (!res.ok) throw both(`HTTP ${res.status}`);
    return res;
  };
}
