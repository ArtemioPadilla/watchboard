import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixAll, fixSource, nameForResolved, offlineResolve, planCasualties, planFile, tierForResolved } from '../scripts/settle-source-tiers';
import { scanAll, strictFailures } from '../scripts/check-source-tiers';
import { classifySource } from '../src/lib/source-tiers';

const GN = 'https://news.google.com/rss/articles/CBMi-AFBVV95cUxQNW5zNDdadE1W?oc=5';

/** A legacy Google News id: base64url of 08 13 22 <len> <url>. */
function legacyGoogleNewsUrl(target: string): string {
  const payload = Buffer.from(target, 'latin1');
  const bytes = Buffer.concat([Buffer.from([0x08, 0x13, 0x22, payload.length]), payload]);
  return `https://news.google.com/rss/articles/${bytes.toString('base64url')}?oc=5`;
}

describe('offlineResolve', () => {
  it('reads google.com/url redirects and legacy Google News ids', () => {
    expect(offlineResolve('https://www.google.com/url?q=https://www.reuters.com/world/x-2026-12-01/&sa=U')).toBe('https://www.reuters.com/world/x-2026-12-01/');
    expect(offlineResolve(legacyGoogleNewsUrl('https://apnews.com/article/abc'))).toBe('https://apnews.com/article/abc');
  });

  it('returns null for current opaque Google News ids and anything else', () => {
    expect(offlineResolve(GN)).toBeNull();
    expect(offlineResolve('https://finance.yahoo.com/news/x.html')).toBeNull();
    expect(offlineResolve('not a url')).toBeNull();
  });
});

describe('fixSource', () => {
  it('downgrades an unresolved aggregator link to tier 4 whatever its name says', () => {
    expect(fixSource({ name: 'Reuters', tier: 2, url: GN })).toMatchObject({ action: 'downgraded', next: { tier: 4 } });
    expect(fixSource({ name: 'Yahoo Finance', tier: 1, url: 'https://finance.yahoo.com/news/x.html' })?.next.tier).toBe(4);
    expect(fixSource({ name: 'Google News', tier: 4, url: GN })).toBeNull();
  });

  it('takes the outlet a link carries, at the tier the table gives it', () => {
    const url = legacyGoogleNewsUrl('https://www.reuters.com/world/story-2026-12-01/');
    expect(fixSource({ name: 'Google News', tier: 3, url })).toMatchObject({
      action: 'resolved',
      next: { name: 'Reuters', url: 'https://www.reuters.com/world/story-2026-12-01/', tier: 2 },
    });
  });

  it('does not "resolve" to another aggregator', () => {
    expect(fixSource({ name: 'Google News', tier: 2, url: legacyGoogleNewsUrl('https://news.yahoo.com/x.html') })?.action).toBe('downgraded');
  });

  it('gives a post by an outlet’s own Bluesky account the outlet’s tier, and nobody else’s', () => {
    // As the act agent filed it in trackers/yemen-conflict on 16 Dec 2026.
    expect(fixSource({ name: 'Reuters (Bluesky)', tier: 4, url: 'https://bsky.app/profile/reuters.com/post/3n4seegyvc52p' })).toMatchObject({ action: 'raised', next: { tier: 2 } });
    expect(fixSource({ name: 'Reuters (Bluesky)', tier: 2, url: 'https://bsky.app/profile/reuters.com/post/3n4seegyvc52p' })).toBeNull();
    expect(fixSource({ name: 'OSINT account', tier: 4, url: 'https://bsky.app/profile/someone.bsky.social/post/3x' })).toBeNull();
  });

  it('caps wikis, social posts and outlets at the table tier', () => {
    expect(fixSource({ name: 'Wikipedia', tier: 3, url: 'https://en.wikipedia.org/wiki/X' })).toMatchObject({ action: 'retiered', next: { tier: 4 } });
    expect(fixSource({ name: 'Le Monde', tier: 1, url: 'https://www.lemonde.fr/x' })?.next.tier).toBe(2);
    expect(fixSource({ name: 'Google News', tier: 2 })?.next.tier).toBe(4); // named aggregator, no URL
  });

  it('leaves defensible and merely doubtful tiers alone', () => {
    expect(fixSource({ name: 'Reuters', tier: 2, url: 'https://www.reuters.com/x' })).toBeNull();
    expect(fixSource({ name: 'Wikipedia', tier: 4, url: 'https://en.wikipedia.org/wiki/X' })).toBeNull();
    // Unlisted domain at tier 1: an allowlist gap (warning), not certain.
    expect(fixSource({ name: 'Some Observatory', tier: 1, url: 'https://observatory.example/x' })).toBeNull();
  });
});

