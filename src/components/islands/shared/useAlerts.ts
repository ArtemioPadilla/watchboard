import { useMemo } from 'react';
import { useLiveSource } from '../../../lib/use-live-source';
import { getLiveLayer } from '../../../lib/live-layers';
import { alertsUrls, fetchWithFallback } from '../../../lib/alerts-source';
import type { AlertsFile, AlertEntry } from '../../../lib/alerts-file';

// URLs and TTL come from the registry entry so the layer is declared once.
const PENDING = getLiveLayer('pending-candidates');
const ALERTS_TTL_MS = PENDING?.kind === 'feed' ? PENDING.ttlMs : 5 * 60_000;

function basePath(): string {
  return (import.meta as any).env?.BASE_URL ?? '/';
}

function pageOrigin(): string {
  return typeof window !== 'undefined' ? window.location.origin : '';
}

/**
 * The homepage/tracker alert feed written by the light scan (plan E3.H1):
 * read live from the Worker (push.watchboard.dev/alerts, which the scan
 * POSTs to every 15 minutes) and, when that fails or the page is not on the
 * production origin, from the static public/_hourly/alerts.json. Polled
 * every 5 minutes through the shared live-source cache (paused while the tab
 * is hidden, stale-on-error when both copies fail). See alerts-source.ts.
 */
export function useAlerts(enabled = true, trackerSlug?: string | null) {
  const spec = useMemo(() => {
    const { primary, fallback } = alertsUrls(PENDING, pageOrigin(), basePath());
    return {
      key: 'alerts:file',
      url: primary,
      fetchImpl: fetchWithFallback(fallback),
      // Revalidate every poll: the edge answered `max-age=14400` (the zone's
      // browser cache TTL), so the browser kept a 4-hour-old copy and the
      // Worker's 60 s freshness (#535) never reached the reader. With the
      // ETag a revalidation is a cheap 304.
      init: { cache: 'no-cache' as RequestCache },
      ttlMs: ALERTS_TTL_MS,
      parse: async (res: Response): Promise<AlertsFile> => {
        const j = (await res.json()) as AlertsFile;
        if (!j || j.version !== 1 || !Array.isArray(j.entries)) throw new Error('alerts.json: unexpected shape');
        return j;
      },
      // A quiet 72 h is data ("no alerts"), not an outage.
      isEmpty: () => false,
    };
  }, []);
  const r = useLiveSource<AlertsFile>(spec, { enabled });
  const entries: AlertEntry[] = useMemo(() => {
    const all = r.data?.entries ?? [];
    return trackerSlug ? all.filter(e => e.tracker === trackerSlug || e.also?.includes(trackerSlug)) : all;
  }, [r.data, trackerSlug]);
  return { entries, hours: r.data?.coveredHours ?? r.data?.windowHours ?? 72, generated: r.data?.generated ?? null, status: r.status, updatedAt: r.updatedAt, error: r.error };
}
