/**
 * Decision D8 (review 2026-12, F-08): PostHog without session recording,
 * without surveys, and honouring Do Not Track. The options live in an inline
 * script in BaseLayout.astro, so this evaluates that object literal exactly
 * as the browser would and checks the flags — a reworded comment cannot pass
 * it and a dropped flag cannot slip past it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const layout = readFileSync(resolve(__dirname, '../src/layouts/BaseLayout.astro'), 'utf8');

function initOptions(): Record<string, unknown> {
  const start = layout.indexOf('posthog.init(posthogKey,');
  expect(start, 'posthog.init call not found in BaseLayout.astro').toBeGreaterThan(-1);
  const open = layout.indexOf('{', start);
  let depth = 0;
  let end = open;
  for (; end < layout.length; end++) {
    if (layout[end] === '{') depth++;
    else if (layout[end] === '}' && --depth === 0) break;
  }
  const literal = layout.slice(open, end + 1);
  // eslint-disable-next-line no-new-func
  return new Function('posthogHost', `return (${literal});`)('https://us.i.posthog.com');
}

describe('PostHog init (D8)', () => {
  const opts = initOptions();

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
