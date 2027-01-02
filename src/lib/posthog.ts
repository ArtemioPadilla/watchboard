/**
 * posthog.ts — loads PostHog when the page is idle. It was an inline script of
 * 3 KB in each of 27,000 pages (2 Jan 2027).
 */
import { loadPosthog } from './posthog-snippet.js';

export const posthogOptions = (host: string) => ({
  api_host: host,
  person_profiles: 'identified_only',
  // Decision D8 (review 2026-12, F-08): no session recording, no surveys, and
  // Do Not Track honoured. respect_dnt makes has_opted_out_capturing() true when
  // navigator.doNotTrack is "1", so nothing is captured for those visitors. The
  // two disable_* flags also keep posthog-recorder.js and surveys.js (~130 KB)
  // from being fetched at all — remote config cannot turn them on.
  respect_dnt: true,
  disable_session_recording: true,
  disable_surveys: true,
  autocapture: true,
  capture_pageview: true,
  capture_pageleave: true,
  // LCP, INP, CLS, FCP and TTFB of real readers, not of one synthetic run.
  capture_performance: { web_vitals: true },
});

/** Nothing without a key: a local build, a copy of the site. */
export function installPosthog(key: string | undefined, host = 'https://us.i.posthog.com'): void {
  if (!key) return;
  const idle = typeof requestIdleCallback === 'function' ? requestIdleCallback : (cb: () => void) => setTimeout(cb, 150);
  idle(() => {
    loadPosthog();
    (window.posthog as unknown as { init: (key: string, options: object) => void }).init(key, posthogOptions(host || 'https://us.i.posthog.com'));
  });
}
