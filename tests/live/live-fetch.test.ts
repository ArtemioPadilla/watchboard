// Not a live test: runs under plain `npm test` and pins what liveFetch sends,
// so the live tests cannot quietly fall back to Node's blocked `User-Agent: node`.
import { describe, expect, it } from 'vitest';
import { LIVE_TEST_USER_AGENT, withUserAgent } from './live-fetch';

describe('withUserAgent', () => {
  it('sends an identifiable User-Agent and keeps the caller headers', async () => {
    const seen: Headers[] = [];
    const base = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new Headers(init?.headers));
      return new Response('{}');
    }) as typeof fetch;

    await withUserAgent(base)('https://example.test/x', { headers: { Accept: 'application/json' } });

    expect(seen[0].get('user-agent')).toBe(LIVE_TEST_USER_AGENT);
    expect(seen[0].get('accept')).toBe('application/json');
  });

  it('names the application, not the runtime', () => {
    expect(LIVE_TEST_USER_AGENT).not.toMatch(/^node/i);
    expect(LIVE_TEST_USER_AGENT).toMatch(/watchboard/i);
    expect(LIVE_TEST_USER_AGENT).toMatch(/https?:\/\//);
  });
});
