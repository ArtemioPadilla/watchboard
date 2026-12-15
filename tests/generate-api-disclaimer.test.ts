/**
 * E6-01: every file of the public JSON API starts with the AI disclaimer.
 * Runs scripts/generate-api.ts for real against a one-tracker fixture in a
 * temp directory (the script reads trackers/ and writes public/api/v1/ under
 * its working directory) and reads back every file it wrote.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { apiDisclaimer } from '../src/lib/ai-disclosure';
import { resolveTypeId } from '../src/lib/ontology/event-types';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('public API disclaimer', () => {
  it('is the first key of every generated file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'api-disclaimer-'));
    const data = join(dir, 'trackers', 'test-tracker', 'data');
    mkdirSync(join(data, 'events'), { recursive: true });
    writeFileSync(join(dir, 'trackers', 'test-tracker', 'tracker.json'), JSON.stringify({
      slug: 'test-tracker', name: 'Test Tracker', shortName: 'Test', description: 'd', status: 'active',
      startDate: '2026-01-01', sections: ['timeline'], topics: ['armed-conflict', 'diplomacy'],
    }));
    writeFileSync(join(data, 'meta.json'), JSON.stringify({ heroHeadline: 'Headline', breaking: true, lastUpdated: '2026-12-07T00:00:00Z' }));
    writeFileSync(join(data, 'kpis.json'), '[]');
    writeFileSync(join(data, 'digests.json'), JSON.stringify([{ date: '2026-12-07', title: 't', summary: 's', sectionsUpdated: [] }]));
    writeFileSync(join(data, 'events', '2026-12-07.json'), JSON.stringify([
      { id: 'e1', year: '2026', title: 'Event', type: 'military', detail: 'd', sources: [{ name: 'Reuters', tier: 2 }] },
    ]));

    execFileSync(resolve('node_modules/.bin/tsx'), [resolve('scripts/generate-api.ts')], { cwd: dir, stdio: 'pipe' });

    const files = walk(join(dir, 'public', 'api', 'v1'));
    expect(files.map((f) => f.slice(dir.length)).sort()).toEqual([
      '/public/api/v1/breaking.json',
      '/public/api/v1/events/test-tracker.json',
      '/public/api/v1/kpis/test-tracker.json',
      '/public/api/v1/search-index.json',
      '/public/api/v1/trackers.json',
      '/public/api/v1/trackers/test-tracker.json',
    ]);
    for (const f of files) {
      const json = JSON.parse(readFileSync(f, 'utf8'));
      expect(Object.keys(json)[0], f).toBe('disclaimer');
      expect(json.disclaimer, f).toEqual(apiDisclaimer());
    }
    // The data is still there next to it.
    const trackers = JSON.parse(readFileSync(join(dir, 'public', 'api', 'v1', 'trackers.json'), 'utf8'));
    expect(trackers.count).toBe(1);
    expect(trackers.trackers[0].slug).toBe('test-tracker');
    // ON-01: events keep the raw `type` and gain its vocabulary `typeId`.
    const events = JSON.parse(readFileSync(join(dir, 'public', 'api', 'v1', 'events', 'test-tracker.json'), 'utf8'));
    expect(events.events[0]).toMatchObject({ type: 'military', typeId: resolveTypeId('military') });
    expect(events.events[0].typeId).not.toBe('other');
    const search = JSON.parse(readFileSync(join(dir, 'public', 'api', 'v1', 'search-index.json'), 'utf8'));
    expect(search.events[0].typeId).toBe(events.events[0].typeId);
    // ON-03: the topic vocabulary ids ride along in the index and the per-tracker file.
    expect(trackers.trackers[0].topics).toEqual(['armed-conflict', 'diplomacy']);
    const one = JSON.parse(readFileSync(join(dir, 'public', 'api', 'v1', 'trackers', 'test-tracker.json'), 'utf8'));
    expect(one.config.topics).toEqual(['armed-conflict', 'diplomacy']);
  }, 60_000);
});
