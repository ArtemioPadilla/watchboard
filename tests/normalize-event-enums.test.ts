import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  normalizeEvent,
  normalizeEventsFile,
  normalizeTimelineFile,
} from '../scripts/normalize-event-enums';
import { TimelineEraSchema, TimelineEventSchema } from '../src/lib/schemas';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const event = (extra: object) => ({
  id: 'e1', year: 'Dec 5, 2026', title: 't', type: 'military', detail: 'd', sources: [], ...extra,
});

describe('normalizeEvent', () => {
  it('maps the swapped and synonym values', () => {
    const e = event({ confidence: 'verified', eventConfidence: 'confirmed' });
    expect(normalizeEvent(e).map(r => [r.field, r.from, r.to])).toEqual([
      ['confidence', 'verified', 'high'],
      ['eventConfidence', 'confirmed', 'verified'],
    ]);
    expect(e).toMatchObject({ confidence: 'high', eventConfidence: 'verified' });
    expect(TimelineEventSchema.safeParse(e).success).toBe(true);
  });

  it('leaves valid values and absent fields alone', () => {
    const e = event({ confidence: 'low', eventConfidence: 'official_claim' });
    expect(normalizeEvent(e)).toEqual([]);
    expect(normalizeEvent(event({}))).toEqual([]);
  });

  it('falls back to the cautious value for anything unknown', () => {
    const e = event({ confidence: 'sure-ish', eventConfidence: 'likely' });
    normalizeEvent(e);
    expect(e).toMatchObject({ confidence: 'medium', eventConfidence: 'unverified' });
  });
});

describe('timeline.json (AI-08: the file the old inline normaliser skipped)', () => {
  it('repairs events inside eras, so the file passes Zod without the fix agent', () => {
    // The shape of 8 of the fix agent's 11 invocations: "confirmed" as
    // eventConfidence inside a timeline era.
    const eras = [
      { era: 'Phase 1', events: [event({ eventConfidence: 'confirmed' })] },
      { era: 'Phase 2', events: [event({ id: 'e2', confidence: 'certain' })] },
    ];
    expect(z.array(TimelineEraSchema).safeParse(eras).success).toBe(false);
    expect(normalizeTimelineFile(eras)).toHaveLength(2);
    expect(z.array(TimelineEraSchema).safeParse(eras).success).toBe(true);
  });

  it('ignores malformed input instead of throwing', () => {
    expect(normalizeTimelineFile({})).toEqual([]);
    expect(normalizeTimelineFile([null, { era: 'x' }])).toEqual([]);
    expect(normalizeEventsFile(null)).toEqual([]);
  });
});

describe('CLI', () => {
  it('rewrites both events partitions and timeline.json, and only changed files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enum-norm-'));
    const data = join(dir, 'demo', 'data');
    mkdirSync(join(data, 'events'), { recursive: true });
    writeFileSync(join(data, 'timeline.json'), JSON.stringify([{ era: 'A', events: [event({ eventConfidence: 'high' })] }]));
    writeFileSync(join(data, 'events', '2026-12-05.json'), JSON.stringify([event({ confidence: 'probable' })]));
    const clean = JSON.stringify([event({ confidence: 'low' })]);
    writeFileSync(join(data, 'events', '2026-12-06.json'), clean);

    const r = spawnSync('npx', ['tsx', 'scripts/normalize-event-enums.ts', '--trackers-dir', dir], { cwd: ROOT, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('2 repair(s) in 2 file(s)');
    expect(JSON.parse(readFileSync(join(data, 'timeline.json'), 'utf8'))[0].events[0].eventConfidence).toBe('verified');
    expect(JSON.parse(readFileSync(join(data, 'events', '2026-12-05.json'), 'utf8'))[0].confidence).toBe('medium');
    expect(readFileSync(join(data, 'events', '2026-12-06.json'), 'utf8')).toBe(clean);
  }, 30_000);
});
