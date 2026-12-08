import { expect } from 'vitest';
import { liveDescribe, liveIt, LIVE_TEST_TIMEOUT_MS } from '../helpers/live';
import { reverseGeocode, countryFacts } from '../../src/lib/dossier';
import { liveFetch } from './live-fetch';

// Without liveFetch both providers answer 403 to Node's default `User-Agent: node`
// (see live-fetch.ts), so these tests could never pass anywhere.

liveDescribe('dossier providers (live)', () => {
  liveIt('Nominatim resolves Baghdad to IQ', async () => {
    const p = await reverseGeocode(33.31, 44.37, { geocodeCache: null, fetchImpl: liveFetch });
    expect(p?.countryCode).toBe('IQ');
  }, LIVE_TEST_TIMEOUT_MS);

  liveIt('Wikidata returns facts for IQ', async () => {
    const f = await countryFacts('IQ', { factsCache: null, fetchImpl: liveFetch });
    expect(f?.capital).toBeTruthy();
  }, LIVE_TEST_TIMEOUT_MS);
});
