import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { extractConnectSrc, extractPolicies, hostAllowed } from '../../scripts/lib/csp-hosts';

/**
 * live-layers.test.ts proves every LIVE_LAYERS feed is in connect-src. Hosts
 * the site fetches outside that registry were not covered, and the push
 * worker (push.watchboard.dev) sat outside the CSP for months: the browser
 * refused every subscribe request before it left the page, and nothing in CI
 * noticed (review 2026-12, item C-01).
 *
 * The URLs are read out of the source files rather than imported, so the
 * test checks the literal the browser will fetch and a renamed or removed
 * constant fails here instead of silently passing.
 */

const ROOT = resolve(__dirname, '../..');

/** Hard-coded fetch bases used by client-side code, as `file` + `const` name. */
const RUNTIME_BASES: { file: string; name: string }[] = [
  { file: 'src/lib/push-client.ts', name: 'API_BASE' },
  { file: 'src/pages/newsletter.astro', name: 'pushUrl' },
  { file: 'src/lib/dossier.ts', name: 'NOMINATIM_URL' },
  { file: 'src/lib/dossier.ts', name: 'WIKIDATA_SPARQL_URL' },
  { file: 'src/lib/dossier.ts', name: 'WIKIPEDIA_SUMMARY_URL' },
  { file: 'src/lib/deepstate.ts', name: 'DEEPSTATE_URL' },
];

const CSP_FILES = ['src/layouts/BaseLayout.astro', 'public/_headers'];

/** Reads `const NAME = 'https://...'` out of a source file. */
function extractConstUrl(source: string, name: string): string | undefined {
  const re = new RegExp(`\\bconst\\s+${name}\\s*(?::[^=]+)?=\\s*['"\`](https?://[^'"\`$]+)['"\`]`);
  return source.match(re)?.[1];
}

describe('extractConstUrl', () => {
  it('reads a quoted URL constant', () => {
    expect(extractConstUrl("const API_BASE = 'https://push.example.dev';", 'API_BASE')).toBe(
      'https://push.example.dev',
    );
    expect(extractConstUrl('export const X: string = "https://a.b/c";', 'X')).toBe('https://a.b/c');
  });

  it('returns undefined when the constant is absent', () => {
    expect(extractConstUrl("const OTHER = 'https://a.b';", 'API_BASE')).toBeUndefined();
  });
});

describe('CSP allowlist covers runtime fetch bases outside LIVE_LAYERS', () => {
  const urls = RUNTIME_BASES.map(({ file, name }) => {
    const url = extractConstUrl(readFileSync(resolve(ROOT, file), 'utf8'), name);
    return { file, name, url };
  });

  it('every listed constant is still where this test expects it', () => {
    for (const { file, name, url } of urls) {
      expect(url, `${name} not found in ${file}; update RUNTIME_BASES`).toBeDefined();
    }
  });

  for (const cspFile of CSP_FILES) {
    it(`${cspFile} allows every runtime fetch base`, () => {
      const policies = extractPolicies(readFileSync(resolve(ROOT, cspFile), 'utf8'));
      expect(policies.length, `${cspFile} has no CSP`).toBeGreaterThan(0);
      for (const policy of policies) {
        const allow = extractConnectSrc(policy);
        expect(allow.length).toBeGreaterThan(0);
        for (const { file, name, url } of urls) {
          expect(
            hostAllowed(url!, allow),
            `${name} (${url}, from ${file}) is not in connect-src of ${cspFile}`,
          ).toBe(true);
        }
      }
    });
  }
});