describe('tierForResolved / nameForResolved', () => {
  it('uses the fixed tier of a known kind and keeps a weaker declared tier for unlisted domains', () => {
    expect(tierForResolved(3, classifySource({ url: 'https://www.state.gov/x' }))).toBe(1);
    expect(tierForResolved(1, classifySource({ url: 'https://unknown.example/x' }))).toBe(2);
    expect(tierForResolved(3, classifySource({ url: 'https://unknown.example/x' }))).toBe(3);
  });

  it('replaces an aggregator name and keeps a real one', () => {
    expect(nameForResolved('Google News', 'https://www.bbc.com/news/x')).toBe('BBC');
    expect(nameForResolved('Defense Analysis (via Google News)', 'https://defense.example/x')).toBe('Defense Analysis');
    expect(nameForResolved('Google News', 'https://defense.example/x')).toBe('defense.example');
    expect(nameForResolved('Kyiv Post', 'https://www.kyivpost.com/x')).toBe('Kyiv Post');
  });
});

describe('Google News items and casualty rows', () => {
  it('lifts an item to the tier of the outlet it names', () => {
    expect(fixSource({ name: 'The Jerusalem Post (via Google News)', tier: 4, url: GN })).toMatchObject({ action: 'raised', next: { tier: 2 } });
    expect(fixSource({ name: 'Khao Sod (via Google News)', tier: 2, url: GN })).toMatchObject({ next: { tier: 3 } });
    expect(fixSource({ name: 'Google News (aggregated headline)', tier: 3, url: GN })).toMatchObject({ next: { tier: 4 } });
  });
  it('puts a figure taken from Wikipedia at tier 4', () => {
    const text = JSON.stringify([{ id: 'a', source: 'NDRRMA / Nepal Police via Wikipedia (4 Oct)', tier: 1 }, { id: 'b', source: 'Nepal Police', tier: 1 }], null, 2);
    const plan = planCasualties(text, { tracker: 't', file: 'casualties.json' })!;
    expect(JSON.parse(plan.text).map((r: { tier: number }) => r.tier)).toEqual([4, 1]);
  });
});

describe('planFile', () => {
  it('changes only the tier token in a compact file', () => {
    const text = `[
  {
    "id": "e1",
    "sources": [
      { "name": "Google News", "tier": 2, "url": "${GN}" },
      { "name": "Reuters", "tier": 2, "url": "https://www.reuters.com/x" }
    ]
  }
]
`;
    const plan = planFile(text, 'events', { tracker: 't', file: 'events/2026-12-01.json' })!;
    expect(plan.spliced).toBe(true);
    expect(plan.changes).toHaveLength(1);
    expect(plan.text).toBe(text.replace('"tier": 2, "url": "https://news', '"tier": 4, "url": "https://news'));
  });

  it('walks timeline eras and returns null when nothing changes', () => {
    const tl = JSON.stringify([{ era: 'x', events: [{ id: 'a', sources: [{ name: 'W', tier: 2, url: 'https://en.wikipedia.org/wiki/A' }] }] }], null, 2);
    const plan = planFile(tl, 'timeline', { tracker: 't', file: 'timeline.json' })!;
    expect(JSON.parse(plan.text)[0].events[0].sources[0].tier).toBe(4);
    expect(planFile(plan.text, 'timeline', { tracker: 't', file: 'timeline.json' })).toBeNull();
  });
});

describe('fixAll on a corpus', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fix-sources-'));
    mkdirSync(join(dir, 'demo', 'data', 'events'), { recursive: true });
    writeFileSync(
      join(dir, 'demo', 'data', 'events', '2026-12-01.json'),
      JSON.stringify([
        { id: 'a', year: 'Dec 1, 2026', title: 't', type: 'x', detail: 'd', sources: [{ name: 'Google News', tier: 2, url: GN }, { name: 'AP', tier: 1, url: 'https://apnews.com/x' }] },
      ], null, 2),
    );
    writeFileSync(join(dir, 'demo', 'data', 'timeline.json'), JSON.stringify([{ era: 'e', events: [{ id: 'b', sources: [{ name: 'Wikipedia', tier: 2, url: 'https://en.wikipedia.org/wiki/B' }] }] }]));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('takes check-source-tiers from errors to none, and a second run is a no-op', () => {
    expect(strictFailures(scanAll(dir))).toHaveLength(3);
    const dry = fixAll({ trackersDir: dir, write: false });
    expect(dry.changes).toHaveLength(3);
    expect(strictFailures(scanAll(dir))).toHaveLength(3); // dry run wrote nothing
    fixAll({ trackersDir: dir, write: true });
    expect(strictFailures(scanAll(dir))).toHaveLength(0);
    expect(fixAll({ trackersDir: dir, write: true }).changes).toHaveLength(0);
    expect(JSON.parse(readFileSync(join(dir, 'demo', 'data', 'events', '2026-12-01.json'), 'utf8'))[0].sources.map((s: { tier: number }) => s.tier)).toEqual([4, 2]);
  });
});
