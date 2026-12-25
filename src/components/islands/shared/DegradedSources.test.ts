import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { fetchLiveSource, listLiveSources } from '../../../lib/live-source';
import DegradedSources from './DegradedSources';

describe('DegradedSources', () => {
  // The page's HTML says nothing here. On a phone the alerts feed had already
  // failed when the island hydrated, its first render listed it, and React
  // threw the server's HTML away (#418 on /es/gaza-war/).
  it('renders nothing first, whatever has failed before it hydrates', async () => {
    await fetchLiveSource({
      key: 'alerts:file', url: 'https://example.test/alerts', ttlMs: 60_000,
      parse: async (r: Response) => r.json(), fetchImpl: async () => { throw new Error('offline'); },
    });
    expect(listLiveSources().map(s => s.result.status)).toEqual(['error']);
    expect(renderToString(createElement(DegradedSources, { trackerSlug: 'gaza-war', healthOverride: null }))).toBe('');
  });
});
