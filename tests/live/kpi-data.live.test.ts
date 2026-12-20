/**
 * The keyless sources behind scripts/kpi-data/ still answer in the shape the
 * parsers expect (npm run test:live). One request per source type.
 */
import { expect } from 'vitest';
import { liveDescribe, liveIt, LIVE_TEST_TIMEOUT_MS } from '../helpers/live';
import { fetchText, readMappings } from '../../scripts/kpi-data/cli';
import { parseSource, sourceUrl } from '../../scripts/kpi-data/sources';

liveDescribe('kpi-data sources (live)', () => {
  const today = new Date().toISOString().slice(0, 10);
  const byType = new Map(readMappings().map((m) => [m.source.type, m.source]));
  for (const [type, spec] of byType) {
    liveIt(`${type} answers with a figure`, async () => {
      // The CLI's own fetch (its user-agent: the IMF refuses Node's default one).
      const obs = parseSource(spec, await fetchText(sourceUrl(spec, today)), today);
      expect(Number.isFinite(obs.value)).toBe(true);
      expect(obs.date <= `${today.slice(0, 4)}-12-31`).toBe(true);
    }, LIVE_TEST_TIMEOUT_MS);
  }
});
