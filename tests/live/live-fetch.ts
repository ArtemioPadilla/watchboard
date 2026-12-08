/**
 * The fetch the live tests hand to the code under test.
 *
 * Node's fetch (undici) sends `User-Agent: node`, and both Nominatim and the
 * Wikimedia endpoints answer that with 403 ("Please identify your user
 * agent"). The browser sets its own UA, so production never hit this — but it
 * meant the live dossier tests could not pass in any environment: they were
 * testing the block list, not the providers.
 *
 * Both usage policies ask for a UA that names the application and a way to
 * reach whoever runs it, so that is what this sends.
 */
export const LIVE_TEST_USER_AGENT = 'Watchboard-live-tests/1.0 (https://watchboard.dev; npm run test:live)';

/** Wraps `base` so every request carries LIVE_TEST_USER_AGENT, keeping the caller's other headers. */
export function withUserAgent(base: typeof fetch = globalThis.fetch, userAgent = LIVE_TEST_USER_AGENT): typeof fetch {
  return (input, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set('User-Agent', userAgent);
    return base(input, { ...init, headers });
  };
}

export const liveFetch = withUserAgent();
