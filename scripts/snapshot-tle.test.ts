import { describe, it, expect } from 'vitest';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchGroup, snapshotTle } from './snapshot-tle';
import { TLE_GROUPS } from '../src/lib/tle-groups';

const TLE = `ISS (ZARYA)
1 25544U 98067A   26341.50000000  .00010000  00000+0  18000-3 0  9990
2 25544  51.6400 100.0000 0005000 100.0000 260.0000 15.50000000400000
`;
const NOTICE = 'SupGP data has not updated since last successful\nPlease limit requests to once every 2 hours\n';
const noSleep = { sleep: async () => {}, timeoutMs: 1000 };

function fakeFetch(byGroup: Record<string, () => Response | Promise<Response>>) {
  const calls: string[] = [];
  const impl = async (url: string) => {
    calls.push(url);
    const g = TLE_GROUPS.find(x => x.celestrakUrl === url)!;
    return (byGroup[g.group] ?? (() => new Response(TLE, { status: 200 })))();
  };
  return { impl, calls };
}

describe('fetchGroup', () => {
  it('accepts a TLE body', async () => {
    const { impl } = fakeFetch({});
    const { result, body } = await fetchGroup(TLE_GROUPS[0], impl, noSleep);
    expect(result).toMatchObject({ group: 'gps', ok: true, records: 1 });
    expect(body).toBe(TLE);
  });

  it('refuses CelesTrak\'s rate-limit notice even when it comes with 200', async () => {
    const { impl, calls } = fakeFetch({ gps: () => new Response(NOTICE, { status: 200 }) });
    const { result, body } = await fetchGroup(TLE_GROUPS[0], impl, noSleep);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/no TLE records/);
    expect(body).toBeUndefined();
    expect(calls).toHaveLength(2); // one retry
  });

  it('reports a 403 and a network error without throwing', async () => {
    const r403 = await fetchGroup(TLE_GROUPS[0], fakeFetch({ gps: () => new Response(NOTICE, { status: 403 }) }).impl, noSleep);
    expect(r403.result).toMatchObject({ ok: false });
    expect(r403.result.error).toMatch(/^HTTP 403/);
    const rErr = await fetchGroup(TLE_GROUPS[0], fakeFetch({ gps: () => { throw new TypeError('fetch failed'); } }).impl, noSleep);
    expect(rErr.result.error).toMatch(/fetch failed/);
  });

  it('succeeds on the retry', async () => {
    let n = 0;
    const { impl } = fakeFetch({ gps: () => (++n === 1 ? new Response('', { status: 500 }) : new Response(TLE)) });
    const { result } = await fetchGroup(TLE_GROUPS[0], impl, noSleep);
    expect(result.ok).toBe(true);
  });
});

describe('snapshotTle', () => {
  it('writes the groups it got, leaves out the ones it did not, and says which in the manifest', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tle-'));
    const { impl } = fakeFetch({ starlink: () => new Response(NOTICE, { status: 403 }) });
    const m = await snapshotTle(dir, impl, new Date('2026-12-08T00:00:00Z'), noSleep);
    expect(m.fetchedAt).toBe('2026-12-08T00:00:00.000Z');
    expect(m.groups.filter(g => g.ok).map(g => g.group)).toEqual(['gps', 'military', 'recon', 'geo', 'gnss']);
    expect(existsSync(join(dir, 'gps.tle'))).toBe(true);
    expect(existsSync(join(dir, 'starlink.tle'))).toBe(false);
    const onDisk = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    expect(onDisk.groups.find((g: any) => g.group === 'starlink')).toMatchObject({ ok: false });
  });
});
