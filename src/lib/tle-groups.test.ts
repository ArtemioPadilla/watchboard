import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TLE_GROUPS, countTleRecords, tleSnapshotPath } from './tle-groups';
import { getLiveLayer } from './live-layers';

const TLE = `GPS BIIR-5  (PRN 22)
1 26407U 00040A   26341.62069035  .00000071  00000+0  00000+0 0  9996
2 26407  54.8216 208.2802 0113597 305.5671 283.2339  2.00559367193428
GPS BIIR-8  (PRN 16)
1 27663U 03005A   26341.10000000  .00000000  00000+0  00000+0 0  9990
2 27663  55.0000 100.0000 0100000 100.0000 100.0000  2.00500000000000
`;

describe('countTleRecords', () => {
  it('counts complete three-line records', () => {
    expect(countTleRecords(TLE)).toBe(2);
    expect(countTleRecords(TLE.replace(/\n/g, '\r\n'))).toBe(2);
  });

  it('is zero for what CelesTrak or a proxy sends instead of data', () => {
    expect(countTleRecords('SupGP data has not updated since last successful\nFILE=starlink download at 2026-12-08 05:52:20 UTC\nPlease limit requests to once every 2 hours\n')).toBe(0);
    expect(countTleRecords('<!DOCTYPE html><html><body>403 Forbidden</body></html>')).toBe(0);
    expect(countTleRecords('')).toBe(0);
  });
});

describe('satellites layer reads a same-origin snapshot (F-06)', () => {
  it('every group has a snapshot path under _tle/', () => {
    expect(TLE_GROUPS.map(g => tleSnapshotPath(g.group))).toEqual([
      '_tle/gps.tle', '_tle/military.tle', '_tle/recon.tle', '_tle/starlink.tle', '_tle/geo.tle', '_tle/gnss.tle',
    ]);
  });

  it('the registry entry is same-origin, not celestrak.org', () => {
    const sat = getLiveLayer('satellites');
    expect(sat?.kind).toBe('feed');
    if (sat?.kind !== 'feed') return;
    expect(sat.cors).toBe('same-origin');
    expect(sat.url).toMatch(/^\/_tle\//);
  });

  it('no browser code under src/components requests celestrak.org', () => {
    const root = resolve(__dirname, '../components');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx?|astro)$/.test(name) && !name.includes('.test.') && readFileSync(p, 'utf8').includes('://celestrak.org')) offenders.push(p);
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
