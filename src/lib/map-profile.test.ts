import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  animatesLine,
  defaultGlobeLayers,
  GLOBE_LAYER_KEYS,
  initialGlobeLayers,
  offeredGlobeLayers,
  profileFeatures,
  resolveMapProfile,
} from './map-profile';
import { TrackerConfigSchema } from './tracker-config';

const IRAN_SCOPE = ['nfz', 'gps-jamming', 'internet-blackouts', 'flights', 'satellites'];

describe('resolveMapProfile', () => {
  it('derives the profile from the domain and the mission layout', () => {
    expect(resolveMapProfile({ domain: 'conflict' })).toBe('conflict');
    expect(resolveMapProfile({ domain: 'security' })).toBe('conflict');
    expect(resolveMapProfile({ domain: 'space' })).toBe('space');
    expect(resolveMapProfile({ domain: 'science', globe: { layout: 'mission' } })).toBe('space');
    expect(resolveMapProfile({ domain: 'science' })).toBe('neutral');
    expect(resolveMapProfile({ domain: 'governance' })).toBe('neutral');
    expect(resolveMapProfile({})).toBe('neutral');
  });

  it('lets map.profile override the domain', () => {
    expect(resolveMapProfile({ domain: 'governance', map: { profile: 'conflict' } })).toBe('conflict');
    expect(resolveMapProfile({ domain: 'conflict', map: { profile: 'neutral' } })).toBe('neutral');
  });
});

describe('profileFeatures', () => {
  it('keeps the war-room furniture to the conflict profile', () => {
    const c = profileFeatures('conflict');
    expect([c.projectiles, c.militaryHud, c.factCards, c.baseGlyph, c.styledLines, c.sensorLooks]).toEqual([true, true, true, true, true, true]);
    for (const p of ['neutral', 'space'] as const) {
      const f = profileFeatures(p);
      expect([f.projectiles, f.militaryHud, f.factCards, f.baseGlyph, f.styledLines, f.sensorLooks]).toEqual([false, false, false, false, false, false]);
    }
  });

  it('offers no traffic in the neutral profile and only satellites in the space one', () => {
    expect([...profileFeatures('neutral').traffic]).toEqual([]);
    expect([...profileFeatures('space').traffic]).toEqual(['satellites']);
    expect([...profileFeatures('conflict').traffic].sort()).toEqual(['flights', 'satellites', 'ships']);
    expect(profileFeatures(undefined).profile).toBe('neutral');
  });
});

describe('animatesLine', () => {
  it('flies a projectile only in the conflict profile and only with a weaponType', () => {
    const conflict = profileFeatures('conflict');
    expect(animatesLine(conflict, { weaponType: 'ballistic' })).toBe(true);
    expect(animatesLine(conflict, {})).toBe(false);
    expect(animatesLine(conflict, { weaponType: '' })).toBe(false);
    expect(animatesLine(profileFeatures('neutral'), { weaponType: 'ballistic' })).toBe(false);
  });
});

describe('globe layers by profile', () => {
  it('offers the dated snapshots only inside their scope', () => {
    const conflict = profileFeatures('conflict');
    expect(offeredGlobeLayers(conflict, IRAN_SCOPE).has('nfz')).toBe(true);
    const gaza = offeredGlobeLayers(conflict, ['flights', 'satellites']);
    expect(gaza.has('nfz')).toBe(false);
    expect(gaza.has('gpsJam')).toBe(false);
  });

  it('opens a conflict globe without satellites or the dated snapshots, one press away in the panel', () => {
    const conflict = profileFeatures('conflict');
    const offered = offeredGlobeLayers(conflict, IRAN_SCOPE);
    const opening = defaultGlobeLayers(conflict, offered);
    for (const k of ['satellites', 'nfz', 'gpsJam', 'internetBlackout'] as const) {
      expect(offered.has(k)).toBe(true);
      expect(opening[k]).toBe(false);
    }
    expect(opening.flights).toBe(true);
    expect(opening.groundTruth).toBe(true);
    // A shared link that names one still opens with it.
    expect(initialGlobeLayers(conflict, offered, ['nfz']).nfz).toBe(true);
  });

  it('opens a neutral globe with no traffic, no Fact Cards and nothing to offer of either', () => {
    const neutral = profileFeatures('neutral');
    const offered = offeredGlobeLayers(neutral, IRAN_SCOPE.slice(3));
    for (const k of ['satellites', 'flights', 'ships', 'groundTruth'] as const) expect(offered.has(k)).toBe(false);
    expect(offered.has('quakes')).toBe(true);
    expect(Object.values(defaultGlobeLayers(neutral, offered)).some(Boolean)).toBe(false);
  });

  it('follows a shared link but never turns on a layer the tracker does not offer', () => {
    const neutral = profileFeatures('neutral');
    const offered = offeredGlobeLayers(neutral, []);
    const fromUrl = initialGlobeLayers(neutral, offered, ['satellites', 'quakes']);
    expect(fromUrl.satellites).toBe(false);
    expect(fromUrl.quakes).toBe(true);
    expect(Object.keys(fromUrl).sort()).toEqual([...GLOBE_LAYER_KEYS].sort());
    // `layers=` with nothing named means none.
    const conflict = profileFeatures('conflict');
    expect(Object.values(initialGlobeLayers(conflict, offeredGlobeLayers(conflict, IRAN_SCOPE), [])).some(Boolean)).toBe(false);
  });
});

describe('the trackers', () => {
  const root = path.resolve('trackers');
  const configs = fs.readdirSync(root).flatMap(slug => {
    const p = path.join(root, slug, 'tracker.json');
    return fs.existsSync(p) ? [JSON.parse(fs.readFileSync(p, 'utf8'))] : [];
  });

  it('accept map.profile in the config schema', () => {
    const ukraine = configs.find(c => c.slug === 'ukraine');
    expect(ukraine?.map?.profile).toBe('conflict');
    expect(TrackerConfigSchema.safeParse(ukraine).success).toBe(true);
  });

  // A projectile needs the conflict profile: a tracker whose strike lines
  // carry a weaponType but whose domain says governance would draw them as
  // plain lines. Country trackers at war declare map.profile instead.
  it('put every tracker with weapon lines in the conflict profile', () => {
    const missing: string[] = [];
    for (const cfg of configs) {
      if (cfg.status === 'draft' || !cfg.map) continue;
      const p = path.join(root, cfg.slug, 'data', 'map-lines.json');
      if (!fs.existsSync(p)) continue;
      const lines: { weaponType?: string }[] = JSON.parse(fs.readFileSync(p, 'utf8'));
      const armed = lines.filter(l => l.weaponType).length;
      if (armed >= 10 && resolveMapProfile(cfg) !== 'conflict') missing.push(`${cfg.slug} (${armed})`);
    }
    expect(missing).toEqual([]);
  });
});
