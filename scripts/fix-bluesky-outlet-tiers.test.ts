import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { blueskyOutletTier, planTierFixes, run } from './fix-bluesky-outlet-tiers';
import { sha256, translationHashOfText } from './lib/translation-run';

// Real event of trackers/yemen-conflict/data/events/2026-12-16.json, as the act agent filed it.
const PARTITION = `[
  {
    "id": "houthi-media-bedouin-tents-attack-13-killed-dec-16",
    "year": "Dec 16, 2026",
    "title": "Houthi media says 13 killed in attack on Bedouin tents; Reuters notes report unconfirmed",
    "sources": [
      {
        "name": "Reuters (Bluesky)",
        "tier": 4,
        "url": "https://bsky.app/profile/reuters.com/post/3n4seegyvc52p"
      },
      {
        "name": "OSINT account",
        "tier": 4,
        "url": "https://bsky.app/profile/someone.bsky.social/post/3x"
      }
    ]
  }
]
`;

describe('fix-bluesky-outlet-tiers', () => {
  it('rates outlet accounts by the table and leaves other Bluesky accounts alone', () => {
    expect(blueskyOutletTier('https://bsky.app/profile/reuters.com/post/3n4seegyvc52p')).toBe(2);
    expect(blueskyOutletTier('https://bsky.app/profile/someone.bsky.social/post/3x')).toBeNull();
    expect(blueskyOutletTier('https://www.reuters.com/world/x')).toBeNull();
  });

  it('raises only the under-rated outlet source, changing one number in the file', () => {
    const plan = planTierFixes(PARTITION, 'events')!;
    expect(plan.fixes).toEqual([{ eventId: 'houthi-media-bedouin-tents-attack-13-killed-dec-16', url: 'https://bsky.app/profile/reuters.com/post/3n4seegyvc52p', from: 4, to: 2 }]);
    expect(plan.text).toBe(PARTITION.replace('"tier": 4,\n        "url": "https://bsky.app/profile/reuters.com', '"tier": 2,\n        "url": "https://bsky.app/profile/reuters.com'));
    expect(planTierFixes(plan.text, 'events')).toBeNull();
  });

  it('keeps a current translation current (same edit, hash moved) and leaves a stale one stale', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bsky-tiers-'));
    const t = join(dir, 'yemen-conflict');
    for (const d of ['data/events', 'data-es/events', 'data-fr/events']) mkdirSync(join(t, d), { recursive: true });
    writeFileSync(join(t, 'data/events/2026-12-16.json'), PARTITION);
    const es = PARTITION.replace('Houthi media says', 'Medios hutíes dicen');
    writeFileSync(join(t, 'data-es/events/2026-12-16.json'), es);
    writeFileSync(join(t, 'data-fr/events/2026-12-16.json'), PARTITION);
    writeFileSync(join(t, 'translation-hashes.json'), JSON.stringify({
      version: 2,
      locales: {
        es: { lastTranslated: '2026-12-17T00:00:00Z', hashes: { 'events/2026-12-16.json': sha256(PARTITION) } },
        fr: { hashes: { 'events/2026-12-16.json': 'stale' } },
      },
    }));
    const r = run(dir, { dryRun: false, log: () => {} });
    expect(r).toEqual({ fixes: 1, files: 1, translations: 1 });
    const en = readFileSync(join(t, 'data/events/2026-12-16.json'), 'utf8');
    const hashes = JSON.parse(readFileSync(join(t, 'translation-hashes.json'), 'utf8'));
    expect(hashes.version).toBe(3);
    expect(hashes.locales.es.hashes['events/2026-12-16.json']).toBe(translationHashOfText('events/2026-12-16.json', en));
    expect(readFileSync(join(t, 'data-es/events/2026-12-16.json'), 'utf8')).toContain('"tier": 2');
    // A version-2 entry that matches no English is dropped on upgrade: pending, as it was.
    expect(hashes.locales.fr.hashes['events/2026-12-16.json']).toBeUndefined();
    expect(readFileSync(join(t, 'data-fr/events/2026-12-16.json'), 'utf8')).not.toContain('"tier": 2');
  });
});
