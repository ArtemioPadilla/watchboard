/**
 * Decision D8 (review 2026-12, F-08): PostHog without session recording,
 * without surveys, and honouring Do Not Track.
 */
import { describe, it, expect } from 'vitest';
import { posthogOptions } from '../src/lib/posthog';

describe('PostHog init (D8)', () => {
  const opts = posthogOptions('https://us.i.posthog.com');

  it('honours Do Not Track: DNT=1 means opted out', () => {
    expect(opts.respect_dnt).toBe(true);
  });

  it('never records sessions, so the recorder bundle is not fetched', () => {
    expect(opts.disable_session_recording).toBe(true);
  });

  it('runs no surveys, so the surveys bundle is not fetched', () => {
    expect(opts.disable_surveys).toBe(true);
  });

  it('keeps product analytics and web vitals', () => {
    expect(opts.capture_pageview).toBe(true);
    expect(opts.capture_performance).toEqual({ web_vitals: true });
    expect(opts.api_host).toBe('https://us.i.posthog.com');
  });
});
